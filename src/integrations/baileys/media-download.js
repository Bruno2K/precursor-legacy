'use strict';
const { createDecipheriv, createHmac, timingSafeEqual } = require('node:crypto');
const { fail } = require('../../platform/errors');
const MAX_BYTES = 10 * 1024 * 1024;
// rc14's getHttpStream ignores timeout/signal/redirect options. Fetch the encrypted
// payload here with explicit limits, then authenticate and decrypt using SDK keys.
async function downloadMedia(item, kind, sdk, fetcher = fetch) {
  let url;
  if (item.directPath) {
    if (
      !item.directPath.startsWith('/') ||
      item.directPath.startsWith('//') ||
      item.directPath.includes('\\')
    )
      throw fail('VALIDATION', 'Caminho de mídia inválido.');
    url = new URL(item.directPath, 'https://mmg.whatsapp.net');
  } else url = new URL(item.url);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !(url.hostname === 'mmg.whatsapp.net' || url.hostname.endsWith('.whatsapp.net'))
  )
    throw fail('VALIDATION', 'Origem de mídia não autorizada.');
  const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw fail('MEDIA_DOWNLOAD_FAILED', 'Download indisponível.');
  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > MAX_BYTES + 26) throw fail('VALIDATION', 'Mídia maior que 10 MB.');
      chunks.push(chunk);
    }
  } catch (error) {
    await response.body.cancel?.().catch(() => {});
    throw error;
  }
  const encrypted = Buffer.concat(chunks);
  if (encrypted.length < 26) throw fail('VALIDATION', 'Mídia criptografada inválida.');
  const { cipherKey, iv, macKey } = await sdk.getMediaKeys(item.mediaKey, kind);
  const ciphertext = encrypted.subarray(0, -10);
  const mac = createHmac('sha256', macKey).update(iv).update(ciphertext).digest().subarray(0, 10);
  if (!timingSafeEqual(mac, encrypted.subarray(-10)))
    throw fail('VALIDATION', 'Integridade de mídia inválida.');
  const decipher = createDecipheriv('aes-256-cbc', cipherKey, iv);
  const data = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  if (data.length > MAX_BYTES) throw fail('VALIDATION', 'Mídia maior que 10 MB.');
  return data;
}
module.exports = { downloadMedia };
