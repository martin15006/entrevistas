'use strict';

// Enmiendas 26 y 27: public/js/fecha-escrita.js corre en el navegador; aquí se corre con un document de mentira.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODIGO = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'fecha-escrita.js'), 'utf8');

// Los textos los manda el servidor (lib/mensajes.js); aquí van marcados para ver cuál sale.
const AVISOS = {
  separador: 'AVISO-SEPARADOR', soloNumeros: 'AVISO-NUMEROS', anio: 'AVISO-ANIO', mes: 'AVISO-MES',
  dia: 'AVISO-DIA', demasiadas: 'AVISO-BARRAS', incompleta: 'AVISO-INCOMPLETA',
};

function elemento(extra = {}) {
  const oyentes = {};
  const atributos = new Map();
  return {
    oyentes,
    atributos,
    addEventListener: (tipo, oyente) => { oyentes[tipo] = oyente; },
    setAttribute: (nombre, valor) => atributos.set(nombre, String(valor)),
    removeAttribute: (nombre) => atributos.delete(nombre),
    getAttribute: (nombre) => atributos.get(nombre) ?? null,
    ...extra,
  };
}

/** Un filtro como el de la página: el campo, el botón del ícono, el campo de fecha del navegador y el texto rojo de abajo. */
function crearSelector({ campo = '', conBoton = true, conError = true, showPicker = 'bien', id = 'error-dia' } = {}) {
  const llamadas = [];
  const formulario = elemento();
  const texto = elemento({ value: campo, form: formulario, focus: () => llamadas.push('texto.focus') });
  texto.setAttribute('aria-describedby', id);
  const boton = elemento({ hidden: true });
  const nativo = elemento({
    value: '',
    hidden: true,
    focus: () => llamadas.push('nativo.focus'),
    click: () => llamadas.push('nativo.click'),
  });
  if (showPicker === 'bien') nativo.showPicker = () => llamadas.push('showPicker');
  if (showPicker === 'falla') nativo.showPicker = () => { throw new Error('NotAllowedError'); };
  const error = elemento({ hidden: true, textContent: '' });
  const piezas = { 'input[type="text"]': texto, '[data-fecha-boton]': conBoton ? boton : null, '[data-fecha-nativo]': nativo };
  const filtro = {
    querySelector: (selector) => piezas[selector] ?? null,
    getAttribute: (nombre) => (nombre === 'data-fecha-avisos' ? JSON.stringify(AVISOS) : null),
  };
  return { texto, boton, nativo, error: conError ? error : null, id, filtro, formulario, llamadas };
}

function cargar(...selectores) {
  const porId = Object.fromEntries(selectores.filter((s) => s.error).map((s) => [s.id, s.error]));
  vm.runInNewContext(CODIGO, {
    document: {
      querySelectorAll: (selector) => (selector === '[data-fecha-escrita]' ? selectores.map((s) => s.filtro) : []),
      getElementById: (id) => porId[id] ?? null,
    },
  });
}

/** Lo que se ve debajo del campo: el texto, o null si no se ve nada. */
const aviso = (s) => (s.error.hidden ? null : s.error.textContent);

function escribir(s, texto, evento = 'input') {
  s.texto.value = texto;
  s.texto.oyentes[evento]();
  return aviso(s);
}

function tocarVer(s) {
  const evento = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  s.formulario.oyentes.submit(evento);
  return { manda: !evento.defaultPrevented };
}

test('HU-08.3 · HU-17.1 · enmienda 26 · con JavaScript aparece el ícono de calendario; sin él, el campo de texto funciona solo', () => {
  const s = crearSelector();
  assert.equal(s.boton.hidden, true, 'antes de cargar el script, oculto');
  cargar(s);
  assert.equal(s.boton.hidden, false, 'el ícono aparece');
  assert.equal(s.nativo.hidden, false, 'y el campo de fecha del navegador existe (invisible por CSS) para poder abrirse');
  assert.equal(s.texto.value, '', 'el script no toca lo escrito');
  assert.equal(aviso(s), null, 'y no dice nada hasta que haya algo mal');
});

test('HU-08.3 · HU-17.1 · enmienda 26 · al tocar el ícono se abre el calendario, ya en el día escrito (AAAA/MM/DD, también sin ceros)', () => {
  for (const [escrito, esperado] of [
    ['2026/12/18', '2026-12-18'], ['2026/1/5', '2026-01-05'], [' 2026/11/07 ', '2026-11-07'],
    ['2026-12-18', '2026-12-18'], ['2026-1-5', '2026-01-05'], ['2026-12/5', '2026-12-05'],
    ['', ''], ['18/12/2026', ''], ['2026/13/40', ''], ['2026/02/30', ''], ['2026-02-30', ''], ['2026.12.18', ''],
  ]) {
    const s = crearSelector({ campo: escrito });
    cargar(s);
    s.boton.oyentes.click();
    assert.deepEqual(s.llamadas, ['showPicker'], JSON.stringify(escrito));
    assert.equal(s.nativo.value, esperado, JSON.stringify(escrito));
  }
});

