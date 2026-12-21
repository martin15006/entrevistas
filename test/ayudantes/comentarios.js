'use strict';

// Saca los comentarios de un archivo (JS, CSS, EJS o SQL): { linea, texto, alFinal }.

const ANTES_DE_UNA_REGEX = new Set(['(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '*', '%', '<', '>', '~', '^']);
const PALABRAS_ANTES_DE_UNA_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'yield', 'await']);

function comentariosDeJs(texto, primeraLinea = 1) {
  const comentarios = [];
  let linea = primeraLinea;
  let codigoEnLaLinea = false;
  // Para los `${ ... }` de las plantillas de texto: cuántas llaves hay abiertas en cada una.
  const plantillas = [];
  let ultimo = '';
  let palabra = '';

  const avanzarLinea = () => { linea += 1; codigoEnLaLinea = false; };

  for (let i = 0; i < texto.length; i += 1) {
    const c = texto[i];
    const siguiente = texto[i + 1];
    if (c === '\n') { avanzarLinea(); continue; }
    if (/\s/.test(c)) continue;

    if (c === '/' && siguiente === '/') {
      let fin = texto.indexOf('\n', i);
      if (fin < 0) fin = texto.length;
      comentarios.push({ linea, texto: texto.slice(i + 2, fin).trim(), alFinal: codigoEnLaLinea });
      i = fin - 1;
      continue;
    }
    if (c === '/' && siguiente === '*') {
      let fin = texto.indexOf('*/', i + 2);
      if (fin < 0) fin = texto.length;
      const cuerpo = texto.slice(i + 2, fin);
      let desde = linea;
      let alFinal = codigoEnLaLinea;
      for (const parte of cuerpo.split('\n')) {
        const limpio = parte.replace(/^\s*\*+\s?/, '').trim();
        if (limpio !== '' || desde === linea) comentarios.push({ linea: desde, texto: limpio, alFinal });
        desde += 1;
        alFinal = false;
      }
      linea += cuerpo.split('\n').length - 1;
      codigoEnLaLinea = false;
      i = fin + 1;
      continue;
    }

    codigoEnLaLinea = true;

    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < texto.length && texto[j] !== c && texto[j] !== '\n') j += texto[j] === '\\' ? 2 : 1;
      i = j;
      ultimo = 'texto';
      palabra = '';
      continue;
    }
    if (c === '`' || (c === '}' && plantillas.length > 0 && plantillas[plantillas.length - 1] === 0)) {
      if (c === '}') plantillas.pop();
      let j = i + 1;
      let dentro = true;
      while (j < texto.length) {
        if (texto[j] === '\\') { j += 2; continue; }
        if (texto[j] === '\n') avanzarLinea();
        if (texto[j] === '`') break;
        if (texto[j] === '$' && texto[j + 1] === '{') { plantillas.push(0); dentro = false; break; }
        j += 1;
      }
      i = j + (dentro ? 0 : 1);
      codigoEnLaLinea = true;
      ultimo = dentro ? 'texto' : '{';
      palabra = '';
      continue;
    }
    if (c === '{' && plantillas.length > 0) plantillas[plantillas.length - 1] += 1;
    if (c === '}' && plantillas.length > 0) plantillas[plantillas.length - 1] -= 1;

    if (c === '/') {
      const esRegex = ultimo === '' || ANTES_DE_UNA_REGEX.has(ultimo) || PALABRAS_ANTES_DE_UNA_REGEX.has(palabra);
      if (esRegex) {
        let j = i + 1;
        let enClase = false;
        while (j < texto.length && texto[j] !== '\n') {
          if (texto[j] === '\\') { j += 2; continue; }
          if (texto[j] === '[') enClase = true;
          else if (texto[j] === ']') enClase = false;
          else if (texto[j] === '/' && !enClase) break;
          j += 1;
        }
        i = j;
        while (/[a-z]/i.test(texto[i + 1] ?? '')) i += 1;
        ultimo = 'regex';
        palabra = '';
        continue;
      }
    }

    if (/[A-Za-z0-9_$]/.test(c)) {
      palabra = /[A-Za-z0-9_$]/.test(texto[i - 1] ?? '') ? palabra + c : c;
      ultimo = 'palabra';
    } else {
      palabra = '';
      ultimo = c;
    }
  }
  return comentarios;
}

function comentariosDeCss(texto) {
  const comentarios = [];
  const re = /\/\*([\s\S]*?)\*\//g;
  let m;
  while ((m = re.exec(texto))) {
    const antes = texto.slice(0, m.index);
    const linea = antes.split('\n').length;
    const inicioDeLinea = antes.lastIndexOf('\n') + 1;
    const alFinal = antes.slice(inicioDeLinea).trim() !== '';
    m[1].split('\n').forEach((parte, n) => {
      const limpio = parte.replace(/^\s*\*+\s?/, '').trim();
      if (limpio !== '' || n === 0) comentarios.push({ linea: linea + n, texto: limpio, alFinal: n === 0 && alFinal });
    });
  }
  return comentarios;
}

function comentariosDeSql(texto) {
  const comentarios = [];
  texto.split('\n').forEach((lineaTexto, n) => {
    let enTexto = false;
    for (let i = 0; i < lineaTexto.length; i += 1) {
      const c = lineaTexto[i];
      if (c === "'") enTexto = !enTexto;
      if (!enTexto && c === '-' && lineaTexto[i + 1] === '-') {
        comentarios.push({ linea: n + 1, texto: lineaTexto.slice(i + 2).trim(), alFinal: lineaTexto.slice(0, i).trim() !== '' });
        break;
      }
    }
  });
  return comentarios;
}

function comentariosDeEjs(texto) {
  const comentarios = [];
  const lineaDe = (indice) => texto.slice(0, indice).split('\n').length;
  const re = /<%#([\s\S]*?)-?%>|<!--([\s\S]*?)-->|<%[-=_]?([\s\S]*?)-?%>/g;
  let m;
  while ((m = re.exec(texto))) {
    const linea = lineaDe(m.index);
    const antes = texto.slice(texto.lastIndexOf('\n', m.index) + 1, m.index);
    const alFinal = antes.trim() !== '';
    if (m[1] !== undefined || m[2] !== undefined) {
      const cuerpo = m[1] ?? m[2];
      cuerpo.split('\n').forEach((parte, n) => {
        if (parte.trim() !== '' || n === 0) comentarios.push({ linea: linea + n, texto: parte.trim(), alFinal: n === 0 && alFinal });
      });
    } else {
      for (const c of comentariosDeJs(m[3], linea)) comentarios.push({ ...c, alFinal: c.alFinal || (c.linea === linea && alFinal) });
    }
  }
  return comentarios;
}

function comentariosDe(archivo, texto) {
  if (archivo.endsWith('.js')) return comentariosDeJs(texto);
  if (archivo.endsWith('.css')) return comentariosDeCss(texto);
  if (archivo.endsWith('.sql')) return comentariosDeSql(texto);
  if (archivo.endsWith('.ejs')) return comentariosDeEjs(texto);
  throw new Error(`No sé leer los comentarios de ${archivo}`);
}

module.exports = { comentariosDe, comentariosDeJs, comentariosDeCss, comentariosDeSql, comentariosDeEjs };
