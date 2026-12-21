'use strict';

// Enmienda 33 (HU-18.4): cómo se ve en el Registro el movimiento «Borró datos de más de 365 días».

const test = require('node:test');
const assert = require('node:assert/strict');
const { QUE, detalleDe, filaDe } = require('../lib/vista-registro');
const { ACCIONES } = require('../lib/movimientos');

test('HU-18.4 · el Registro dice «Borró datos de más de 365 días»', () => {
  assert.equal(QUE.registro.borro_datos_viejos, 'Borró datos de más de 365 días');
});

test('HU-18.4 · el detalle son solo cifras, con singular y plural, sin lo que está en cero', () => {
  const borro = (detalle) => detalleDe({ accion: 'borro_datos_viejos', detalle });
  assert.equal(borro({ censos: 2, pacientes: 5, entrevistas: 4, movimientos: 60 }), '2 censos, 5 pacientes, 4 entrevistas, 60 movimientos');
  assert.equal(borro({ censos: 1, pacientes: 1, entrevistas: 1, movimientos: 1 }), '1 censo, 1 paciente, 1 entrevista, 1 movimiento');
  assert.equal(borro({ censos: 0, pacientes: 0, entrevistas: 0, movimientos: 3 }), '3 movimientos');
  assert.equal(borro({ censos: 'x', pacientes: null, entrevistas: -2, movimientos: 1.5 }), '');
  assert.equal(borro(null), '');
});

test('HU-18.4 · la fila no tiene cuenta que la hiciera: dice «Sistema», y no muestra ningún paciente', () => {
  const fila = filaDe({
    origen: 'registro', accion: 'borro_datos_viejos', en: '2026-12-21T08:00:00Z', quien: null, rol: null,
    cuenta: null, correo: null, cedula: null, paciente: null, ip: null, detalle: { censos: 2, pacientes: 5, entrevistas: 4, movimientos: 60 },
  });
  assert.equal(fila.que, 'Borró datos de más de 365 días');
  assert.equal(fila.quien, 'Sistema');
  assert.equal(fila.sobre, '');
  assert.equal(fila.detalle, '2 censos, 5 pacientes, 4 entrevistas, 60 movimientos');
});

test('HU-18.6 · «borro_datos_viejos» no es de las que anota el servidor: la anota la base al borrar', () => {
  assert.equal(ACCIONES.has('borro_datos_viejos'), false);
});
