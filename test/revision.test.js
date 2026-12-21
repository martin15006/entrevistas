'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { armarRevision, cuando } = require('../lib/revision');

const CENSO = { id: 7, fecha: '2026-11-10' };

const fila = (orden, piso, extra = {}) => ({
  id: orden * 10, piso, cama: `Cama ${orden}`, dias: orden % 2, orden,
  cedula: `99000000${orden}`, nombre: `PACIENTE ${orden} PRUEBA`,
  por_revisar: true, decision: null, decidido_por: null, decidido_en: null,
  entrevista_hecha: false, otra: null, ...extra,
});

const resultado = (candidatos, extra = {}) => ({
  dias: ['2026-11-10', '2026-11-09'], censo: CENSO, candidatos, pendientes: [], ...extra,
});

test('HU-05.2 · RN-09 · agrupa por servicio en el orden del censo, con conteo, y por fila adentro', () => {
  // Las filas llegan desordenadas: el orden lo pone la fila del censo, no la llegada.
  const r = armarRevision(resultado([
    fila(9, 'UCI'), fila(3, 'Observacion'), fila(14, 'Observacion'), fila(5, 'Hospitalizacion B'), fila(2, 'Observacion'),
  ]));
  assert.deepEqual(r.porRevisar.map((g) => g.titulo), ['Observacion · 3', 'Hospitalizacion B · 1', 'UCI · 1']);
  assert.deepEqual(r.porRevisar[0].candidatos.map((c) => c.cama), ['Cama 2', 'Cama 3', 'Cama 14']);
  assert.deepEqual(r.porRevisar.map((g) => g.conteo), [3, 1, 1]);
});

test('RN-09 · un servicio no cambia de lugar cuando se decide al primero de su grupo (visto en la ventana)', () => {
  const decidido = { por_revisar: false, decision: 'entrevistar', decidido_por: 'ANA PRUEBA', decidido_en: '2026-11-10T15:00:00Z' };
  const r = armarRevision(resultado([
    fila(2, 'Observacion', decidido), fila(3, 'UCI'), fila(4, 'Hospitalizacion A'), fila(8, 'Observacion'),
    fila(5, 'UCI', decidido), fila(6, 'Hospitalizacion A', decidido),
  ]));
  assert.deepEqual(r.porRevisar.map((g) => g.titulo), ['Observacion · 1', 'UCI · 1', 'Hospitalizacion A · 1']);
  assert.deepEqual(r.revisados.grupos.map((g) => g.titulo), ['Observacion · 1', 'UCI · 1', 'Hospitalizacion A · 1']);
});

test('HU-05.2 · cada candidato muestra cama, nombre, cédula y "Día 0" o "Día 1"', () => {
  const r = armarRevision(resultado([fila(2, 'UCI'), fila(3, 'UCI')]));
  const [dia0, dia1] = r.porRevisar[0].candidatos;
  assert.deepEqual([dia0.cama, dia0.nombre, dia0.cedula, dia0.dia], ['Cama 2', 'PACIENTE 2 PRUEBA', '990000002', 'Día 0']);
  assert.equal(dia1.dia, 'Día 1');
});

test('HU-05.3 · los decididos van a "Ya revisados" con 🟢 o 🔴, quién decidió y a qué hora', () => {
  const r = armarRevision(resultado([
    fila(2, 'UCI'),
    fila(3, 'UCI', { por_revisar: false, decision: 'entrevistar', decidido_por: 'ANA PRUEBA', decidido_en: '2026-11-10T15:42:00Z' }),
    fila(4, 'Observacion', { por_revisar: false, decision: 'no_entrevistar', decidido_por: 'BETO PRUEBA', decidido_en: '2026-11-10T13:05:00Z' }),
  ]));
  assert.equal(r.revisados.total, 2);
  assert.deepEqual(r.porRevisar.map((g) => g.titulo), ['UCI · 1']);
  const [verde] = r.revisados.grupos[0].candidatos;
  const [rojo] = r.revisados.grupos[1].candidatos;
  // Hora de Colombia.
  assert.deepEqual([verde.icono, verde.etiqueta, verde.quien], ['🟢', 'Entrevistar', 'ANA PRUEBA · 10:42']);
  assert.deepEqual([rojo.icono, rojo.etiqueta, rojo.quien], ['🔴', 'No entrevistar', 'BETO PRUEBA · 08:05']);
  assert.equal(verde.puedeCambiar, true);
  assert.deepEqual([verde.cambiarA, verde.cambiarEtiqueta, verde.desde], ['no_entrevistar', 'No entrevistar', 'entrevistar']);
  assert.deepEqual([rojo.cambiarA, rojo.cambiarEtiqueta, rojo.desde], ['entrevistar', 'Entrevistar', 'no_entrevistar']);
});

