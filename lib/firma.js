'use strict';

const crypto = require('node:crypto');

/** Firma un texto para un propósito (una firma de un uso no sirve para otro). */
function firmar(proposito, texto, clave) {
  return crypto.createHmac('sha256', clave).update(`${proposito}:${texto}`).digest('base64url');
}

/** Compara dos textos sin dar pistas por lo que tarda. */
function iguales(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = { firmar, iguales };
