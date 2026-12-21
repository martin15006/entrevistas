'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  hoyBogota, horaBogota, esFechaIso, desdeFechaCorta, fechaCorta, fechaYHora, diaEnLetras, fechaIsoDesdeCelda,
  leerDiaEscrito, diaEscrito, leerDia,
} = require('../lib/fechas');

// 03:30 en UTC del 7 de noviembre = 22:30 del 6 de noviembre en Colombia (UTC-5).
const INSTANTE = new Date('2026-11-07T03:30:00Z');

test('RNF-15 · "hoy" y la hora son los de Colombia aunque en UTC ya sea otro día', () => {
  assert.equal(hoyBogota(INSTANTE), '2026-11-06');
  assert.equal(horaBogota(INSTANTE), '22:30');
});

test('RNF-15 · da lo mismo aunque el servidor esté en otra zona horaria (Tokio)', () => {
  const ruta = JSON.stringify(path.join(__dirname, '..', 'lib', 'fechas.js'));
  const codigo = `const f = require(${ruta}); const d = new Date('2026-11-07T03:30:00Z');`
    + 'process.stdout.write([f.hoyBogota(d), f.horaBogota(d), d.getHours()].join(" "));';
  const salida = execFileSync(process.execPath, ['-e', codigo], { env: { ...process.env, TZ: 'Asia/Tokyo' } });
  // getHours() = 12 demuestra que el proceso de verdad estaba en la hora de Tokio.
  assert.equal(salida.toString(), '2026-11-06 22:30 12');
});

test('RNF-15 · la medianoche de Colombia ya es el día siguiente', () => {
  assert.equal(hoyBogota(new Date('2026-11-07T04:59:00Z')), '2026-11-06');
  assert.equal(hoyBogota(new Date('2026-11-07T05:00:00Z')), '2026-11-07');
  assert.equal(horaBogota(new Date('2026-11-07T05:00:00Z')), '00:00');
});

test('base · día en letras para la hoja descargada (HU-15.3)', () => {
  assert.equal(diaEnLetras('2026-11-06'), 'VIERNES 6 DE NOVIEMBRE DEL 2026');
  assert.equal(diaEnLetras('2026-08-31'), 'LUNES 31 DE AGOSTO DEL 2026');
  assert.equal(diaEnLetras('2026-11-11'), 'MIÉRCOLES 11 DE NOVIEMBRE DEL 2026');
  assert.equal(diaEnLetras('2026-11-14'), 'SÁBADO 14 DE NOVIEMBRE DEL 2026');
  assert.equal(diaEnLetras('no es fecha'), '');
});

test('base · solo se aceptan fechas que existen', () => {
  assert.equal(esFechaIso('2026-02-28'), true);
  assert.equal(esFechaIso('2026-02-29'), false);
  assert.equal(esFechaIso('2028-02-29'), true);
  assert.equal(esFechaIso('2026-13-01'), false);
  assert.equal(esFechaIso('06/11/2026'), false);
});

test('base · el censo de la clínica trae DD/MM/AAAA (se lee así); la app muestra siempre AAAA/MM/DD (enmienda 32)', () => {
  assert.equal(desdeFechaCorta('06/11/2026'), '2026-11-06');
  assert.equal(desdeFechaCorta('6/11/2026'), '2026-11-06');
  assert.equal(desdeFechaCorta('31/02/2026'), null);
  assert.equal(desdeFechaCorta(''), null);
  assert.equal(fechaCorta('2026-11-06'), '2026/11/06');
  assert.equal(fechaCorta('2026-01-05'), '2026/01/05');
  for (const malo of ['2026-02-30', '06/11/2026', '2026/11/06', '', null, undefined, 5]) assert.equal(fechaCorta(malo), '', String(malo));
});

test('base · la fecha de ingreso se lee venga como texto o como fecha de Excel', () => {
  assert.equal(fechaIsoDesdeCelda('2026-10-20'), '2026-10-20');
  assert.equal(fechaIsoDesdeCelda(' 2026-10-20 '), '2026-10-20');
  assert.equal(fechaIsoDesdeCelda('20/10/2026'), '2026-10-20');
  assert.equal(fechaIsoDesdeCelda(new Date('2026-10-20T00:00:00Z')), '2026-10-20');
  assert.equal(fechaIsoDesdeCelda('2026-10-'), null);
  assert.equal(fechaIsoDesdeCelda(''), null);
  assert.equal(fechaIsoDesdeCelda(new Date('no')), null);
});