test('HU-05.3 · si se decidió otro día distinto al del censo, la hora lleva la fecha', () => {
  assert.equal(cuando('2026-11-10T15:42:00Z', '2026-11-10'), '10:42');
  assert.equal(cuando('2026-11-11T13:00:00Z', '2026-11-10'), '2026/11/11 08:00');
  assert.equal(cuando('2026-11-11T04:30:00Z', '2026-11-10'), '23:30', 'a las 23:30 de Colombia todavía es el día 10');
  assert.equal(cuando(null, '2026-11-10'), '');
});

test('HU-05.4 · un censo sin candidatos dice el texto exacto', () => {
  const r = armarRevision(resultado([]));
  assert.equal(r.sinCandidatos, 'Este censo no tiene pacientes con día 0 o 1 para revisar.');
  assert.deepEqual(r.porRevisar, []);
  assert.equal(r.todosRevisados, null);
});

test('HU-05.5 · aviso de cada censo anterior con pendientes, con su enlace (1 y N)', () => {
  const r = armarRevision(resultado([fila(2, 'UCI')], {
    pendientes: [{ fecha: '2026-11-09', pendientes: 3 }, { fecha: '2026-11-08', pendientes: 1 }, { fecha: '2026-11-07', pendientes: 0 }],
  }));
  assert.deepEqual(r.avisos, [
    { texto: 'El censo del 2026/11/09 tiene 3 pacientes sin revisar.', href: '/revision?dia=2026-11-09' },
    { texto: 'El censo del 2026/11/08 tiene 1 paciente sin revisar.', href: '/revision?dia=2026-11-08' },
  ]);
});

test('HU-05.1 · enmienda 28 · el filtro del día es el mismo de los demás: campo vacío, ejemplo de hoy y la lista de días ya no está', () => {
  const r = armarRevision(resultado([]), { hoy: '2026-11-12' });
  assert.equal('dias' in r, false, 'ya no hay lista de días');
  assert.equal(r.hayCensos, true);
  assert.equal(r.diaElegido, null, 'al abrir sin elegir un día, no se dice ninguno junto a «Día del censo»');
  assert.equal(r.ejemplo, '2026/11/12', 'hoy, escrito AAAA/MM/DD');
  assert.deepEqual(r.textosFecha, {
    separador: 'La fecha debe tener «/» o «-» después del año y del mes: 2026/11/12.',
    soloNumeros: 'Escribe solo números y «/»: 2026/11/12.',
    anio: 'El año va primero y tiene 4 números: 2026/11/12.',
    mes: 'El mes va de 1 a 12.',
    dia: 'Ese día no existe en ese mes.',
    demasiadas: 'La fecha lleva solo dos «/»: 2026/11/12.',
    incompleta: 'Falta completar la fecha: 2026/11/12.',
  });
  // Con el censo de un día elegido, ese día sale junto a «Día del censo»; algo que no es un día, no.
  assert.equal(armarRevision(resultado([]), { diaPedido: '2026-11-10', hoy: '2026-11-12' }).diaElegido, '2026/11/10');
  for (const sinElegir of ['', 'no-es-fecha', '2026-02-30', undefined]) {
    assert.equal(armarRevision(resultado([]), { diaPedido: sinElegir, hoy: '2026-11-12' }).diaElegido, null, String(sinElegir));
  }
  // El filtro solo se ofrece si hay censos.
  assert.equal(armarRevision({ dias: [], censo: null, candidatos: [], pendientes: [] }).hayCensos, false);
  assert.equal(armarRevision({ dias: ['2026-11-10'], censo: null, candidatos: [], pendientes: [] }).hayCensos, true);
  // Otro día, otro ejemplo; sin saber cuál es hoy, sin ejemplo (los textos no llevan «: .»).
  assert.equal(armarRevision(resultado([]), { hoy: '2027-01-03' }).ejemplo, '2027/01/03');
  const sinHoy = armarRevision(resultado([]));
  assert.equal(sinHoy.ejemplo, '');
  assert.equal(sinHoy.textosFecha.separador, 'La fecha debe tener «/» o «-» después del año y del mes.');
});

