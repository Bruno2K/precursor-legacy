'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { fail } = require('../../platform/errors');
const types = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};
function createMediaStore(directory, maxBytes = 10 * 1024 * 1024) {
  function resolve(id) {
    if (!/^[a-f0-9-]{36}\.(?:jpg|png|webp|mp3|m4a|ogg|webm|wav|mp4|pdf|txt)$/.test(id))
      throw fail('VALIDATION', 'Arquivo inválido.');
    return path.join(directory, id);
  }
  return {
    resolve,
    async write(buffer, mime, owner = null) {
      mime = String(mime || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!types[mime] || !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > maxBytes)
        throw fail('VALIDATION', 'Arquivo não suportado ou maior que 10 MB.');
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const id = randomUUID() + '.' + types[mime];
      await fs.writeFile(resolve(id), buffer, { mode: 0o600, flag: 'wx' });
      await fs.writeFile(resolve(id) + '.json', JSON.stringify({ mime, owner }), {
        mode: 0o600,
        flag: 'wx',
      });
      return id;
    },
    async read(id) {
      const metadata = JSON.parse(await fs.readFile(resolve(id) + '.json', 'utf8'));
      return { ...metadata, data: await fs.readFile(resolve(id)) };
    },
  };
}
module.exports = { createMediaStore };
