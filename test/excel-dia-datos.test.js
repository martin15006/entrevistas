'use strict';

// Enmienda 23 (HU-15), paso 2: el servidor le pide la hoja a la base y puede anotar la descarga.
// Lo escribe Martín; esta prueba es su "examen".

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearDatos } = require('../lib/datos');
const { crearAnotador, ACCIONES } = require('../lib/movimientos');

function clienteQueResponde(respuesta) {
  const llamadas = [];
  return {
    llamadas,
    rpc: async (nombre, argumentos) => {
      llamadas.push({ nombre, argumentos });
      return respuesta;
    },
  };
}

test('HU-15.2 · HU-15.4 · hojaDelDia(fecha, hoja) le pide a la base la hoja de ese día y devuelve sus filas', async () => {
  const filas = [{ servicio: 'OBSERVACION', cama: '101' }];
  for (const hoja of ['entrevistados', 'salieron']) {
    const cliente = clienteQueResponde({ data: filas, error: null });
    const datos = crearDatos(cliente);
    assert.equal(typeof datos.hojaDelDia, 'function', 'falta hojaDelDia en lib/datos.js');
    assert.deepEqual(await datos.hojaDelDia('2026-12-15', hoja), filas);
    assert.deepEqual(cliente.llamadas.at(-1), { nombre: 'hoja_del_dia', argumentos: { p_fecha: '2026-12-15', p_hoja: hoja } });
  }
});

test('HU-15.2 · si la base dice que no (por ejemplo, la cuenta se desactivó), el error sube y no se arma un Excel vacío', async () => {
  const cliente = clienteQueResponde({ data: null, error: { code: '42501' } });
  await assert.rejects(crearDatos(cliente).hojaDelDia('2026-12-15', 'entrevistados'), { code: '42501' });
});

test('RN-16 · descargar_excel es una acción del registro: el servidor la puede anotar', async () => {
  assert.ok(ACCIONES.has('descargar_excel'), 'falta descargar_excel en ACCIONES (lib/movimientos.js)');
  const llamadas = [];
  const clientes = { admin: () => ({ rpc: async (nombre, argumentos) => { llamadas.push({ nombre, argumentos }); return { error: null }; } }) };
  await crearAnotador(clientes)({ ip: '10.1.2.3' }, 'descargar_excel', { por: '00000000-0000-0000-0000-000000000001' });
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].nombre, 'anotar_movimiento');
  assert.equal(llamadas[0].argumentos.p_accion, 'descargar_excel');
});
