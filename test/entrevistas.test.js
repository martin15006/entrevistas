'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { armarEntrevistas } = require('../lib/entrevistas');

const HOY = '2026-11-12';

const pendiente = (id, piso, extra = {}) => ({
  id, piso, cama: `Cama ${id}`, cedula: `99000000${id}`, nombre: `PACIENTE ${id} PRUEBA`, censo_fecha: HOY,
  en_curso_por: null, ...extra,
});
const hecha = (id, piso, extra = {}) => ({
  id, piso, cama: `Cama ${id}`, cedula: `99000000${id}`, nombre: `PACIENTE ${id} PRUEBA`, censo_fecha: HOY,
  por: 'ANA PRUEBA', en: '2026-11-12T14:30:00Z', ...extra,
});
const resultado = (extra = {}) => ({
  hoy: HOY, dia: HOY, dias_censo: [HOY, '2026-11-11'], dias: [HOY],
  pendientes: [], entrevistados: [], salieron: [], ...extra,
});
const armar = (r, opciones = {}) => armarEntrevistas(r, { hoy: HOY, ...opciones });

test('HU-08.1 · las pestañas "Pendientes (N)", "Entrevistados" y "Salieron", con "Pendientes" abierta', () => {
  const v = armar(resultado({ pendientes: [pendiente(1, 'UCI'), pendiente(2, 'UCI')] }));
  assert.deepEqual(v.pestanas.map((p) => [p.texto, p.href, p.activa]), [
    ['Pendientes (2)', '/entrevistas', true],
    ['Entrevistados', '/entrevistas?pestana=entrevistados', false],
    ['Salieron', '/entrevistas?pestana=salieron', false],
  ]);
  assert.equal(armar(resultado(), { pestana: 'no-existe' }).pestana, 'pendientes');
  assert.equal(armar(resultado()).pestanas[0].texto, 'Pendientes (0)');
});

test('HU-08.2 · RN-09 · las pendientes van por servicio, con cama, nombre y cédula', () => {
  const v = armar(resultado({ pendientes: [pendiente(3, 'Observacion'), pendiente(4, 'UCI'), pendiente(5, 'Observacion')] }));
  assert.deepEqual(v.grupos.map((g) => g.titulo), ['Observacion · 2', 'UCI · 1']);
  const [primera] = v.grupos[0].candidatos;
  assert.deepEqual([primera.cama, primera.nombre, primera.cedula], ['Cama 3', 'PACIENTE 3 PRUEBA', '990000003']);
  assert.deepEqual(v.grupos[0].candidatos.map((c) => c.cama), ['Cama 3', 'Cama 5']);
});

test('HU-08.2 · las que vienen de un censo anterior al ÚLTIMO CENSO dicen "Desde el [fecha]"', () => {
  const v = armar(resultado({ pendientes: [pendiente(1, 'UCI', { censo_fecha: '2026-11-10' }), pendiente(2, 'UCI')] }));
  const [vieja, deHoy] = v.grupos[0].candidatos;
  assert.equal(vieja.desde, 'Desde el 2026/11/10');
  assert.equal(deHoy.desde, null);
  // Se compara con el censo más reciente, no con "hoy": si hoy no hay censo, la del último censo no dice nada.
  const sinCensoDeHoy = armar(resultado({ dias_censo: ['2026-11-11'], pendientes: [pendiente(1, 'UCI', { censo_fecha: '2026-11-11' })] }));
  assert.equal(sinCensoDeHoy.grupos[0].candidatos[0].desde, null);
});

test('HU-08.3 · enmienda 5 · Entrevistados y Salieron: las hechas ese día, cada una con su censo, quién y a qué hora', () => {
  const r = resultado({
    dias: [HOY, '2026-11-11'],
    entrevistados: [hecha(7, 'UCI'), hecha(9, 'UCI', { censo_fecha: '2026-11-11', en: '2026-11-12T13:05:00Z' })],
    salieron: [hecha(8, 'UCI', { por: 'BETO PRUEBA', en: '2026-11-12T16:00:00Z' })],
  });
  const entrevistados = armar(r, { pestana: 'entrevistados' });
  // Enmiendas 26 y 27: el día se escribe a mano, el campo abre vacío y la lista de días salió.
  assert.deepEqual(entrevistados.dia, { fecha: HOY, fechaTexto: '2026/11/12' });
  assert.equal(entrevistados.diaElegido, null, 'al abrir sin elegir un día, no se dice ninguno junto a «Día»');
  assert.equal('dias' in entrevistados, false, 'ya no hay lista de días');
  assert.deepEqual(entrevistados.grupos[0].candidatos.map((c) => c.quien), [
    'Censo del 2026/11/12 · ANA PRUEBA · 09:30',
    'Censo del 2026/11/11 · ANA PRUEBA · 08:05',
  ]);
  const salieron = armar(r, { pestana: 'salieron' });
  assert.equal(salieron.grupos[0].candidatos[0].quien, 'Censo del 2026/11/12 · BETO PRUEBA · 11:00');
  assert.equal(armar(r, { pestana: 'salieron', diaPedido: '2026-11-11' }).pestanas[1].href, '/entrevistas?pestana=entrevistados&dia=2026-11-11');
});

