'use strict';
const { mobile } = require('../platform/security');
let baileysNumber = '';
function setBaileysNumber(value) {
  baileysNumber = value ? mobile(value) : '';
  return baileysNumber;
}
function currentNumber(env = process.env) {
  return (env.MESSAGING_PROVIDER || 'otima') === 'baileys'
    ? baileysNumber
    : String(env.CCS_MOBILE || '').replace('@c.us', '');
}
function currentAccount(env = process.env) {
  const number = currentNumber(env);
  return (env.MESSAGING_PROVIDER || 'otima') === 'baileys'
    ? number
      ? 'baileys:' + number
      : ''
    : env.PROVIDER_ACCOUNT || 'larmaria';
}
module.exports = { currentAccount, currentNumber, setBaileysNumber };
