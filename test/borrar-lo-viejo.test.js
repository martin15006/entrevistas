'use strict';

// Enmienda 33 (HU-18.5, CB-32, CB-33): el servidor pide borrar lo de más de 365 días al arrancar y cada 24 horas.

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearBorradorDeLoViejo, CADA_MS } = require('../lib/borrar-lo-viejo');

const DIA = 24 * 60 * 60 * 1000;

/** La base que responde lo que se le diga, un reloj de mentira y un temporizador que se dispara a mano. */
function preparar({ respuestas = [{ data: { censos: 0, pacientes: 0, entrevistas: 0, movimientos: 0 }, error: null }] } = {}) {
  const llamadas = [];
  const restantes = [...respuestas];
  const clientes = {
    admin: () => ({
      rpc: async (nombre, ...resto) => {
        llamadas.push({ nombre, resto });
        const siguiente = restantes.length > 1 ? restantes.shift() : restantes[0];
        if (siguiente instanceof Error) throw siguiente;
        return siguiente;
      },
    }),
  };
  const errores = [];
  const avisos = [];
  const programados = [];
  let sinCerrar = 0;
  const temporizador = {
    cada: (funcion, ms) => {
      const id = { unref: () => { id.sinMantenerVivo = true; } };
      programados.push({ funcion, ms, id });
      sinCerrar += 1;
      return id;
    },
    parar: (id) => { id.parado = true; sinCerrar -= 1; },
  };
  const borrador = crearBorradorDeLoViejo({
    clientes,
    temporizador,
    registrar: (contexto, error) => errores.push({ contexto, error }),
    avisar: (texto) => avisos.push(texto),
  });
  return { borrador, llamadas, errores, avisos, programados, sinCerrar: () => sinCerrar };
}

test('HU-18.5 · es una vez al día: cada 24 horas', () => {
  assert.equal(CADA_MS, DIA);
});

test('HU-18.6 · el servidor pide el borrado sin mandar ningún número: los 365 días no se pueden cambiar desde acá', async () => {
  const { borrador, llamadas } = preparar();
  await borrador.borrar();
  assert.deepEqual(llamadas, [{ nombre: 'borrar_lo_viejo', resto: [] }]);
});

test('CB-32 · si no había nada viejo no se dice nada', async () => {
  const { borrador, avisos } = preparar();
  assert.deepEqual(await borrador.borrar(), { censos: 0, pacientes: 0, entrevistas: 0, movimientos: 0 });
  assert.deepEqual(avisos, []);
});

test('HU-18.4 · si se borró algo, el servidor lo dice con las cifras y nada más (sin nombres ni cédulas)', async () => {
  const { borrador, avisos } = preparar({ respuestas: [{ data: { censos: 2, pacientes: 5, entrevistas: 4, movimientos: 60 }, error: null }] });
  await borrador.borrar();
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0], 'Se borró lo de más de 365 días: 2 censos, 5 pacientes, 4 entrevistas, 60 movimientos.');
});

test('HU-18.5 · si la base responde con un error, no sube: se dice con su código y la app sigue', async () => {
  const error = { code: '42501', message: 'algo con la cédula 99123456' };
  const { borrador, errores } = preparar({ respuestas: [{ data: null, error }] });
  assert.equal(await borrador.borrar(), null);
  assert.equal(errores.length, 1);
  assert.equal(errores[0].contexto, 'borrar lo viejo');
  assert.equal(errores[0].error, error, 'se le pasa al registro de errores, que solo anota el código');
});

test('HU-18.5 · si la conexión se cae (el error se lanza), tampoco sube', async () => {
  const { borrador, errores } = preparar({ respuestas: [new Error('se cayó')] });
  assert.equal(await borrador.borrar(), null);
  assert.equal(errores.length, 1);
});

test('HU-18.5 · CB-33 · al arrancar pide el borrado una vez y deja programado el de cada 24 horas', async () => {
  const { borrador, llamadas, programados } = preparar();
  const { primera } = borrador.iniciar();
  await primera;
  assert.equal(llamadas.length, 1, 'una vez al arrancar');
  assert.equal(programados.length, 1);
  assert.equal(programados[0].ms, DIA);
});

test('HU-18.5 · cada 24 horas lo vuelve a pedir, y si una vez falló, la siguiente lo intenta otra vez', async () => {
  const { borrador, llamadas, errores, programados } = preparar({
    respuestas: [{ data: null, error: { code: 'PGRST000' } }, { data: { censos: 0, pacientes: 0, entrevistas: 0, movimientos: 0 }, error: null }],
  });
  const { primera } = borrador.iniciar();
  await primera;
  assert.equal(errores.length, 1, 'la de arrancar falló');
  await programados[0].funcion();
  assert.equal(llamadas.length, 2);
  assert.equal(errores.length, 1, 'la de las 24 horas ya salió bien');
});

test('HU-18.5 · el temporizador no mantiene vivo el proceso, y se puede parar', async () => {
  const { borrador, programados, sinCerrar } = preparar();
  const { primera, parar } = borrador.iniciar();
  await primera;
  assert.equal(programados[0].id.sinMantenerVivo, true);
  assert.equal(sinCerrar(), 1);
  parar();
  assert.equal(programados[0].id.parado, true);
  assert.equal(sinCerrar(), 0);
});

test('HU-18.5 · el servidor lo inicia al arrancar (server.js)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const servidor = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(servidor, /crearBorradorDeLoViejo\(\{ clientes \}\)\.iniciar\(\)/);
  assert.match(servidor, /crearApp\(config, \{ clientes \}\)/, 'la app y el borrado usan los mismos clientes');
});