test('HU-08.3 · HU-17.1 · enmienda 26 · si el navegador no sabe abrir el calendario con showPicker, se prueba enfocando y tocando el campo', () => {
  for (const showPicker of ['falla', 'no-existe']) {
    const s = crearSelector({ campo: '2026/12/18', showPicker });
    cargar(s);
    s.boton.oyentes.click();
    assert.deepEqual(s.llamadas, ['nativo.focus', 'nativo.click'], showPicker);
  }
});

test('HU-08.3 · HU-17.1 · enmienda 26 · la fecha elegida en el calendario se escribe sola en el campo como AAAA/MM/DD', () => {
  const s = crearSelector({ campo: '2026/12/18' });
  cargar(s);
  s.nativo.value = '2026-03-09';
  s.nativo.oyentes.change();
  assert.equal(s.texto.value, '2026/03/09');
  assert.deepEqual(s.llamadas, [], 'no manda nada: se toca «Ver» después');
  // Si se cierra el calendario sin elegir, lo escrito queda como estaba.
  s.nativo.value = '';
  s.nativo.oyentes.change();
  assert.equal(s.texto.value, '2026/03/09');
});

test('HU-08.3 · HU-17.1 · enmienda 27 · mientras se escribe sale, debajo del campo, solo el texto que corresponde a lo que está mal', () => {
  const s = crearSelector();
  cargar(s);
  for (const [escrito, clave] of [
    ['2026.12.5', 'separador'], ['2026.12.18', 'separador'], ['2026 12 18', 'separador'], ['2026,12,18', 'separador'], ['2026:12:18', 'separador'], ['2026_12_18', 'separador'],
    ['hola', 'soloNumeros'], ['2026/1a', 'soloNumeros'], ['2026/12/x', 'soloNumeros'], ['2026-12-x', 'soloNumeros'],
    ['18/12/2026', 'anio'], ['202/12/18', 'anio'], ['20266', 'anio'], ['20/', 'anio'], ['2026/12/18'.replace('2026', '26'), 'anio'],
    ['18-12-2026', 'anio'], ['202-12-18', 'anio'], ['20-', 'anio'], ['-2026-12-18', 'anio'],
    ['2026/13', 'mes'], ['2026/00', 'mes'], ['2026/0/', 'mes'], ['2026//5', 'mes'], ['2026/123', 'mes'], ['2026/13/01', 'mes'],
    ['2026-13', 'mes'], ['2026-00-5', 'mes'], ['2026-0-', 'mes'], ['2026--5', 'mes'], ['2026-13-01', 'mes'],
    ['2026/02/30', 'dia'], ['2026/12/32', 'dia'], ['2026/2/29', 'dia'], ['2100/2/29', 'dia'], ['2026/4/31', 'dia'], ['2026/12/00', 'dia'], ['2026/12/181', 'dia'],
    ['2026-02-30', 'dia'], ['2026-12-32', 'dia'], ['2026-4-31', 'dia'], ['2026-12/00', 'dia'],
    ['2026/12/18/5', 'demasiadas'], ['2026/12/18/', 'demasiadas'], ['2026-12-18-5', 'demasiadas'], ['2026-12-18-', 'demasiadas'], ['2026/12-18/5', 'demasiadas'],
  ]) {
    assert.equal(escribir(s, escrito), AVISOS[clave], `${JSON.stringify(escrito)} → ${clave}`);
    assert.equal(s.texto.getAttribute('aria-invalid'), 'true', `${JSON.stringify(escrito)}: el campo queda marcado como inválido`);
  }
});

test('HU-08.3 · HU-17.1 · enmienda 27 · con la fecha bien, o todavía por terminar de escribir, no sale nada', () => {
  const s = crearSelector();
  cargar(s);
  for (const bien of [
    '', '   ', '2', '2026', '2026/', '2026/1', '2026/0', '2026/12', '2026/12/', '2026/12/0', '2026/12/1', '2026/1/5', '2026/12/18', ' 2026/12/18 ',
    '2028/2/29', '2000/2/29', '2026/12/31', '2026/02/28',
    // Enmienda 32: con «-» (el teclado numérico del celular no trae la «/»), igual de bien, también mezclados.
    '2026-', '2026-1', '2026-0', '2026-12', '2026-12-', '2026-12-0', '2026-12-1', '2026-1-5', '2026-12-18', ' 2026-12-18 ', '2028-2-29', '2000-2-29',
    '2026-12/5', '2026/12-5', '2026-12/18', '2026/12-18',
  ]) {
    assert.equal(escribir(s, bien), null, JSON.stringify(bien));
    assert.equal(s.texto.getAttribute('aria-invalid'), null, `${JSON.stringify(bien)}: sin marca de error`);
  }
});

test('HU-08.3 · HU-17.1 · enmienda 27 · el texto rojo sale solo mientras está mal: al corregir, se va', () => {
  const s = crearSelector();
  cargar(s);
  assert.equal(escribir(s, '2026.12.5'), AVISOS.separador);
  assert.equal(escribir(s, '2026/12/5'), null, 'corregido: no queda nada');
  assert.equal(s.error.textContent, '', 'ni texto escondido');
  assert.equal(escribir(s, '2026/13'), AVISOS.mes);
  assert.equal(escribir(s, ''), null, 'y borrar todo también lo quita');
});

