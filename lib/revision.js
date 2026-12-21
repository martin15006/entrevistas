'use strict';

const { esFechaIso, fechaCorta, horaBogota, hoyBogota, diaEscrito } = require('./fechas');
const { MENSAJES } = require('./mensajes');

const DECISIONES = Object.freeze({
  entrevistar: Object.freeze({ icono: '🟢', etiqueta: 'Entrevistar', contraria: 'no_entrevistar' }),
  no_entrevistar: Object.freeze({ icono: '🔴', etiqueta: 'No entrevistar', contraria: 'entrevistar' }),
});

const esDecision = (valor) => Object.hasOwn(DECISIONES, valor);

function horaDe(instante) {
  const fecha = new Date(instante ?? '');
  return Number.isNaN(fecha.getTime()) ? '' : horaBogota(fecha);
}

function verPedido(pedido) {
  if (!pedido || !Number.isSafeInteger(pedido.id) || pedido.id <= 0) return null;
  const hora = horaDe(pedido.vence_en);
  const mio = pedido.mio === true;
  return {
    id: pedido.id,
    mio,
    texto: mio ? MENSAJES.pedidoEsperando(pedido.para, hora) : MENSAJES.pedidoDeOtro(pedido.por, hora),
    retirar: mio ? `/pedidos/${pedido.id}/retirar` : null,
    estadoHref: mio ? `/pedidos/${pedido.id}` : null,
  };
}

function cuando(instante, fechaDelCenso) {
  if (!instante) return '';
  const fecha = new Date(instante);
  if (Number.isNaN(fecha.getTime())) return '';
  const hora = horaBogota(fecha);
  const dia = hoyBogota(fecha);
  return dia === fechaDelCenso ? hora : `${fechaCorta(dia)} ${hora}`;
}

function verCandidato(fila, fechaDelCenso) {
  const propia = esDecision(fila.decision) ? fila.decision : null;
  const otra = fila.otra && esDecision(fila.otra.decision) ? fila.otra : null;
  const vigente = propia ?? otra?.decision ?? null;
  const quien = propia
    ? [fila.decidido_por, cuando(fila.decidido_en, fechaDelCenso)]
    : [otra?.por, cuando(otra?.en, fechaDelCenso)];
  const contraria = propia ? DECISIONES[propia].contraria : null;

  return {
    id: fila.id,
    servicio: String(fila.piso ?? ''),
    cama: String(fila.cama ?? ''),
    nombre: String(fila.nombre ?? ''),
    cedula: String(fila.cedula ?? ''),
    // Los censos subidos antes de guardarla no la tienen.
    entidad: typeof fila.entidad === 'string' ? fila.entidad : '',
    orden: Number(fila.orden) || 0,
    dia: `Día ${fila.dias}`,
    porRevisar: fila.por_revisar === true,
    avisoRojo: fila.por_revisar === true && fila.rojo_anterior && esFechaIso(fila.rojo_anterior.fecha)
      ? MENSAJES.rojoAnterior(fechaCorta(fila.rojo_anterior.fecha), fila.rojo_anterior.por)
      : null,
    decision: vigente,
    icono: vigente ? DECISIONES[vigente].icono : '',
    etiqueta: vigente ? DECISIONES[vigente].etiqueta : '',
    quien: quien.filter(Boolean).join(' · '),
    otroCenso: otra && esFechaIso(otra.fecha)
      ? { texto: MENSAJES.decididoEnOtroCenso(fechaCorta(otra.fecha)), href: `/revision?dia=${otra.fecha}` }
      : null,
    // Solo se cambia donde se decidió, y si nada más nuevo manda.
    puedeCambiar: Boolean(propia) && !otra,
    entrevistaHecha: fila.entrevista_hecha === true,
    // Salió hace más de 3 días: tampoco se cambia aquí.
    salioBloqueado: fila.salio_bloqueado === true,
    enCurso: typeof fila.en_curso === 'string' && fila.en_curso ? MENSAJES.enCurso(fila.en_curso) : null,
    pedido: verPedido(fila.pedido),
    desde: propia ?? '',
    // La hora exacta de la decisión: si al cambiarla ya no es esa, alguien la cambió en el medio.
    desdeEn: propia && fila.decidido_en ? String(fila.decidido_en) : '',
    cambiarA: contraria,
    cambiarEtiqueta: contraria ? DECISIONES[contraria].etiqueta : '',
  };
}

