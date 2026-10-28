'use strict';
function createTextRequest({ text, mobile }, environment = process.env) {
  if (!environment.OTIMA_TEXT_URL) return null;
  return {
    url: environment.OTIMA_TEXT_URL,
    body: {
      broker_code: environment.OTIMA_BROKER_CODE,
      customer_code: environment.OTIMA_CUSTOMER_CODE,
      url_callback_mo: environment.PROVIDER_MESSAGE_CALLBACK,
      url_callback_status: environment.PROVIDER_STATUS_CALLBACK,
      messages: [{ document: text, extra_fields: {}, text, whatsapp: mobile }],
    },
  };
}
module.exports = { createTextRequest };
