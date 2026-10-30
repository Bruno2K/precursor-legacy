'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
// One atomic snapshot per mutation; restricted volume, never served over HTTP.
// One process owns this account. Horizontal replicas require a shared transactional store.
async function createAuthState(directory, library) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.chmod(directory, 0o700);
  const filename = path.join(directory, 'session.json');
  let stored;
  try {
    stored = JSON.parse(await fs.readFile(filename, 'utf8'), library.BufferJSON.reviver);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    stored = { creds: library.initAuthCreds(), keys: {} };
  }
  let pending = Promise.resolve();
  function save() {
    const snapshot = JSON.stringify(stored, library.BufferJSON.replacer);
    const operation = pending.then(async () => {
      const temporary = path.join(directory, randomUUID() + '.tmp');
      try {
        await fs.writeFile(temporary, snapshot, { mode: 0o600, flag: 'wx' });
        await fs.rename(temporary, filename);
      } finally {
        await fs.unlink(temporary).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
    });
    pending = operation.catch(() => {});
    return operation;
  }
  return {
    state: {
      creds: stored.creds,
      keys: {
        async get(type, ids) {
          return Object.fromEntries(
            ids.map((id) => {
              let value = stored.keys[type]?.[id];
              if (type === 'app-state-sync-key' && value)
                value = library.proto.Message.AppStateSyncKeyData.fromObject(value);
              return [id, value];
            }),
          );
        },
        async set(updates) {
          for (const [type, entries] of Object.entries(updates)) {
            stored.keys[type] ||= {};
            for (const [id, value] of Object.entries(entries)) {
              if (value == null) delete stored.keys[type][id];
              else stored.keys[type][id] = value;
            }
          }
          await save();
        },
      },
    },
    save,
    async clear() {
      await pending;
      await fs.unlink(filename).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    },
  };
}
module.exports = { createAuthState };