test('HU-08.3 · enmienda 27 · el día elegido sale junto a «Día» aunque ese día no se haya hecho nada', () => {
  const v = armar(resultado({ dia: '2026-11-01', dias: [HOY] }), { pestana: 'entrevistados', diaPedido: '2026-11-01' });
  assert.deepEqual(v.dia, { fecha: '2026-11-01', fechaTexto: '2026/11/01' });
  assert.equal(v.diaElegido, '2026/11/01');
  assert.equal(v.mensaje, 'Todavía no hay entrevistas hechas este día.');
  // Sin elegir ninguno (o con algo que no es un día), no sale ninguno.
  for (const sinElegir of [null, undefined, '', 'no-es-fecha']) {
    assert.equal(armar(resultado(), { pestana: 'salieron', diaPedido: sinElegir }).diaElegido, null, String(sinElegir));
  }
  assert.equal(armar(resultado(), { pestana: 'pendientes', diaPedido: '2026-11-01' }).diaElegido, null, 'Pendientes no tiene día');
});

test('HU-08.3 · enmienda 27 · el ejemplo del campo es la fecha de hoy, y los 7 textos del aviso llevan ese ejemplo', () => {
  const v = armar(resultado(), { pestana: 'entrevistados' });
  assert.equal(v.ejemplo, '2026/11/12', 'hoy, escrito AAAA/MM/DD');
  assert.deepEqual(v.avisos, {
    separador: 'La fecha debe tener «/» o «-» después del año y del mes: 2026/11/12.',
    soloNumeros: 'Escribe solo números y «/»: 2026/11/12.',
    anio: 'El año va primero y tiene 4 números: 2026/11/12.',
    mes: 'El mes va de 1 a 12.',
    dia: 'Ese día no existe en ese mes.',
    demasiadas: 'La fecha lleva solo dos «/»: 2026/11/12.',
    incompleta: 'Falta completar la fecha: 2026/11/12.',
  });
  // Otro día, otro ejemplo: el de hoy según la base, no uno fijo.
  const manana = armarEntrevistas(resultado({ hoy: '2027-01-03', dia: '2027-01-03' }), { pestana: 'salieron', hoy: HOY });
  assert.equal(manana.ejemplo, '2027/01/03');
  assert.equal(manana.avisos.separador, 'La fecha debe tener «/» o «-» después del año y del mes: 2027/01/03.');
  // Ya no hay aviso del servidor (enmienda 26): lo dice el script mientras se escribe.
  assert.equal('avisoFecha' in v, false);
});

test('HU-08.4 · si falta el censo de hoy (en Colombia) se avisa con el texto exacto; si está, no', () => {
  assert.equal(armar(resultado({ dias_censo: ['2026-11-11'] })).avisoCensoDeHoy, 'Todavía no se ha subido el censo de hoy.');
  assert.equal(armar(resultado()).avisoCensoDeHoy, null);
  assert.equal(armar({ hoy: HOY, dias_censo: [] }).avisoCensoDeHoy, 'Todavía no se ha subido el censo de hoy.');
});

test('base · un solo reloj: "hoy" es el de la base aunque el servidor diga otro día', () => {
  // A las 23:59 en el servidor, la base ya pasó al otro día (o al revés): manda la base.
  const v = armarEntrevistas(resultado({ hoy: '2026-11-13', dias_censo: [HOY] }), { hoy: HOY });
  assert.equal(v.avisoCensoDeHoy, 'Todavía no se ha subido el censo de hoy.');
  assert.equal(armarEntrevistas({ dias_censo: [HOY] }, { hoy: HOY }).avisoCensoDeHoy, null);
});

