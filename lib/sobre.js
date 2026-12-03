'use strict';

// Un "sobre cerrado": datos cifrados que pueden ir en la dirección sin que se lean.
// Solo el servidor lo abre, si nadie lo cambió, es del mismo propósito y no venció.

const crypto = require('node:crypto');

const LARGO_IV = 12;
const LARGO_SELLO = 16;
// Se rellena hasta un tamaño fijo: así todos los sobres miden lo mismo y el largo no delata lo buscado.
const RELLENO = 512;
const FORMA = /^[A-Za-z0-9_-]{40,800}$/;

const llaves = new Map();
function llaveDe(clave, proposito) {
  const id = `${proposito}\u0000${clave}`;
  if (!llaves.has(id)) {
    llaves.set(id, Buffer.from(crypto.hkdfSync('sha256', clave, 'entrevistas · sobre', proposito, 32)));
  }
  return llaves.get(id);
}

function cerrarSobre(datos, { clave, proposito, ahora, duracion }) {
  const iv = crypto.randomBytes(LARGO_IV);
  const cifrador = crypto.createCipheriv('aes-256-gcm', llaveDe(clave, proposito), iv);
  cifrador.setAAD(Buffer.from(proposito));
  const texto = Buffer.from(JSON.stringify({ d: datos, v: ahora + duracion }), 'utf8');
  if (texto.length > RELLENO) throw new Error('El sobre no cabe: es más grande de lo previsto');
  const relleno = Buffer.concat([texto, Buffer.alloc(RELLENO - texto.length, 0x20)]);
  const contenido = Buffer.concat([cifrador.update(relleno), cifrador.final()]);
  return Buffer.concat([iv, cifrador.getAuthTag(), contenido]).toString('base64url');
}

function abrirSobre(sobre, { clave, proposito, ahora }) {
  if (typeof sobre !== 'string' || !FORMA.test(sobre)) return null;
  try {
    const todo = Buffer.from(sobre, 'base64url');
    if (todo.length <= LARGO_IV + LARGO_SELLO) return null;
    const descifrador = crypto.createDecipheriv('aes-256-gcm', llaveDe(clave, proposito), todo.subarray(0, LARGO_IV), { authTagLength: LARGO_SELLO });
    descifrador.setAAD(Buffer.from(proposito));
    descifrador.setAuthTag(todo.subarray(LARGO_IV, LARGO_IV + LARGO_SELLO));
    const texto = Buffer.concat([descifrador.update(todo.subarray(LARGO_IV + LARGO_SELLO)), descifrador.final()]).toString('utf8');
    const { d, v } = JSON.parse(texto);
    return typeof v === 'number' && ahora < v ? d : null;
  } catch {
    return null;
  }
}

module.exports = { cerrarSobre, abrirSobre, FORMA };
