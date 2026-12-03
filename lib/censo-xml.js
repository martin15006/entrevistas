'use strict';

// Lee el censo .xls del sistema (por dentro es XML) y arma una hoja igual a la de ExcelJS.
// Se trata como sospechoso: sin DOCTYPE, solo la primera hoja y con topes.

const { SaxesParser } = require('saxes');

const MAXIMO_FILA = 1_048_576;
const MAXIMO_COLUMNA = 16_384;
const MAXIMO_FILAS_CON_DATOS = 10_000;
const MAXIMO_TEXTO_CELDA = 32_767;
// Tope de etiquetas anidadas: muchas solo sirven para llenar la memoria.
const MAXIMO_PROFUNDIDAD = 64;
const NUMERO = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;

class ErrorXml extends Error {}

const local = (nombre) => nombre.slice(nombre.indexOf(':') + 1);

function atributo(nodo, nombre) {
  return nodo.attributes[`ss:${nombre}`] ?? nodo.attributes[nombre];
}

function entero(texto, maximo) {
  if (!/^\d{1,7}$/.test(String(texto))) throw new ErrorXml('índice no válido');
  const numero = Number(texto);
  if (numero < 1 || numero > maximo) throw new ErrorXml('índice fuera de rango');
  return numero;
}

function convertir(tipo, texto) {
  if (tipo === 'Number') {
    // Vacío queda vacío (si no, unos días vacíos serían día 0).
    const limpio = texto.trim();
    if (limpio === '') return '';
    return NUMERO.test(limpio) && Number.isFinite(Number(limpio)) ? Number(limpio) : texto;
  }
  if (tipo === 'DateTime') {
    const coincide = /^\s*(\d{4}-\d{2}-\d{2})T/.exec(texto);
    return coincide ? coincide[1] : texto;
  }
  if (tipo === 'Boolean') return texto.trim() === '1';
  if (tipo === 'Error') return '';
  return texto;
}

function decodificar(buffer) {
  const inicio = buffer.subarray(0, 200).toString('latin1');
  const declarada = /<\?xml[^>]*encoding=["']([^"']+)["']/i.exec(inicio)?.[1]?.toLowerCase();
  if (declarada && /^(iso-8859-1|latin1|windows-1252|cp1252)$/.test(declarada)) {
    return new TextDecoder('windows-1252').decode(buffer);
  }
  return new TextDecoder('utf-8').decode(buffer);
}

function crearHoja(filas, rowCount) {
  return {
    rowCount,
    findRow(numero) {
      const celdas = filas.get(numero);
      if (!celdas) return undefined;
      const enOrden = [...celdas].sort((a, b) => a[0] - b[0]);
      return {
        eachCell(alVer) { for (const [columna, value] of enOrden) alVer({ value }, columna); },
        findCell(columna) { return celdas.has(columna) ? { value: celdas.get(columna) } : undefined; },
      };
    },
  };
}

function hojaDesdeXml(buffer) {
  const filas = new Map();
  let ultimaFila = 0;
  let raiz = null;
  let hojas = 0;
  let enPrimeraHoja = false;
  let enComentario = 0;
  let fila = 0;
  let celdasDeLaFila = null;
  let columna = 0;
  let unirHacia = 0;
  let enCelda = false;
  let dato = null;
  let profundidad = 0;

  const parser = new SaxesParser({ xmlns: false });
  parser.on('doctype', () => { throw new ErrorXml('el censo no trae DOCTYPE'); });
  parser.on('opentag', (nodo) => {
    profundidad += 1;
    if (profundidad > MAXIMO_PROFUNDIDAD) throw new ErrorXml('demasiadas etiquetas una dentro de otra');
    const nombre = local(nodo.name);
    if (raiz === null) {
      raiz = nombre;
      if (raiz !== 'Workbook') throw new ErrorXml('no es un libro de Excel');
      return;
    }
    if (nombre === 'Worksheet') {
      hojas += 1;
      enPrimeraHoja = hojas === 1;
      return;
    }
    if (!enPrimeraHoja) return;
    if (nombre === 'Comment') { enComentario += 1; return; }
    if (enComentario > 0) return;

    if (nombre === 'Row') {
      const indice = atributo(nodo, 'Index');
      fila = indice === undefined ? fila + 1 : entero(indice, MAXIMO_FILA);
      if (fila > MAXIMO_FILA) throw new ErrorXml('demasiadas filas');
      celdasDeLaFila = new Map();
      columna = 0;
    } else if (nombre === 'Cell' && celdasDeLaFila) {
      const indice = atributo(nodo, 'Index');
      columna = indice === undefined ? columna + 1 : entero(indice, MAXIMO_COLUMNA);
      if (columna > MAXIMO_COLUMNA) throw new ErrorXml('demasiadas columnas');
      const unir = atributo(nodo, 'MergeAcross');
      unirHacia = unir === undefined ? 0 : entero(Number(unir) + 1, MAXIMO_COLUMNA) - 1;
      enCelda = true;
    } else if (nombre === 'Data' && enCelda) {
      dato = { tipo: atributo(nodo, 'Type') ?? 'String', texto: '' };
    }
  });
  const alTexto = (texto) => {
    if (!dato || enComentario > 0) return;
    dato.texto += texto;
    if (dato.texto.length > MAXIMO_TEXTO_CELDA) throw new ErrorXml('celda demasiado larga');
  };
  parser.on('text', alTexto);
  parser.on('cdata', alTexto);
  parser.on('closetag', (nodo) => {
    profundidad -= 1;
    const nombre = local(nodo.name);
    if (nombre === 'Worksheet') { enPrimeraHoja = false; return; }
    if (!enPrimeraHoja) return;
    if (nombre === 'Comment') { enComentario -= 1; return; }
    if (enComentario > 0) return;

    if (nombre === 'Data' && dato) {
      const valor = convertir(dato.tipo, dato.texto);
      if (valor !== '') celdasDeLaFila.set(columna, valor);
      dato = null;
    } else if (nombre === 'Cell') {
      columna += unirHacia;
      unirHacia = 0;
      enCelda = false;
    } else if (nombre === 'Row' && celdasDeLaFila) {
      if (celdasDeLaFila.size > 0) {
        filas.set(fila, celdasDeLaFila);
        if (filas.size > MAXIMO_FILAS_CON_DATOS) throw new ErrorXml('demasiadas filas');
        ultimaFila = Math.max(ultimaFila, fila);
      }
      celdasDeLaFila = null;
    }
  });

  parser.write(decodificar(buffer)).close();
  if (raiz !== 'Workbook') throw new ErrorXml('no es un libro de Excel');
  return hojas === 0 ? null : crearHoja(filas, ultimaFila);
}

const ESPACIO_DE_NOMBRES = 'urn:schemas-microsoft-com:office:spreadsheet';

function pareceXmlSpreadsheet(buffer) {
  const inicio = buffer.subarray(0, 8192).toString('latin1').replace(/^ï»¿/, '');
  return /^\s*<\?xml\b/.test(inicio) && inicio.includes(ESPACIO_DE_NOMBRES) && /<(\w+:)?Workbook\b/.test(inicio);
}

function pareceXlsViejo(buffer) {
  const firma = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  return buffer.length >= firma.length && firma.every((byte, i) => buffer[i] === byte);
}

module.exports = { hojaDesdeXml, pareceXmlSpreadsheet, pareceXlsViejo, ErrorXml };
