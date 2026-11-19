'use strict';

// HU-14 · La pantalla para ver una entrevista y copiar sus campos, armada con lo que devuelve
// ver_entrevista() (lib/ver.js). Sin base ni servidor. Todos los pacientes son inventados (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { armarVista } = require('../lib/ver');

const hecha = (extra = {}) => ({
  id: 1001, estado: 'entrevistado', piso: 'UCI', cama: 'Cama 3', cedula: '990000003', nombre: 'PACIENTE 3 PRUEBA',
  censo_fecha: '2026-11-11', edad: 34, fecha_accidente: '2026-11-10', hora_accidente: '18:40', lugar: 'Calle 10 con carrera 5',
  direccion: 'Barrio Prueba', telefono: '3001234567', tipo_declaracion: 'C/M', relato: 'Venía en la moto.', placa: 'ABC12D',
  placa_no_sabe: false, entrevistado_por: 'BETO PRUEBA', entrevistado_en: '2026-11-12T14:05:00Z', corregido_por: null,
  corregido_en: null, salio_por: null, salio_en: null, puede_corregir: true, ...extra,
});
const valores = (lista) => Object.fromEntries(lista.map((c) => [c.id, [c.nombre, c.valor, c.copiar]]));

test('HU-14.1 · HU-14.4 · cada campo con su nombre, su valor tal como se copia y "Copiar"', () => {
  const v = armarVista(hecha());
  assert.deepEqual(valores(v.paciente), {
    cama: ['Cama', 'Cama 3', true], servicio: ['Servicio', 'UCI', true], nombre: ['Nombre', 'PACIENTE 3 PRUEBA', true],
    cedula: ['Cédula', '990000003', true], censo: ['Censo', '11/11/2026', true],
  });
  assert.deepEqual(valores(v.campos), {
    edad: ['Edad', '34', true],
    fecha_accidente: ['Fecha del accidente', '10/11/2026', true], // HU-14.4: DD/MM/AAAA
    hora_accidente: ['Hora del accidente', '18:40', true], // HU-14.4: HH:MM
    lugar: ['Lugar del accidente', 'Calle 10 con carrera 5', true],
    direccion: ['Dirección de residencia', 'Barrio Prueba', true],
    telefono: ['Teléfono', '3001234567', true],
    declaracion: ['Declaración', 'C/M - Venía en la moto.', true], // HU-14.4: "C/M - [relato]"
    placa: ['Placa', 'ABC12D', true],
  });
  assert.deepEqual(v.campos.map((c) => c.id), ['edad', 'fecha_accidente', 'hora_accidente', 'lugar', 'direccion', 'telefono', 'declaracion', 'placa'], 'en el orden del formulario');
  assert.equal(valores(armarVista(hecha({ tipo_declaracion: 'PEATON' })).campos).declaracion[1], 'Peatón - Venía en la moto.', 'con el texto del botón');
  assert.deepEqual(v.textos, { copiar: 'Copiar', copiado: 'Copiado', mantenPresionado: 'Mantén presionado para copiar.' });
});

test('HU-14.3 · un campo vacío muestra "—" y no tiene "Copiar"; la placa con "No sabe" se ve y no se copia', () => {
  const v = valores(armarVista(hecha({ hora_accidente: null, direccion: '', telefono: '   ', placa: null, placa_no_sabe: true })).campos);
  assert.deepEqual(v.hora_accidente, ['Hora del accidente', '—', false]);
  assert.deepEqual(v.direccion, ['Dirección de residencia', '—', false]);
  assert.deepEqual(v.telefono, ['Teléfono', '—', false]);
  assert.deepEqual(v.placa, ['Placa', 'No sabe', false], 'aclaración de Martín, 2026-11-19');
  assert.deepEqual(valores(armarVista(hecha({ placa: null })).campos).placa, ['Placa', '—', false]);
  // Una que salió: todo lo de la entrevista vacío, y la declaración también.
  const salio = valores(armarVista(hecha({ estado: 'salio', edad: null, fecha_accidente: null, lugar: null, tipo_declaracion: null, relato: null })).campos);
  assert.deepEqual([salio.edad[1], salio.fecha_accidente[1], salio.declaracion], ['—', '—', ['Declaración', '—', false]]);
  // Algo que no es una fecha o una hora no se muestra como si lo fuera.
  const raro = valores(armarVista(hecha({ fecha_accidente: '2026-02-30', hora_accidente: '6pm' })).campos);
  assert.deepEqual([raro.fecha_accidente[1], raro.hora_accidente[1]], ['—', '—']);
});

