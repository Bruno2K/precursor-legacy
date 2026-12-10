'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
// Private replay journal between the SDK callback and the transactional application inbox.
// A crash before this write can still lose an SDK event: this is not an exactly-once transport.
function createEventStore(directory) {
  let writes = Promise.resolve();
  let sequence = 0;
  async function entries() {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    return (await fs.readdir(directory)).filter((name) => /^[a-f0-9]{64}\.json$/.test(name));
  }
  function put(record) {
    const operation = writes.then(async () => {
      const names = await entries();
      const name =
        createHash('sha256')
          .update(
            JSON.stringify([
              record.number,
              record.kind,
              record.event.message_id,
              record.event.status || '',
            ]),
          )
          .digest('hex') + '.json';
      if (names.includes(name)) return;
      if (names.length >= 1000) throw Error('EVENT_JOURNAL_FULL');
      const temporary = path.join(directory, randomUUID() + '.tmp');
      try {
        const file = await fs.open(temporary, 'wx', 0o600);
        try {
          sequence = Math.max(Date.now(), sequence + 1);
          await file.writeFile(JSON.stringify({ ...record, sequence }));
          await file.sync();
        } finally {
          await file.close();
        }
        await fs.rename(temporary, path.join(directory, name));
        if (process.platform !== 'win32') {
          const folder = await fs.open(directory, 'r');
          try {
            await folder.sync();
          } finally {
            await folder.close();
          }
        }
      } finally {
        await fs.rm(temporary, { force: true });
      }
    });
    writes = operation.catch(() => {});
    return operation;
  }
  return {
    put,
    async replay(number, deliver) {
      await writes;
      const records = await Promise.all(
        (await entries()).map(async (name) => ({
          filename: path.join(directory, name),
          record: JSON.parse(await fs.readFile(path.join(directory, name), 'utf8')),
        })),
      );
      records.sort((a, b) => (a.record.sequence || 0) - (b.record.sequence || 0));
      for (const { filename, record } of records) {
        if (record.number !== number) continue;
        await deliver(record.kind, record.event);
        await fs.unlink(filename);
      }
    },
  };
}
module.exports = { createEventStore };
