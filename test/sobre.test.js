'use strict';

// HU-13.5 · El sobre cerrado (lib/sobre.js): lo que va en la dirección de la página no se puede leer
// ni cambiar, vence, y un sobre de un uso no sirve para otro. Todo es inventado (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { cerrarSobre, abrirSobre, FORMA } = require('../lib/sobre');

const CLAVE = 'clave-de-firma-solo-para-pruebas-0123456789';
const AHORA = Date.parse('2026-11-19T15:00:00Z');
const OCHO_HORAS = 8 * 60 * 60 * 1000;
const opciones = { clave: CLAVE, proposito: 'buscar', ahora: AHORA, duracion: OCHO_HORAS };
const DATOS = { t: 'Peña 9900123456', c: 'id-ana' };

test('HU-13.5 · se abre con la misma clave y el mismo propósito, y no deja ver lo que guarda', () => {
  const sobre = cerrarSobre(DATOS, opciones);
  assert.match(sobre, FORMA);
  assert.deepEqual(abrirSobre(sobre, { ...opciones, ahora: AHORA + 1 }), DATOS);
  // Ni el texto, ni la cédula, ni la cuenta, ni esos mismos en base64 (lo que haría un "codificado" sin cifrar).
  for (const pedazo of ['Peña', 'Pena', '9900123456', 'id-ana', Buffer.from('9900123456').toString('base64url').slice(0, 10),
    Buffer.from(JSON.stringify(DATOS)).toString('base64url').slice(0, 12)]) {
    assert.ok(!sobre.includes(pedazo), `no debe verse "${pedazo}"`);
  }
  assert.notEqual(cerrarSobre(DATOS, opciones), sobre, 'cada sobre es distinto aunque guarde lo mismo');
});

test('HU-13.5 · PYA tanda 13 · todos los sobres miden lo mismo (720): el largo no delata lo buscado', () => {
  const cuenta = '123e4567-e89b-12d3-a456-426614174000'; // como un id de Supabase
  const largos = ['abc', '9900123456', String.fromCodePoint(0x1F600).repeat(100), '"\\'.repeat(50)]
    .map((t) => cerrarSobre({ t, c: cuenta }, opciones));
  assert.deepEqual(largos.map((s) => s.length), [720, 720, 720, 720]);
  for (const s of largos) assert.match(s, FORMA);
  assert.equal(abrirSobre(largos[2], opciones).t, String.fromCodePoint(0x1F600).repeat(100), '100 emoji vuelven enteros');
  // Algo que no cabe en el relleno no se cierra a medias: es un error del programa, no de la persona.
  assert.throws(() => cerrarSobre({ t: 'x'.repeat(600), c: cuenta }, opciones), /no cabe/);
});

test('HU-13.5 · vence a las 8 horas: 1 ms antes se abre, justo a las 8 horas ya no', () => {
  const sobre = cerrarSobre(DATOS, opciones);
  assert.deepEqual(abrirSobre(sobre, { ...opciones, ahora: AHORA + OCHO_HORAS - 1 }), DATOS);
  assert.equal(abrirSobre(sobre, { ...opciones, ahora: AHORA + OCHO_HORAS }), null);
});

test('HU-13.5 · cambiado, de otro propósito, con otra clave o basura: no se abre (y no se cae)', () => {
  const sobre = cerrarSobre(DATOS, opciones);
  const medio = Math.floor(sobre.length / 2);
  const cambiado = `${sobre.slice(0, medio)}${sobre[medio] === 'A' ? 'B' : 'A'}${sobre.slice(medio + 1)}`;
  assert.equal(abrirSobre(cambiado, opciones), null, 'una letra cambiada');
  assert.equal(abrirSobre(sobre, { ...opciones, proposito: 'otro' }), null, 'otro propósito');
  assert.equal(abrirSobre(sobre, { ...opciones, clave: `${CLAVE}x` }), null, 'otra clave');
  for (const basura of [undefined, null, 42, ['x'], '', 'abc', 'A'.repeat(40), 'A'.repeat(801), `${sobre}=`, `${sobre}%`, 'ñ'.repeat(50)]) {
    assert.equal(abrirSobre(basura, opciones), null, String(basura).slice(0, 20));
  }
});
