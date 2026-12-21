'use strict';

// Los comentarios son pocos, de una línea, van arriba del código y no llevan etiquetas del pacto.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { comentariosDe, comentariosDeJs, comentariosDeEjs, comentariosDeSql, comentariosDeCss } = require('./ayudantes/comentarios');

const RAIZ = path.join(__dirname, '..');
const IGNORAR = new Set(['node_modules', '.git', 'docs', 'datos-prueba', '.impeccable']);
// Lo que va al pacto y no al código: ids de historias y reglas, fechas y SQL numerados citados.
const ETIQUETAS = /\b(HU|CB|RN|RNF|OB|CL|PC|VULN)-\d+|\benmienda|\btandas?\s+\d|\bPYA\b|\b20\d\d-\d\d-\d\d\b|database\/\d\d/i;

function archivos(carpeta, salida = []) {
  for (const entrada of fs.readdirSync(carpeta, { withFileTypes: true })) {
    if (IGNORAR.has(entrada.name)) continue;
    const ruta = path.join(carpeta, entrada.name);
    if (entrada.isDirectory()) archivos(ruta, salida);
    else if (/\.(js|css|ejs|sql)$/.test(entrada.name)) salida.push(ruta);
  }
  return salida;
}

const todos = archivos(RAIZ).map((ruta) => {
  const rel = path.relative(RAIZ, ruta).replaceAll('\\', '/');
  return { rel, comentarios: comentariosDe(rel, fs.readFileSync(ruta, 'utf8')) };
});

/** Los comentarios que ocupan líneas seguidas son un solo bloque. */
function bloques(comentarios) {
  const salida = [];
  let actual = [];
  for (const c of comentarios) {
    if (actual.length > 0 && c.linea <= actual[actual.length - 1].linea + 1) actual.push(c);
    else { if (actual.length > 0) salida.push(actual); actual = [c]; }
  }
  if (actual.length > 0) salida.push(actual);
  return salida;
}

test('CL-13 · ningún comentario lleva etiquetas del pacto (HU, CB, RN, OB, CL, enmienda, tanda, PYA, fechas ni SQL numerados)', () => {
  const malos = [];
  for (const { rel, comentarios } of todos) {
    for (const c of comentarios) if (ETIQUETAS.test(c.texto)) malos.push(`${rel}:${c.linea}: ${c.texto.slice(0, 80)}`);
  }
  assert.deepEqual(malos, []);
});

test('CL-13 · ningún comentario va al final de una línea de código: van arriba', () => {
  const malos = [];
  for (const { rel, comentarios } of todos) {
    for (const c of comentarios) if (c.alFinal) malos.push(`${rel}:${c.linea}: ${c.texto.slice(0, 80)}`);
  }
  assert.deepEqual(malos, []);
});

test('CL-13 · los comentarios son de una línea (global.sql, donde vive la explicación de la base, puede tener más)', () => {
  const malos = [];
  for (const { rel, comentarios } of todos) {
    if (rel === 'database/global.sql') continue;
    for (const b of bloques(comentarios)) if (b.length > 1) malos.push(`${rel}:${b[0].linea} (${b.length} líneas)`);
  }
  assert.deepEqual(malos, []);
});

test('CL-13 · cada comentario cabe en una línea de pantalla: hasta 120 letras (global.sql puede más)', () => {
  const malos = [];
  for (const { rel, comentarios } of todos) {
    if (rel === 'database/global.sql') continue;
    for (const c of comentarios) if (c.texto.length > 120) malos.push(`${rel}:${c.linea} (${c.texto.length} letras)`);
  }
  assert.deepEqual(malos, []);
});

test('CL-13 · cada SQL numerado lleva a lo más una línea de comentario, arriba del todo', () => {
  const malos = [];
  for (const { rel, comentarios } of todos) {
    if (!/^database\/\d\d-/.test(rel)) continue;
    if (comentarios.length > 1 || (comentarios.length === 1 && comentarios[0].linea !== 1)) malos.push(`${rel}: comentarios en las líneas ${comentarios.map((c) => c.linea).join(', ')}`);
  }
  assert.deepEqual(malos, []);
});

test('base · el lector de comentarios no confunde textos, plantillas ni expresiones regulares con comentarios', () => {
  const js = [
    "const url = 'https://ejemplo.com/a'; // al final",
    'const t = `hola ${1 + 1} // no es comentario`;',
    'const r = /a\\/\\/b"\'/.test(x); // otra regex arriba',
    'const dividido = a / b; // división',
    '// sola',
    '/** una\n * dos */',
    'const plantilla = `a ${`b ${c}`} // sigue texto`;',
    'return /"/g; // regex después de return',
  ].join('\n');
  const c = comentariosDeJs(js);
  assert.deepEqual(c.map((x) => [x.linea, x.alFinal]), [[1, true], [3, true], [4, true], [5, false], [6, false], [7, false], [9, true]]);
  assert.deepEqual(c.map((x) => x.texto).filter(Boolean), ['al final', 'otra regex arriba', 'división', 'sola', 'una', 'dos', 'regex después de return']);
});

test('base · el lector de comentarios entiende CSS, SQL y EJS', () => {
  assert.deepEqual(comentariosDeCss('a { color: red; } /* al final */\n/* arriba */\nb {}'), [
    { linea: 1, texto: 'al final', alFinal: true }, { linea: 2, texto: 'arriba', alFinal: false },
  ]);
  assert.deepEqual(comentariosDeSql("select '--no'; -- sí\n-- arriba"), [
    { linea: 1, texto: 'sí', alFinal: true }, { linea: 2, texto: 'arriba', alFinal: false },
  ]);
  const ejs = '<%# arriba %>\n<p>texto</p> <!-- al final -->\n<% const x = 1; // dentro de un scriptlet\n-%>';
  assert.deepEqual(comentariosDeEjs(ejs).map((c) => [c.linea, c.texto, c.alFinal]), [
    [1, 'arriba', false], [2, 'al final', true], [3, 'dentro de un scriptlet', true],
  ]);
});
