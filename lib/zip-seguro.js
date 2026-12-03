'use strict';

// Revisa un .zip antes de dárselo a ExcelJS, para frenar las "bombas zip".
// No le cree al tamaño que dice: descomprime cada parte de verdad, con un tope.

const zlib = require('node:zlib');

const FIRMA_FIN = 0x06054b50;
const FIRMA_CENTRAL = 0x02014b50;
const FIRMA_LOCAL = 0x04034b50;

// 50 MB en total (un censo real pesa menos de 1 MB).
const MAX_DESCOMPRIMIDO = 50 * 1024 * 1024;
const MAX_ENTRADAS = 1000;

function buscarFin(buffer) {
  const ultimo = buffer.length - 22;
  for (let i = ultimo; i >= Math.max(0, ultimo - 0xffff); i -= 1) {
    if (buffer.readUInt32LE(i) === FIRMA_FIN) return i;
  }
  return -1;
}

function revisarZip(buffer, { maxDescomprimido = MAX_DESCOMPRIMIDO, maxEntradas = MAX_ENTRADAS } = {}) {
  try {
    const fin = buscarFin(buffer);
    if (fin < 0) return false;

    const entradas = buffer.readUInt16LE(fin + 10);
    const inicioCentral = buffer.readUInt32LE(fin + 16);
    // Ningún censo necesita zip64 (más de 4 GB).
    if (entradas === 0xffff || inicioCentral === 0xffffffff) return false;
    if (entradas > maxEntradas) return false;

    let posicion = inicioCentral;
    let presupuesto = maxDescomprimido;

    for (let n = 0; n < entradas; n += 1) {
      if (buffer.readUInt32LE(posicion) !== FIRMA_CENTRAL) return false;
      const metodo = buffer.readUInt16LE(posicion + 10);
      const tamanoComprimido = buffer.readUInt32LE(posicion + 20);
      const largoNombre = buffer.readUInt16LE(posicion + 28);
      const largoExtra = buffer.readUInt16LE(posicion + 30);
      const largoComentario = buffer.readUInt16LE(posicion + 32);
      const inicioLocal = buffer.readUInt32LE(posicion + 42);
      posicion += 46 + largoNombre + largoExtra + largoComentario;

      if (buffer.readUInt32LE(inicioLocal) !== FIRMA_LOCAL) return false;
      const inicioDatos = inicioLocal + 30 + buffer.readUInt16LE(inicioLocal + 26) + buffer.readUInt16LE(inicioLocal + 28);
      const datos = buffer.subarray(inicioDatos, inicioDatos + tamanoComprimido);
      if (datos.length !== tamanoComprimido) return false;

      let tamanoReal;
      if (metodo === 0) tamanoReal = tamanoComprimido;
      else if (metodo === 8) {
        // Si al descomprimir pasa del tope que queda, Node lanza un error y se rechaza.
        tamanoReal = zlib.inflateRawSync(datos, { maxOutputLength: Math.max(1, presupuesto) }).length;
      } else return false;

      presupuesto -= tamanoReal;
      if (presupuesto < 0) return false;
    }
    return true;
  } catch {
    return false;
  }
}

module.exports = { revisarZip, MAX_DESCOMPRIMIDO, MAX_ENTRADAS };
