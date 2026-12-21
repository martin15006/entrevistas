'use strict';

const { esFechaIso, fechaCorta, diaEscrito } = require('./fechas');
const { agrupar, cuando } = require('./revision');
const { MENSAJES } = require('./mensajes');

const PESTANAS = Object.freeze(['pendientes', 'entrevistados', 'salieron']);

const esPestana = (valor) => PESTANAS.includes(valor);
const fechas = (valor) => (Array.isArray(valor) ? valor : []).filter(esFechaIso);

const confirmar = (href, pregunta, si) => ({ href, accion: href, pregunta, si, no: MENSAJES.cancelar });

const fila = (f, posicion) => ({
  id: f.id,
  servicio: String(f.piso ?? ''),
  cama: String(f.cama ?? ''),
  nombre: String(f.nombre ?? ''),
  cedula: String(f.cedula ?? ''),
  orden: posicion + 1,
});

function armarEntrevistas(resultado, { pestana = 'pendientes', hoy = null, diaPedido = null, guardada = false, exito = null } = {}) {
  const activa = esPestana(pestana) ? pestana : 'pendientes';
  const hoyDeLaBase = esFechaIso(resultado?.hoy) ? resultado.hoy : (esFechaIso(hoy) ? hoy : null);
  const diasCenso = fechas(resultado?.dias_censo);
  const ultimoCenso = diasCenso[0] ?? null;
  const lista = (clave) => (Array.isArray(resultado?.[clave]) ? resultado[clave] : []);

  const pendientes = lista('pendientes').map((f, i) => ({
    ...fila(f, i),
    href: `/entrevistas/${encodeURIComponent(f.id)}`,
    desde: esFechaIso(f.censo_fecha) && ultimoCenso && f.censo_fecha < ultimoCenso
      ? MENSAJES.desdeEl(fechaCorta(f.censo_fecha)) : null,
    // La base lo manda solo si es otra persona y no pasaron 15 minutos.
    enCurso: typeof f.en_curso_por === 'string' && f.en_curso_por ? MENSAJES.enCurso(f.en_curso_por) : null,
    salio: confirmar(`/entrevistas/${encodeURIComponent(f.id)}/salio`, MENSAJES.salioPregunta(String(f.nombre ?? '')), MENSAJES.salioSi),
  }));

  const conDia = diaPedido && esFechaIso(diaPedido) ? `&dia=${diaPedido}` : '';
  const pestanas = PESTANAS.map((clave) => ({
    clave,
    texto: clave === 'pendientes' ? `Pendientes (${pendientes.length})` : clave === 'entrevistados' ? 'Entrevistados' : 'Salieron',
    href: clave === 'pendientes' ? '/entrevistas' : `/entrevistas?pestana=${clave}${conDia}`,
    activa: clave === activa,
  }));

  const vista = {
    pestana: activa,
    pestanas,
    exito: guardada ? MENSAJES.entrevistaGuardada : (typeof exito === 'string' && exito ? exito : null),
    conexion: MENSAJES.sinConexion,
    avisoCensoDeHoy: hoyDeLaBase && !diasCenso.includes(hoyDeLaBase) ? MENSAJES.faltaCensoDeHoy : null,
    dia: null,
    // El día que se eligió con «Ver», para decirlo junto a «Día»; sin elegir ninguno, nada.
    diaElegido: null,
    // El ejemplo del campo es la fecha de hoy, y los textos rojos de abajo la llevan.
    ejemplo: diaEscrito(hoyDeLaBase),
    avisos: MENSAJES.fechaAvisos(diaEscrito(hoyDeLaBase)),
    grupos: [],
    mensaje: null,
  };

  if (activa === 'pendientes') {
    vista.grupos = agrupar(pendientes);
    vista.mensaje = pendientes.length === 0 ? MENSAJES.sinPendientes : null;
    return vista;
  }

  const dia = esFechaIso(resultado?.dia) ? resultado.dia : (esFechaIso(diaPedido) ? diaPedido : hoyDeLaBase);
  vista.dia = dia ? { fecha: dia, fechaTexto: fechaCorta(dia) } : null;
  vista.diaElegido = dia && esFechaIso(diaPedido) ? diaEscrito(dia) : null;

  // La más reciente arriba; con la misma hora, la de id mayor (la última que se creó).
  const hora = (f) => Date.parse(f.en) || 0;
  const porHora = [...lista(activa)].sort((a, b) => hora(b) - hora(a) || Number(b.id) - Number(a.id));
  const filas = porHora.map((f, i) => ({
    ...fila(f, i),
    quien: [
      esFechaIso(f.censo_fecha) ? MENSAJES.censoDel(fechaCorta(f.censo_fecha)) : (f.sin_censo === true ? MENSAJES.sinCenso : null),
      f.por,
      cuando(f.en, dia),
    ].filter(Boolean).join(' · '),
    // El enlace lleva la pestaña y el día, para que "Volver" regrese ahí.
    ver: `/entrevistas/${encodeURIComponent(f.id)}/ver?desde=${activa}${dia ? `&dia=${dia}` : ''}`,
    ...(activa === 'salieron' ? {
      deshacer: f.puede_deshacer === true
        ? confirmar(`/entrevistas/${encodeURIComponent(f.id)}/deshacer`, MENSAJES.deshacerPregunta(String(f.nombre ?? '')), MENSAJES.deshacerSi)
        : null,
      bloqueado: f.puede_deshacer === true ? null : MENSAJES.noSePuedeDeshacer,
    } : {}),
    ...(activa === 'entrevistados' ? {
      corregir: f.puede_corregir === true ? `/entrevistas/${encodeURIComponent(f.id)}/corregir` : null,
      bloqueado: f.puede_corregir === true ? null : MENSAJES.noSePuedeCorregir,
    } : {}),
  }));
  // Una sola lista, sin grupos por servicio: el servicio va en cada fila.
  vista.grupos = filas.length > 0 ? [{ servicio: null, conteo: filas.length, titulo: null, candidatos: filas }] : [];
  if (filas.length === 0) vista.mensaje = activa === 'entrevistados' ? MENSAJES.sinEntrevistados : MENSAJES.sinSalieron;
  return vista;
}

module.exports = { armarEntrevistas, esPestana, PESTANAS, confirmar };