function ordenDeServicios(candidatos) {
  const primeraFila = new Map();
  for (const { servicio, orden } of candidatos) {
    if (!primeraFila.has(servicio) || orden < primeraFila.get(servicio)) primeraFila.set(servicio, orden);
  }
  return primeraFila;
}

function agrupar(candidatos, primeraFila = ordenDeServicios(candidatos)) {
  const grupos = new Map();
  for (const candidato of [...candidatos].sort((a, b) => a.orden - b.orden)) {
    if (!grupos.has(candidato.servicio)) grupos.set(candidato.servicio, []);
    grupos.get(candidato.servicio).push(candidato);
  }
  return [...grupos]
    .sort(([a], [b]) => primeraFila.get(a) - primeraFila.get(b))
    .map(([servicio, lista]) => ({
      servicio,
      conteo: lista.length,
      titulo: `${servicio} · ${lista.length}`,
      candidatos: lista,
    }));
}

function armarRevision(resultado, { diaPedido = null, hoy = null } = {}) {
  const censo = resultado?.censo && esFechaIso(resultado.censo.fecha) ? resultado.censo : null;
  const fecha = censo?.fecha ?? null;

  const dias = (Array.isArray(resultado?.dias) ? resultado.dias : []).filter(esFechaIso);
  if (fecha && !dias.includes(fecha)) dias.push(fecha);

  // El filtro del día es el mismo de Entrevistados y el Registro: abre vacío, con la fecha de hoy de ejemplo.
  const ejemplo = diaEscrito(hoy);
  const filtro = {
    hayCensos: dias.length > 0,
    // El día que se eligió con «Ver», para decirlo junto a «Día del censo»; sin elegir ninguno, nada.
    diaElegido: esFechaIso(diaPedido) ? diaEscrito(diaPedido) : null,
    ejemplo,
    textosFecha: MENSAJES.fechaAvisos(ejemplo),
  };

  const textos = { entrevistaHecha: MENSAJES.entrevistaHecha, retirarPedido: MENSAJES.retirarPedido, salioBloqueado: MENSAJES.salioBloqueado };
  const vacia = { porRevisar: [], revisados: { total: 0, grupos: [] }, avisos: [], sinCandidatos: null, todosRevisados: null, textos };
  if (!censo) {
    const mensaje = dias.length === 0 || !esFechaIso(diaPedido)
      ? MENSAJES.sinCensos
      : MENSAJES.censoNoExiste(fechaCorta(diaPedido));
    return { censo: null, ...filtro, mensaje, ...vacia };
  }

  const candidatos = (Array.isArray(resultado.candidatos) ? resultado.candidatos : [])
    .map((fila) => verCandidato(fila, fecha));
  const porRevisar = candidatos.filter((c) => c.porRevisar);
  const revisados = candidatos.filter((c) => !c.porRevisar);

  const avisos = (Array.isArray(resultado.pendientes) ? resultado.pendientes : [])
    .filter((p) => esFechaIso(p?.fecha) && Number.isInteger(p.pendientes) && p.pendientes > 0)
    .map((p) => ({ texto: MENSAJES.censoConPendientes(fechaCorta(p.fecha), p.pendientes), href: `/revision?dia=${p.fecha}` }));

  return {
    censo: { fecha, fechaTexto: fechaCorta(fecha), fechaEscrita: diaEscrito(fecha) },
    ...filtro,
    mensaje: null,
    avisos,
    porRevisar: agrupar(porRevisar, ordenDeServicios(candidatos)),
    revisados: { total: revisados.length, grupos: agrupar(revisados, ordenDeServicios(candidatos)) },
    sinCandidatos: candidatos.length === 0 ? MENSAJES.censoSinCandidatos : null,
    todosRevisados: candidatos.length > 0 && porRevisar.length === 0 ? MENSAJES.todosRevisados : null,
    textos,
  };
}

module.exports = { armarRevision, agrupar, verCandidato, verPedido, horaDe, cuando, DECISIONES };
