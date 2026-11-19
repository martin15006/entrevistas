'use strict';

// HU-13.5 · Un "sobre cerrado": guarda unos datos cifrados en un texto que puede ir en la dirección de
// la página sin que se lean (por ejemplo, lo que se buscó). Solo el servidor lo abre, y solo si:
// - nadie lo cambió (AES-256-GCM trae su propio sello);
// - es del mismo propósito (un sobre de un uso no sirve para otro);
// - no venció.
// La llave sale de CLAVE_FIRMA con HKDF, distinta para cada propósito: así esta llave nunca es la
// misma que la de las firmas (lib/firma.js). Solo node:crypto, sin librerías.

const crypto = require('node:crypto');

const LARGO_IV = 12; // lo que pide GCM
const LARGO_SELLO = 16;
// El contenido se rellena con espacios hasta un tamaño fijo antes de cifrar (JSON.parse los ignora). Así
// todos los sobres miden lo mismo: el largo no delata si se buscó una cédula o un nombre, y nunca pasa
// de FORMA (PYA tanda 13). Lo más largo que se guarda hoy (100 letras de 4 bytes + la cuenta) cabe en 512.
const RELLENO = 512;
/** Cómo se ve un sobre (base64url): con RELLENO = 512, 720 caracteres. Descarta basura antes de abrirlo. */
const FORMA = /^[A-Za-z0-9_-]{40,800}$/;

const llaves = new Map();
/** La llave de un propósito, sacada de la clave del .env (se calcula una vez). */
function llaveDe(clave, proposito) {
  const id = `${proposito}\u0000${clave}`;
  if (!llaves.has(id)) {
    llaves.set(id, Buffer.from(crypto.hkdfSync('sha256', clave, 'entrevistas · sobre', proposito, 32)));
  }
  return llaves.get(id);
}

/**
 * Cierra un sobre con `datos` (algo que se pueda pasar a JSON) que vale hasta `ahora + duracion`.
 * @param clave     CLAVE_FIRMA
 * @param proposito para qué es (por ejemplo 'buscar')
 * @param ahora     hora en milisegundos (las pruebas la mueven)
 * @param duracion  milisegundos que vale
 */
function cerrarSobre(datos, { clave, proposito, ahora, duracion }) {
  const iv = crypto.randomBytes(LARGO_IV);
  const cifrador = crypto.createCipheriv('aes-256-gcm', llaveDe(clave, proposito), iv);
  cifrador.setAAD(Buffer.from(proposito));
  const texto = Buffer.from(JSON.stringify({ d: datos, v: ahora + duracion }), 'utf8');
  if (texto.length > RELLENO) throw new Error('El sobre no cabe: es más grande de lo previsto'); // nunca con buscar
  const relleno = Buffer.concat([texto, Buffer.alloc(RELLENO - texto.length, 0x20)]);
  const contenido = Buffer.concat([cifrador.update(relleno), cifrador.final()]);
  return Buffer.concat([iv, cifrador.getAuthTag(), contenido]).toString('base64url');
}

/** Abre un sobre. Devuelve sus datos, o null si no tiene la forma, lo cambiaron, es de otro propósito o venció. */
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
    return null; // cambiado, otra llave u otro propósito: el sello no coincide
  }
}

module.exports = { cerrarSobre, abrirSobre, FORMA };
