'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contrasenaAlAzar, LETRAS, NUMEROS } = require('../public/js/contrasena-al-azar');
const { revisarContrasenaNueva } = require('../lib/cuentas');

const FORMA = /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/;

/** Un azar falso: cada llamada entrega su lote de bytes y rellena con ceros (el cero es la "a"). */
function azarFalso(lotes) {
  const azar = (bytes) => {
    bytes.fill(0);
    bytes.set((lotes[azar.llamadas++] ?? []).slice(0, bytes.length));
    return bytes;
  };
  azar.llamadas = 0;
  return azar;
}

test('HU-02.3 · HU-02.9 · «Generar» da 3 grupos de 4, con letras y números, y el servidor la acepta', () => {
  const vistas = new Set();
  for (let i = 0; i < 500; i++) {
    const contrasena = contrasenaAlAzar();
    assert.match(contrasena, FORMA);
    assert.match(contrasena, /[a-z]/);
    assert.match(contrasena, /[0-9]/);
    assert.deepEqual(revisarContrasenaNueva({ contrasena }), { contrasena });
    vistas.add(contrasena);
  }
  assert.equal(vistas.size, 500, 'no se repite');
});

test('HU-02.3 · HU-02.9 · «Generar» no usa los símbolos que se confunden al dictar', () => {
  const simbolos = LETRAS + NUMEROS;
  for (const confuso of '0o1li') assert.ok(!simbolos.includes(confuso), confuso);
  assert.equal(new Set(simbolos).size, 31);
  assert.match(LETRAS, /^[a-z]+$/);
  assert.match(NUMEROS, /^[2-9]+$/);
});

test('HU-02.3 · HU-02.9 · «Generar» descarta los bytes que darían sesgo y repite si no salen letras y números', () => {
  // Solo letras, después solo números y al final los dos: 255 y 248 se descartan, 247 es el "9" y 23 el "2".
  const azar = azarFalso([[], new Array(24).fill(23), [255, 248, 247, 23]]);
  assert.equal(contrasenaAlAzar(azar), '92aa-aaaa-aaaa');
  assert.equal(azar.llamadas, 3);

  // Si un lote trae muchos descartados, pide más bytes en el mismo intento.
  const otro = azarFalso([[...new Array(20).fill(250), 23]]);
  assert.equal(contrasenaAlAzar(otro), '2aaa-aaaa-aaaa');
  assert.equal(otro.llamadas, 2);
});

test('HU-02.3 · HU-02.9 · «Generar» usa el azar seguro del navegador, nunca Math.random', () => {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'contrasena-al-azar.js'), 'utf8');
  assert.ok(codigo.includes('crypto.getRandomValues'));
  assert.ok(!codigo.includes('Math.random'));
});
