'use strict';
const { fail } = require('../../platform/errors');
const mimeTypes = {
  jpe: 'image/jpeg',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  mp2: 'audio/mpeg',
  mpga: 'audio/mpeg',
  mpega: 'audio/mpeg',
  m4a: 'audio/mp4',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  spx: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
  '3gpp': 'audio/3gpp',
  '3gp': 'video/3gpp',
  avi: 'video/avi',
  mp4: 'video/mp4',
  m1v: 'video/mpeg',
  mpeg: 'video/mpeg',
  mpa: 'video/mpeg',
  mpg: 'video/mpeg',
  mpe: 'video/mpeg',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
function callbacks(env) {
  return {
    url_callback_mo: env.PROVIDER_MESSAGE_CALLBACK,
    url_callback_status: env.PROVIDER_STATUS_CALLBACK,
  };
}
function base(env) {
  return { broker_code: env.OTIMA_BROKER_CODE, customer_code: env.OTIMA_CUSTOMER_CODE };
}
function createTemplateRequest({ mobile, code }, env = process.env) {
  return {
    url: env.OTIMA_TEMPLATE_URL,
    body: {
      ...base(env),
      messages: [{ ...callbacks(env), whatsapp: mobile }],
      template_code: code,
    },
  };
}
function createMediaRequest({ mobile, url, caption = '' }, env = process.env) {
  const extension = new URL(url).pathname.split('.').pop().toLowerCase();
  const mime = mimeTypes[extension];
  if (!mime) throw fail('VALIDATION', 'Formato de arquivo não suportado.');
  return {
    url: env.OTIMA_MEDIA_URL,
    body: {
      ...base(env),
      ...callbacks(env),
      messages: [
        {
          document: '',
          extra_fields: {},
          file: { caption, file: url, mime_type: mime },
          whatsapp: mobile,
        },
      ],
    },
  };
}
module.exports = { createTemplateRequest, createMediaRequest };