test('HU-11.2 · enmienda 32 · fechaYHora: "AAAA/MM/DD HH:MM" en Colombia, también si en UTC ya es el otro día', () => {
  assert.equal(fechaYHora('2026-11-07T03:30:00Z'), '2026/11/06 22:30');
  assert.equal(fechaYHora('2026-11-07T14:00:00.123456+00:00'), '2026/11/07 09:00');
  assert.equal(fechaYHora(null), '');
  assert.equal(fechaYHora(undefined), '');
  assert.equal(fechaYHora('no es una hora'), '');
});

test('HU-08.3 · HU-17.1 · enmienda 26 · leerDiaEscrito: "AAAA/MM/DD", también sin ceros y con espacios alrededor', () => {
  assert.equal(leerDiaEscrito('2026/12/18'), '2026-12-18');
  assert.equal(leerDiaEscrito('2026/1/5'), '2026-01-05');
  assert.equal(leerDiaEscrito('2026/01/5'), '2026-01-05');
  assert.equal(leerDiaEscrito('  2026/12/18 '), '2026-12-18');
  assert.equal(leerDiaEscrito('2028/02/29'), '2028-02-29', 'un año bisiesto');
  assert.equal(leerDiaEscrito('2026/12/31'), '2026-12-31', 'el último día');
});

test('HU-08.3 · HU-17.1 · enmienda 32 · leerDiaEscrito: también con «-» (el teclado numérico del celular no trae la «/»), con o sin ceros, y mezclando los dos', () => {
  assert.equal(leerDiaEscrito('2026-12-18'), '2026-12-18');
  assert.equal(leerDiaEscrito('2026-1-5'), '2026-01-05');
  assert.equal(leerDiaEscrito('2026-01-5'), '2026-01-05');
  assert.equal(leerDiaEscrito('  2026-12-18 '), '2026-12-18');
  assert.equal(leerDiaEscrito('2026-12/5'), '2026-12-05', 'mezclados');
  assert.equal(leerDiaEscrito('2026/12-5'), '2026-12-05', 'mezclados al revés');
  assert.equal(leerDiaEscrito('2028-02-29'), '2028-02-29', 'un año bisiesto');
});

test('HU-08.3 · HU-17.1 · enmienda 26 · leerDiaEscrito: lo que no es una fecha en ese orden da null', () => {
  for (const malo of [
    '18/12/2026', '12/18/2026', '26/12/18', '2026/18/12',
    '2026/13/01', '2026/00/10', '2026/12/00', '2026/12/32', '2026/02/30', '2026/2/29', '2026/04/31',
    '0000/01/01', '20260/12/18', '2026/12/180', '2026//12/18', '2026/12/18/', '2026/12/18x', 'x2026/12/18',
    '18-12-2026', '2026.12.18', '2026 12 18', '2026,12,18', '2026/12', '2026-12', '2026', 'hoy', '', '   ',
    '2026--12-18', '2026-12-', '-2026-12-18', '2026-13-01', '2026-02-30', '2026-12-18-5', '2026-12-18x',
    '٢٠٢٦/١٢/١٨', '2026/12/18\n2026/12/19',
  ]) assert.equal(leerDiaEscrito(malo), null, JSON.stringify(malo));
  for (const noTexto of [null, undefined, 20261218, {}, [], ['2026/12/18'], true]) {
    assert.equal(leerDiaEscrito(noTexto), null, String(noTexto));
  }
});

test('HU-08.3 · HU-17.1 · enmienda 26 · diaEscrito: de "AAAA-MM-DD" a "AAAA/MM/DD" (lo que se ve dentro del campo)', () => {
  assert.equal(diaEscrito('2026-12-18'), '2026/12/18');
  assert.equal(diaEscrito('2026-01-05'), '2026/01/05');
  for (const malo of ['2026-02-30', '2026/12/18', '18/12/2026', '', null, undefined, 5]) assert.equal(diaEscrito(malo), '', String(malo));
  assert.equal(leerDiaEscrito(diaEscrito('2026-11-07')), '2026-11-07', 'lo que se muestra se vuelve a leer igual');
});

test('HU-08.3 · HU-17.1 · enmienda 26 · leerDia: lo escrito a mano o lo que ya viaja en la dirección (AAAA-MM-DD)', () => {
  assert.equal(leerDia('2026/12/18'), '2026-12-18');
  assert.equal(leerDia('2026-12-18'), '2026-12-18');
  assert.equal(leerDia(' 2026-12-18 '), '2026-12-18');
  assert.equal(leerDia('2026-1-5'), '2026-01-05', 'enmienda 32: también sin ceros');
  for (const malo of ['18/12/2026', '2026-13-01', '2026-02-30', '<b>', '', null, undefined, ['2026-12-18']]) {
    assert.equal(leerDia(malo), null, String(malo));
  }
});