test('HU-08.3 · HU-17.1 · enmienda 27 · lo que solo está incompleto se avisa al salir del campo, no mientras se escribe', () => {
  const s = crearSelector();
  cargar(s);
  for (const incompleto of ['2026', '2026/', '2026/12', '2026/12/', '2026/1', '2026/1/', '2026-', '2026-12', '2026-12-', '2026-1-']) {
    assert.equal(escribir(s, incompleto), null, `${JSON.stringify(incompleto)} mientras se escribe`);
    assert.equal(escribir(s, incompleto, 'blur'), AVISOS.incompleta, `${JSON.stringify(incompleto)} al salir del campo`);
  }
  assert.equal(escribir(s, '2026/0', 'blur'), AVISOS.mes, 'un mes en 0, al salir');
  assert.equal(escribir(s, '2026/12/0', 'blur'), AVISOS.dia, 'un día en 0, al salir');
  assert.equal(escribir(s, '', 'blur'), null, 'un campo vacío no es un error');
  assert.equal(escribir(s, '2026/12/18', 'blur'), null, 'una fecha buena, tampoco');
});

test('HU-08.3 · HU-17.1 · enmienda 27 · «Ver» con algo mal o incompleto no manda nada y deja el texto rojo; con la fecha bien, o vacío, manda', () => {
  const s = crearSelector();
  cargar(s);
  for (const [escrito, clave] of [
    ['2026.12.5', 'separador'], ['18/12/2026', 'anio'], ['2026/13/40', 'mes'], ['2026/02/30', 'dia'], ['2026/12/', 'incompleta'], ['2026', 'incompleta'], ['2026/12/0', 'dia'],
    ['18-12-2026', 'anio'], ['2026-13-40', 'mes'], ['2026-02-30', 'dia'], ['2026-12-', 'incompleta'], ['2026-12-0', 'dia'],
  ]) {
    s.texto.value = escrito;
    s.llamadas.length = 0;
    assert.equal(tocarVer(s).manda, false, `${JSON.stringify(escrito)}: no manda`);
    assert.equal(aviso(s), AVISOS[clave], `${JSON.stringify(escrito)}: ${clave}`);
    assert.deepEqual(s.llamadas, ['texto.focus'], `${JSON.stringify(escrito)}: el cursor vuelve al campo`);
  }
  for (const bien of ['2026/12/18', '2026/1/5', ' 2026/12/18 ', '2026-12-18', '2026-1-5', ' 2026-12-18 ', '2026-12/5']) {
    s.texto.value = bien;
    assert.equal(tocarVer(s).manda, true, `${JSON.stringify(bien)}: manda`);
    assert.equal(aviso(s), null, `${JSON.stringify(bien)}: sin texto rojo`);
  }
  // Vacío: «Ver» muestra la lista de hoy y no dice nada (un campo vacío no es un error).
  for (const vacio of ['', '   ']) {
    s.texto.value = vacio;
    assert.equal(tocarVer(s).manda, true, JSON.stringify(vacio));
    assert.equal(aviso(s), null, JSON.stringify(vacio));
  }
});

test('HU-08.3 · HU-17.1 · enmienda 27 · elegir un día en el calendario quita el texto rojo que hubiera', () => {
  const s = crearSelector({ campo: '2026.12.5' });
  cargar(s);
  escribir(s, '2026.12.5');
  assert.equal(aviso(s), AVISOS.separador);
  s.nativo.value = '2026-03-09';
  s.nativo.oyentes.change();
  assert.equal(s.texto.value, '2026/03/09');
  assert.equal(aviso(s), null);
  assert.equal(s.texto.getAttribute('aria-invalid'), null);
});

test('HU-08.3 · HU-17.1 · enmiendas 26 y 27 · cada filtro es independiente y uno sin sus piezas no rompe a los demás', () => {
  const a = crearSelector({ campo: '2026/12/18', id: 'error-a' });
  const sinBoton = crearSelector({ campo: '2026/12/17', conBoton: false, id: 'error-b' });
  const sinError = crearSelector({ campo: '2026/12/16', conError: false, id: 'error-c' });
  const b = crearSelector({ campo: '2026/11/05', id: 'error-d' });
  cargar(a, sinBoton, sinError, b);
  assert.equal(sinBoton.boton.hidden, true, 'sin su botón no se toca nada');
  a.nativo.value = '2026-01-02';
  a.nativo.oyentes.change();
  assert.equal(a.texto.value, '2026/01/02');
  assert.equal(b.texto.value, '2026/11/05', 'el otro filtro no cambia');
  b.boton.oyentes.click();
  assert.equal(b.nativo.value, '2026-11-05');
  assert.equal(a.nativo.value, '2026-01-02');
  // Un texto malo en uno no se ve en el otro.
  assert.equal(escribir(a, '2026.12.5'), AVISOS.separador);
  assert.equal(aviso(b), null);
  // Sin su texto rojo, el filtro no se rompe al escribir.
  assert.doesNotThrow(() => sinError.texto.oyentes.input());
});
