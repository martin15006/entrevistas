'use strict';

// Enmienda 31 (HU-14.6): el freno por cuenta de las entrevistas que se abren por su número.

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearFrenoDeLecturas, LIMITE, VENTANA_MS, ESPERA_MS } = require('../lib/frenar-lecturas');

const MINUTO = 60 * 1000;
const PASA = { frenado: false, recienFrenado: false };

function preparar() {
  let ahora = Date.parse('2026-12-21T15:00:00Z');
  const freno = crearFrenoDeLecturas({ reloj: () => ahora });
  return { freno, avanzar: (ms) => { ahora += ms; } };
}

/** Abre las entrevistas 1 a n con la cuenta (todas distintas). */
function abrir(freno, cuenta, desde, hasta) {
  const resultados = [];
  for (let id = desde; id <= hasta; id += 1) resultados.push(freno(cuenta, String(id)));
  return resultados;
}

test('HU-14.6 · son 40 entrevistas distintas en 5 minutos, y 5 minutos de espera', () => {
  assert.equal(LIMITE, 40);
  assert.equal(VENTANA_MS, 5 * MINUTO);
  assert.equal(ESPERA_MS, 5 * MINUTO);
});

test('HU-14.6 · las 40 primeras distintas pasan y la 41 se frena (N y N+1)', () => {
  const { freno } = preparar();
  assert.ok(abrir(freno, 'ana', 1, 40).every((r) => r.frenado === false && r.recienFrenado === false));
  assert.deepEqual(freno('ana', '41'), { frenado: true, recienFrenado: true });
});

test('HU-14.6 · el freno se anota una sola vez: lo que sigue está frenado, pero ya no es nuevo', () => {
  const { freno } = preparar();
  abrir(freno, 'ana', 1, 40);
  assert.equal(freno('ana', '41').recienFrenado, true);
  assert.deepEqual(freno('ana', '42'), { frenado: true, recienFrenado: false });
  assert.deepEqual(freno('ana', '43'), { frenado: true, recienFrenado: false });
});

test('HU-14.6 · abrir otra vez la misma no cuenta: se puede repetir sin límite y no gasta el cupo', () => {
  const { freno } = preparar();
  for (let vez = 0; vez < 200; vez += 1) assert.deepEqual(freno('ana', '7'), PASA);
  // Con 39 más distintas son 40 en total: la 41 distinta es la que frena.
  assert.ok(abrir(freno, 'ana', 8, 46).every((r) => r.frenado === false));
  assert.deepEqual(freno('ana', '7'), PASA, 'una ya abierta sigue pasando mientras no haya freno');
  assert.deepEqual(freno('ana', '47'), { frenado: true, recienFrenado: true });
});

test('HU-14.6 · una entrevista abierta hace 5 minutos ya no cuenta, y una de hace 4 minutos 59 segundos sí', () => {
  const dentro = preparar();
  abrir(dentro.freno, 'ana', 1, 40);
  dentro.avanzar(5 * MINUTO - 1);
  assert.deepEqual(dentro.freno('ana', '41'), { frenado: true, recienFrenado: true }, 'a 4:59.999 todavía cuentan las 40');

  const fuera = preparar();
  abrir(fuera.freno, 'ana', 1, 40);
  fuera.avanzar(5 * MINUTO);
  assert.deepEqual(fuera.freno('ana', '41'), PASA, 'a los 5:00 ya salieron de la ventana');
});

test('HU-14.6 · la ventana corre sola: abrir una cada 8 segundos nunca frena', () => {
  const { freno, avanzar } = preparar();
  for (let id = 1; id <= 200; id += 1) {
    assert.deepEqual(freno('ana', String(id)), PASA, `la ${id}`);
    avanzar(8 * 1000);
  }
});

test('HU-14.6 · frenada, no se le abre ninguna durante 5 minutos (ni la que ya había abierto), y después queda como nueva', () => {
  const { freno, avanzar } = preparar();
  abrir(freno, 'ana', 1, 40);
  assert.equal(freno('ana', '41').frenado, true);

  avanzar(5 * MINUTO - 1);
  assert.deepEqual(freno('ana', '5'), { frenado: true, recienFrenado: false }, 'ni una repetida, a 4:59.999 de la espera');
  assert.deepEqual(freno('ana', '99'), { frenado: true, recienFrenado: false });

  avanzar(1);
  assert.deepEqual(freno('ana', '99'), PASA, 'a los 5:00 de espera se abre otra vez');
  assert.ok(abrir(freno, 'ana', 100, 138).every((r) => r.frenado === false), 'el cupo empezó de cero: 39 más completan 40');
  assert.deepEqual(freno('ana', '139'), { frenado: true, recienFrenado: true }, 'y el freno vuelve a anotarse');
});

test('HU-14.6 · el freno es por cuenta: lo de una no gasta el cupo de otra, ni la frena', () => {
  const { freno } = preparar();
  abrir(freno, 'ana', 1, 40);
  assert.equal(freno('ana', '41').frenado, true);
  assert.deepEqual(freno('beto', '41'), PASA);
  assert.ok(abrir(freno, 'beto', 1, 39).every((r) => r.frenado === false));
  assert.deepEqual(freno('beto', '42'), { frenado: true, recienFrenado: true });
});

test('HU-14.6 · lo que llega como número (aunque no exista) también cuenta', () => {
  const { freno } = preparar();
  // El freno no sabe si existen: cuenta lo que se pide.
  assert.ok(abrir(freno, 'ana', 90001, 90040).every((r) => r.frenado === false));
  assert.deepEqual(freno('ana', '1'), { frenado: true, recienFrenado: true });
});

test('base · el reloj de verdad se usa si no se le da uno', () => {
  const freno = crearFrenoDeLecturas();
  assert.deepEqual(freno('ana', '1'), PASA);
});