test('base · todos revisados, sin censos y un día sin censo tienen su aviso', () => {
  const todos = armarRevision(resultado([fila(2, 'UCI', { por_revisar: false, decision: 'entrevistar', decidido_por: 'ANA PRUEBA', decidido_en: '2026-11-10T15:00:00Z' })]));
  assert.equal(todos.todosRevisados, 'Ya se revisaron todos los pacientes de este censo.');

  const nada = armarRevision({ dias: [], censo: null, candidatos: [], pendientes: [] });
  assert.equal(nada.censo, null);
  assert.equal(nada.mensaje, 'Todavía no hay censos. Sube el primero desde «Censo».');

  const otroDia = armarRevision({ dias: ['2026-11-10'], censo: null, candidatos: [], pendientes: [] }, { diaPedido: '2026-01-01' });
  assert.equal(otroDia.mensaje, 'No hay censo del 2026/01/01. Elige otro día o súbelo desde «Censo».');
  assert.equal(otroDia.diaElegido, '2026/01/01', 'el día que se pidió sale junto a «Día del censo», aunque no tenga censo');
  assert.equal(otroDia.hayCensos, true, 'y el filtro sigue ahí para elegir otro');
});

test('RN-03 · aclaración 2026-11-11 · decidido en otro censo: se muestra esa decisión y se cambia allá', () => {
  const r = armarRevision(resultado([
    fila(2, 'UCI', { por_revisar: false, otra: { decision: 'no_entrevistar', por: 'ANA PRUEBA', en: '2026-11-11T14:00:00Z', fecha: '2026-11-11' } }),
    fila(3, 'UCI', {
      por_revisar: false, decision: 'no_entrevistar', decidido_por: 'BETO PRUEBA', decidido_en: '2026-11-10T14:00:00Z',
      otra: { decision: 'entrevistar', por: 'CECI PRUEBA', en: '2026-11-11T15:00:00Z', fecha: '2026-11-11' },
    }),
  ]));
  const [despues, cambiado] = r.revisados.grupos[0].candidatos;
  assert.deepEqual([despues.icono, despues.quien], ['🔴', 'ANA PRUEBA · 2026/11/11 09:00']);
  assert.deepEqual(despues.otroCenso, { texto: 'Se decidió en el censo del 2026/11/11.', href: '/revision?dia=2026-11-11' });
  assert.equal(despues.puedeCambiar, false, 'se cambia en el censo donde se decidió');
  assert.deepEqual([cambiado.icono, cambiado.quien], ['🔴', 'BETO PRUEBA · 09:00']);
  assert.equal(cambiado.otroCenso.texto, 'Se decidió en el censo del 2026/11/11.');
  assert.equal(cambiado.puedeCambiar, false);
});

test('HU-06.4 · con la entrevista hecha, "Cambiar decisión" muestra el texto exacto', () => {
  const r = armarRevision(resultado([
    fila(2, 'UCI', { por_revisar: false, decision: 'entrevistar', decidido_por: 'ANA PRUEBA', decidido_en: '2026-11-10T15:00:00Z', entrevista_hecha: true }),
  ]));
  assert.equal(r.revisados.grupos[0].candidatos[0].entrevistaHecha, true);
  assert.equal(r.textos.entrevistaHecha, 'Este paciente ya tiene la entrevista hecha.');
});