test('HU-08.5 · cada pendiente lleva a su formulario', () => {
  const v = armar(resultado({ pendientes: [pendiente(41, 'UCI')] }));
  assert.equal(v.grupos[0].candidatos[0].href, '/entrevistas/41');
});

test('HU-08.6 · RN-13 · "En curso · [nombre]" cuando la base dice que otra persona la está haciendo', () => {
  const enCurso = (fila) => armar(resultado({ pendientes: [fila] })).grupos[0].candidatos[0].enCurso;
  assert.equal(enCurso(pendiente(1, 'UCI', { en_curso_por: 'BETO PRUEBA' })), 'En curso · BETO PRUEBA');
  assert.equal(enCurso(pendiente(1, 'UCI')), null);
  assert.equal(enCurso(pendiente(1, 'UCI', { en_curso_por: '' })), null);
});

test('HU-09.4 · al volver de guardar, "Entrevista guardada."', () => {
  assert.equal(armar(resultado(), { guardada: true }).exito, 'Entrevista guardada.');
  assert.equal(armar(resultado()).exito, null);
});

test('base · lo vacío tiene su aviso: sin pendientes, sin hechas y sin salidas ese día', () => {
  assert.equal(armar(resultado()).mensaje, 'No hay entrevistas pendientes.');
  assert.equal(armar(resultado(), { pestana: 'entrevistados' }).mensaje, 'Todavía no hay entrevistas hechas este día.');
  assert.equal(armar(resultado(), { pestana: 'salieron' }).mensaje, 'Ningún paciente salió este día.');
  assert.equal(armar(null).mensaje, 'No hay entrevistas pendientes.');
  assert.equal(armar(null, { pestana: 'salieron' }).dia.fecha, HOY, 'el día es hoy');
});

test('HU-08.3 · enmienda 19 · "Entrevistados" y "Salieron" son una sola lista, de la más reciente a la más antigua', () => {
  for (const pestana of ['entrevistados', 'salieron']) {
    const vista = armar(resultado({
      [pestana]: [
        hecha(1, 'UCI', { en: '2026-11-12T13:00:00Z' }),
        hecha(2, 'Observacion', { en: '2026-11-12T15:30:00Z' }),
        hecha(3, 'UCI', { en: '2026-11-12T14:10:00Z' }),
        // A la misma hora que la 2: primero la de id mayor.
        hecha(4, 'UCI', { en: '2026-11-12T15:30:00Z' }),
      ],
    }), { pestana });
    assert.equal(vista.grupos.length, 1, `${pestana}: sin grupos por servicio`);
    assert.equal(vista.grupos[0].titulo, null, `${pestana}: sin título`);
    assert.deepEqual(vista.grupos[0].candidatos.map((c) => c.id), [4, 2, 3, 1], pestana);
    assert.equal(vista.grupos[0].candidatos[1].servicio, 'Observacion', 'cada fila lleva su servicio');
  }
  assert.equal(armar(resultado({ pendientes: [pendiente(1, 'UCI')] })).grupos[0].titulo, 'UCI · 1', 'Pendientes sigue por servicio (RN-09)');
});

test('HU-11.1 · enmienda 9 · cada Entrevistado tiene "Corregir" mientras la base diga que se puede; después, el aviso', () => {
  const vista = armar(resultado({
    entrevistados: [hecha(7, 'UCI', { puede_corregir: true }), hecha(8, 'UCI', { puede_corregir: false }), hecha(9, 'UCI')],
  }), { pestana: 'entrevistados' });
  const conId = (id) => vista.grupos[0].candidatos.find((c) => c.id === id);
  const [siete, ocho, nueve] = [conId(7), conId(8), conId(9)];
  assert.deepEqual([siete.corregir, siete.bloqueado], ['/entrevistas/7/corregir', null]);
  assert.deepEqual([ocho.corregir, ocho.bloqueado], [null, 'Ya no se puede corregir.']);
  assert.deepEqual([nueve.corregir, nueve.bloqueado], [null, 'Ya no se puede corregir.'], 'si la base no lo dice, no se puede');
  const salieron = armar(resultado({ salieron: [hecha(10, 'UCI', { puede_deshacer: true, puede_corregir: true })] }), { pestana: 'salieron' });
  assert.equal(salieron.grupos[0].candidatos[0].corregir, undefined);
});
