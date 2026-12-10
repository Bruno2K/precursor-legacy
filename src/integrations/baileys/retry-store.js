'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const RETENTION = 7 * 24 * 60 * 60 * 1000;
function createRetryStore(directory) {
  let pending = Promise.resolve();
  const filename = (number, id) =>
    path.join(
      directory,
      createHash('sha256')
        .update(JSON.stringify([number, id]))
        .digest('hex') + '.json',
    );
  return {
    async get(number, id, sdk) {
      await pending;
      try {
        const item = JSON.parse(
          await fs.readFile(filename(number, id), 'utf8'),
          sdk.BufferJSON.reviver,
        );
        return item.createdAt > Date.now() - RETENTION ? item.message : undefined;
      } catch (error) {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      }
    },
    put(number, result, sdk) {
      if (!result?.key?.id || !result.message) return Promise.resolve();
      const operation = pending.then(async () => {
        await fs.mkdir(directory, { recursive: true, mode: 0o700 });
        const names = (await fs.readdir(directory)).filter((name) =>
          /^[a-f0-9]{64}\.json$/.test(name),
        );
        const files = await Promise.all(
          names.map(async (name) => ({ name, stat: await fs.stat(path.join(directory, name)) })),
        );
        files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
        for (const [index, file] of files.entries())
          if (index >= 999 || file.stat.mtimeMs < Date.now() - RETENTION)
            await fs.unlink(path.join(directory, file.name));
        const temporary = path.join(directory, randomUUID() + '.tmp');
        try {
          const file = await fs.open(temporary, 'wx', 0o600);
          try {
            await file.writeFile(
              JSON.stringify(
                { createdAt: Date.now(), message: result.message },
                sdk.BufferJSON.replacer,
              ),
            );
            await file.sync();
          } finally {
            await file.close();
          }
          await fs.rename(temporary, filename(number, result.key.id));
        } finally {
          await fs.rm(temporary, { force: true });
        }
      });
      pending = operation.catch(() => {});
      return operation;
    },
  };
}
module.exports = { createRetryStore };
