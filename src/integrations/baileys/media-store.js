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
function validateMediaType(type, mime) {
  const kind = type === 'ptt' ? 'audio' : type;
  if (
    !['image', 'audio', 'video', 'document'].includes(kind) ||
    (kind !== 'document' && !mime.startsWith(kind + '/')) ||
    (kind === 'audio' &&
      (type === 'ptt'
        ? mime !== 'audio/ogg'
        : !['audio/ogg', 'audio/mpeg', 'audio/mp4'].includes(mime)))
  )
    throw fail(
      'VALIDATION',
      'Formato incompatível com o tipo de mensagem. Envie WebM/WAV como documento. Voz exige OGG/Opus.',
    );
}
function createMediaStore(
  directory,
  maxBytes = 10 * 1024 * 1024,
  maxTotalBytes = 512 * 1024 * 1024,
) {
  let writes = Promise.resolve();
  function resolve(id) {
    if (!/^[a-f0-9-]{36}\.(?:jpg|png|webp|mp3|m4a|ogg|webm|wav|mp4|pdf|txt)$/.test(id))
      throw fail('VALIDATION', 'Arquivo inválido.');
    return path.join(directory, id);
  }
  return {
    resolve,
    write(buffer, mime, owner = null) {
      const operation = writes.then(async () => {
        mime = String(mime || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (!types[mime] || !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > maxBytes)
          throw fail('VALIDATION', 'Arquivo não suportado ou maior que 10 MB.');
        await fs.mkdir(directory, { recursive: true, mode: 0o700 });
        await fs.chmod(directory, 0o700);
        const names = await fs.readdir(directory);
        if (names.length > 10000)
          throw fail('VALIDATION', 'Limite de arquivos atingido. Revisão de retenção necessária.');
        let total = 0;
        for (const name of names) total += (await fs.stat(path.join(directory, name))).size;
        if (total + buffer.length + 1024 > maxTotalBytes)
          throw fail('VALIDATION', 'Limite de armazenamento de mídia atingido.');
        const id = randomUUID() + '.' + types[mime];
        await fs.writeFile(resolve(id), buffer, { mode: 0o600, flag: 'wx' });
        try {
          await fs.writeFile(resolve(id) + '.json', JSON.stringify({ mime, owner }), {
            mode: 0o600,
            flag: 'wx',
          });
        } catch (error) {
          await fs.rm(resolve(id), { force: true });
          throw error;
        }
        return id;
      });
      writes = operation.catch(() => {});
      return operation;
    },
    async metadata(id) {
      const metadata = JSON.parse(await fs.readFile(resolve(id) + '.json', 'utf8'));
      const stat = await fs.stat(resolve(id));
      if (!types[metadata.mime] || !stat.isFile() || !stat.size || stat.size > maxBytes)
        throw fail('VALIDATION', 'Arquivo inválido.');
      return metadata;
    },
    async read(id) {
      const metadata = await this.metadata(id);
      return { ...metadata, data: await fs.readFile(resolve(id)) };
    },
  };
}
module.exports = { createMediaStore, validateMediaType };
