'use strict';

// Enmienda 31 (RN-16): las dos acciones nuevas del Registro, en palabras y en lo que anota el servidor.

const test = require('node:test');
const assert = require('node:assert/strict');
const { QUE, detalleDe, filaDe } = require('../lib/vista-registro');
const { crearAnotador, ACCIONES } = require('../lib/movimientos');

test('RN-16 · el Registro dice «Abrió una entrevista» y «Frenado por abrir muchas entrevistas»', () => {
  assert.equal(QUE.registro.ver_entrevista, 'Abrió una entrevista');
  assert.equal(QUE.registro.ver_frenado, 'Frenado por abrir muchas entrevistas');
});

test('RN-16 · el detalle dice la pantalla («Ver» o «Corregir») y, en el freno, cuánto fue (sin inventar lo que no está)', () => {
  assert.equal(detalleDe({ accion: 'ver_entrevista', detalle: { pantalla: 'ver' } }), 'Pantalla: Ver');
  assert.equal(detalleDe({ accion: 'ver_entrevista', detalle: { pantalla: 'corregir' } }), 'Pantalla: Corregir');
  assert.equal(detalleDe({ accion: 'ver_entrevista', detalle: { pantalla: '<b>otra</b>' } }), '');
  assert.equal(detalleDe({ accion: 'ver_entrevista', detalle: null }), '');
  assert.equal(detalleDe({ accion: 'ver_frenado', detalle: { limite: 40, minutos: 5 } }), 'Más de 40 entrevistas en 5 minutos');
  assert.equal(detalleDe({ accion: 'ver_frenado', detalle: { limite: 7, minutos: 2 } }), 'Más de 7 entrevistas en 2 minutos');
  assert.equal(detalleDe({ accion: 'ver_frenado', detalle: { limite: 'x', minutos: null } }), '');
  assert.equal(detalleDe({ accion: 'ver_frenado' }), '');
});

test('RN-16 · la fila de «Abrió una entrevista» muestra quién y a cuál paciente (cédula y nombre), con su IP', () => {
  const fila = filaDe({
    origen: 'registro', accion: 'ver_entrevista', en: '2026-12-21T15:00:00Z', quien: 'ANA PRUEBA', rol: 'usuario',
    cedula: '99123456', paciente: 'PEÑA PRUEBA', ip: '10.0.0.7', detalle: { pantalla: 'ver' },
  });
  assert.equal(fila.que, 'Abrió una entrevista');
  assert.equal(fila.sobre, '99123456 · PEÑA PRUEBA');
  assert.equal(fila.quien, 'ANA PRUEBA');
  assert.equal(fila.detalle, 'Pantalla: Ver');
  assert.equal(fila.ip, '10.0.0.7');
});

test('RN-16 · el servidor puede anotar las dos acciones, y la entrevista viaja solo cuando la hay', async () => {
  assert.ok(ACCIONES.has('ver_entrevista'), 'falta ver_entrevista en ACCIONES (lib/movimientos.js)');
  assert.ok(ACCIONES.has('ver_frenado'), 'falta ver_frenado en ACCIONES');
  const llamadas = [];
  const clientes = { admin: () => ({ rpc: async (nombre, argumentos) => { llamadas.push({ nombre, argumentos }); return { error: null }; } }) };
  const anotar = crearAnotador(clientes);
  await anotar({ ip: '10.1.2.3' }, 'ver_entrevista', { por: 'id-ana', entrevista: 34, detalle: { pantalla: 'ver' } });
  await anotar({ ip: '10.1.2.3' }, 'ver_frenado', { por: 'id-ana', detalle: { limite: 40, minutos: 5 } });
  assert.equal(llamadas[0].argumentos.p_accion, 'ver_entrevista');
  assert.equal(llamadas[0].argumentos.p_entrevista, 34);
  assert.deepEqual(llamadas[0].argumentos.p_detalle, { pantalla: 'ver' });
  assert.equal('p_entrevista' in llamadas[1].argumentos, false, 'sin entrevista no se manda el dato');
});