test('HU-14.5 · el estado y quién y cuándo, para cada estado (aclaración de Martín, 2026-11-19)', () => {
  assert.equal(armarVista(hecha()).estado, 'Entrevistado · Hecha por BETO PRUEBA el 12/11/2026 09:05');
  assert.equal(armarVista(hecha({ corregido_por: 'ANA PRUEBA', corregido_en: '2026-11-13T01:30:00Z' })).estado,
    'Entrevistado · Hecha por BETO PRUEBA el 12/11/2026 09:05 · Corregida por ANA PRUEBA el 12/11/2026 20:30');
  assert.equal(armarVista(hecha({ estado: 'salio', salio_por: 'ANA PRUEBA', salio_en: '2026-11-12T15:00:00Z' })).estado,
    'Salió · Lo marcó ANA PRUEBA el 12/11/2026 10:00');
  assert.equal(armarVista(hecha({ estado: 'pendiente' })).estado, 'Pendiente');
});

test('HU-14 · "Corregir" solo si todavía se puede, y "Volver" a la pestaña y el día de donde vino', () => {
  const v = armarVista(hecha());
  assert.deepEqual([v.corregirHref, v.volver], ['/entrevistas/1001/corregir', '/entrevistas?pestana=entrevistados&dia=2026-11-12']);
  assert.equal(armarVista(hecha({ puede_corregir: false })).corregirHref, null, 'pasados los 3 días (enmienda 9)');
  const salio = armarVista(hecha({ estado: 'salio', salio_en: '2026-11-13T04:30:00Z' }));
  assert.deepEqual([salio.corregirHref, salio.volver], [null, '/entrevistas?pestana=salieron&dia=2026-11-12'], 'el día en Colombia');
  assert.equal(armarVista(hecha({ estado: 'pendiente' })).volver, '/entrevistas');
  // PYA tanda 12 · Si el enlace dijo de dónde venía, vuelve ahí (aunque la entrevista haya cambiado).
  assert.equal(armarVista(hecha({ estado: 'pendiente' }), { desde: 'salieron', dia: '2026-11-15' }).volver, '/entrevistas?pestana=salieron&dia=2026-11-15');
  assert.equal(armarVista(hecha(), { desde: 'entrevistados', dia: 'no' }).volver, '/entrevistas?pestana=entrevistados');
  assert.equal(armarVista(hecha(), { desde: 'otra', dia: '2026-11-15' }).volver, '/entrevistas?pestana=entrevistados&dia=2026-11-12', 'lo demás no se usa');
});

test('HU-13.2 · desde Buscar, "Volver" regresa a la búsqueda con su sobre (si tiene la forma de uno)', () => {
  const sobre = 'A'.repeat(39) + '_-b';
  assert.equal(armarVista(hecha(), { desde: 'buscar', b: sobre }).volver, `/buscar?b=${sobre}`);
  for (const raro of [undefined, '', 'corto', '<script>', `${sobre}&x=1`, 'A'.repeat(801), ['x']]) {
    assert.equal(armarVista(hecha(), { desde: 'buscar', b: raro }).volver, '/buscar', String(raro).slice(0, 12));
  }
  assert.equal(armarVista(hecha(), { desde: 'entrevistados', dia: '2026-11-15', b: sobre }).volver, '/entrevistas?pestana=entrevistados&dia=2026-11-15', 'el sobre solo cuenta desde Buscar');
});
