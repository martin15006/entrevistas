'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearDatos } = require('../lib/datos');

function clienteQueResponde(...respuestas) {
  const llamadas = [];
  return {
    llamadas,
    rpc: async (nombre, argumentos) => {
      llamadas.push({ nombre, argumentos });
      return respuestas[Math.min(llamadas.length - 1, respuestas.length - 1)];
    },
  };
}

test('PYA tanda 10 · trabada un instante (40P01 o 40001): se intenta otra vez, una sola', async () => {
  for (const code of ['40P01', '40001']) {
    const cliente = clienteQueResponde({ data: null, error: { code } }, { data: { resultado: 'ok' }, error: null });
    assert.deepEqual(await crearDatos(cliente).marcarSalio(7), { resultado: 'ok' });
    assert.equal(cliente.llamadas.length, 2, code);
    assert.deepEqual(cliente.llamadas[1], { nombre: 'marcar_salio', argumentos: { p_id: 7 } }, 'la misma llamada');
  }
  const siempre = clienteQueResponde({ data: null, error: { code: '40P01' } });
  await assert.rejects(crearDatos(siempre).marcarSalio(7), { code: '40P01' });
  assert.equal(siempre.llamadas.length, 2, 'no más de una vez');
});

test('base · cualquier otro error no se repite (por ejemplo, la cuenta desactivada)', async () => {
  for (const code of ['42501', '22023', '23514']) {
    const cliente = clienteQueResponde({ data: null, error: { code } }, { data: { resultado: 'ok' }, error: null });
    await assert.rejects(crearDatos(cliente).marcarSalio(7), { code });
    assert.equal(cliente.llamadas.length, 1, code);
  }
});