test('base · lo que no es una decisión conocida no se muestra como verde ni rojo', () => {
  const r = armarRevision(resultado([fila(2, 'UCI', { por_revisar: false, decision: 'quizas', otra: { decision: 'otra-cosa', fecha: 'x' } })]));
  const [c] = r.revisados.grupos[0].candidatos;
  assert.deepEqual([c.icono, c.etiqueta, c.puedeCambiar, c.otroCenso], ['', '', false, null]);
});

test('HU-07.1 · en "Por revisar", el rojo anterior se recuerda con el texto exacto y la fecha de ese censo', () => {
  const r = armarRevision(resultado([
    fila(2, 'UCI', { rojo_anterior: { fecha: '2026-11-08', por: 'ANA PRUEBA' } }),
    fila(3, 'UCI'),
  ]));
  const [conRojo, sinRojo] = r.porRevisar[0].candidatos;
  assert.equal(conRojo.avisoRojo, 'El 2026/11/08 se marcó como NO entrevistar (por ANA PRUEBA).');
  assert.equal(sinRojo.avisoRojo, null);
});

test('HU-07.1 · el recordatorio es solo para "Por revisar", y sin nombre no se rompe', () => {
  const r = armarRevision(resultado([
    fila(2, 'UCI', { por_revisar: false, decision: 'entrevistar', decidido_por: 'BETO PRUEBA', decidido_en: '2026-11-10T15:00:00Z', rojo_anterior: { fecha: '2026-11-08', por: 'ANA PRUEBA' } }),
    fila(3, 'UCI', { rojo_anterior: { fecha: '2026-11-08', por: null } }),
    fila(4, 'UCI', { rojo_anterior: { fecha: 'no-es-fecha', por: 'ANA PRUEBA' } }),
  ]));
  assert.equal(r.revisados.grupos[0].candidatos[0].avisoRojo, null, 'ya decidido aquí: no hace falta recordarlo');
  const [sinNombre, fechaMala] = r.porRevisar[0].candidatos;
  assert.equal(sinNombre.avisoRojo, 'El 2026/11/08 se marcó como NO entrevistar (por otra persona).');
  assert.equal(fechaMala.avisoRojo, null);
});

test('HU-06.6 · HU-06.7 · "En curso · [nombre]" y el pedido: el mío se puede retirar; el de otra persona, no', () => {
  const { verPedido, verCandidato } = require('../lib/revision');
  const mio = verPedido({ id: 9, mio: true, para: 'BETO PRUEBA', por: 'ANA PRUEBA', vence_en: '2026-11-12T15:03:00Z' });
  assert.deepEqual(mio, {
    id: 9, mio: true, retirar: '/pedidos/9/retirar', estadoHref: '/pedidos/9',
    texto: 'Le avisamos a BETO PRUEBA. Si no responde a las 10:03, pasa a «No entrevistar».',
  });
  const deOtro = verPedido({ id: 9, mio: false, para: 'BETO PRUEBA', por: 'ANA PRUEBA', vence_en: '2026-11-12T15:03:00Z' });
  assert.deepEqual(deOtro, {
    id: 9, mio: false, retirar: null, estadoHref: null,
    texto: 'ANA PRUEBA pidió pasarlo a «No entrevistar». Si no responden a las 10:03, pasa solo.',
  });
  assert.equal(verPedido(null), null);
  assert.equal(verPedido({ id: -1 }), null);
  const c = verCandidato({ id: 1, piso: 'UCI', dias: 0, decision: 'entrevistar', en_curso: 'BETO PRUEBA' }, '2026-11-12');
  assert.equal(c.enCurso, 'En curso · BETO PRUEBA');
  assert.equal(verCandidato({ id: 1, piso: 'UCI', dias: 0, decision: 'entrevistar' }, '2026-11-12').enCurso, null);
});
