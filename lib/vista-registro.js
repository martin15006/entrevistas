'use strict';

// El registro de movimientos (HU-17) en palabras: la pantalla y el Excel usan las mismas filas.

const { MENSAJES } = require('./mensajes');
const { cifrasDe } = require('./borrar-lo-viejo');
const {
  esFechaIso, esMesIso, fechaCorta, horaBogota, fechaYHora, mesEnLetras, limitesDelMes, sumarDias, diaEscrito,
} = require('./fechas');

const ROLES = { administrador: 'Administrador', usuario: 'Usuario', desarrollador: 'Desarrollador' };

const QUE = {
  registro: {
    entrar: 'Entró',
    contrasena_equivocada: 'Contraseña equivocada',
    bloqueo: 'Bloqueo por intentos',
    salir: 'Cerró sesión',
    sesion_vencida: 'Sesión vencida por inactividad',
    subir_censo: 'Subió el censo',
    guardar_entrevista: 'Guardó una entrevista',
    crear_cuenta: 'Creó una cuenta',
    editar_cuenta: 'Editó una cuenta',
    desactivar_cuenta: 'Desactivó una cuenta',
    reactivar_cuenta: 'Reactivó una cuenta',
    borrar_cuenta: 'Borró una cuenta',
    restablecer_contrasena: 'Restableció una contraseña',
    cambiar_mi_contrasena: 'Cambió su contraseña',
    sin_permiso: 'Intento sin permiso',
    descargar_registro: 'Descargó el registro',
    descargar_excel: 'Descargó el Excel del día',
    cambio_en_base: 'Cambio en la base de datos',
    ver_entrevista: 'Abrió una entrevista',
    ver_frenado: 'Frenado por abrir muchas entrevistas',
    borro_datos_viejos: 'Borró datos de más de 365 días',
  },
  historial: {
    verde: 'Verde (entrevistar)',
    rojo: 'Rojo (no entrevistar)',
    salio: 'Marcó «Salió»',
    deshacer_salio: 'Deshizo «Salió»',
    pedir_rojo: 'Pidió el rojo',
    confirmar_rojo: 'Confirmó el rojo',
    cancelar_rojo: 'Canceló el pedido de rojo',
    retirar_rojo: 'Retiró el pedido de rojo',
    rojo_vencido: 'Venció el pedido de rojo',
    pedido_sin_efecto: 'Pedido de rojo sin efecto',
    corregir: 'Corrigió una entrevista',
    sin_censo: 'Entrevista sin censo',
  },
};

const SIN_CUENTA = { cambio_en_base: 'Desde la base de datos', borro_datos_viejos: 'Sistema' };
const DONDE = { usuarios: 'en Usuarios', mi_cuenta: 'en Mi cuenta' };
const PESTANAS_DEL_EXCEL = { entrevistados: 'Entrevistados', salieron: 'Salieron' };
const PANTALLAS = { ver: 'Ver', corregir: 'Corregir' };
const DECISIONES = { entrevistar: 'verde', no_entrevistar: 'rojo' };

const texto = (valor) => (typeof valor === 'string' ? valor : '');
const sino = (valor) => (valor === true ? 'sí' : valor === false ? 'no' : '');
const fecha = (valor) => (esFechaIso(valor) ? fechaCorta(valor) : '');

/** El detalle de cada movimiento en una línea. Lo que no se conoce no se muestra. */
function detalleDe(f) {
  const d = f.detalle && typeof f.detalle === 'object' ? f.detalle : {};
  switch (f.accion) {
    case 'subir_censo':
      return `Censo del ${fecha(d.fecha)} · ${Number(d.candidatos_nuevos) || 0} candidatos nuevos`;
    case 'descargar_registro':
      return `Del ${fecha(d.desde)} al ${fecha(d.hasta)}`;
    case 'descargar_excel':
      return `${PESTANAS_DEL_EXCEL[d.pestana] ?? ''} del ${fecha(d.dia)}`;
    case 'ver_entrevista':
      return PANTALLAS[d.pantalla] ? `Pantalla: ${PANTALLAS[d.pantalla]}` : '';
    case 'ver_frenado':
      return Number.isInteger(d.limite) && Number.isInteger(d.minutos) ? `Más de ${d.limite} entrevistas en ${d.minutos} minutos` : '';
    case 'borro_datos_viejos':
      return cifrasDe(d);
    case 'crear_cuenta':
      return ROLES[d.rol] ? `Rol: ${ROLES[d.rol]}` : '';
    case 'editar_cuenta': {
      const cambios = [];
      if (d.antes?.nombre !== d.despues?.nombre) cambios.push(`Nombre: ${texto(d.antes?.nombre)} → ${texto(d.despues?.nombre)}`);
      if (d.antes?.rol !== d.despues?.rol) cambios.push(`Rol: ${ROLES[d.antes?.rol] ?? ''} → ${ROLES[d.despues?.rol] ?? ''}`);
      return cambios.join(' · ');
    }
    case 'cambio_en_base': {
      const partes = [`Operación: ${texto(d.operacion)}`];
      if (d.antes || d.despues) {
        partes.push(`Rol: ${ROLES[d.antes?.rol] ?? '—'} → ${ROLES[d.despues?.rol] ?? '—'}`);
        partes.push(`Activa: ${sino(d.antes?.activo) || '—'} → ${sino(d.despues?.activo) || '—'}`);
      }
      return partes.join(' · ');
    }
    case 'sin_permiso':
      return [d.accion ? `Acción: ${texto(d.accion)}` : '', d.rol ? `Rol pedido: ${ROLES[d.rol] ?? texto(d.rol)}` : '']
        .filter(Boolean).join(' · ');
    case 'contrasena_equivocada':
    case 'bloqueo':
    case 'cambiar_mi_contrasena':
      return DONDE[d.donde] ?? '';
    case 'corregir':
      return Array.isArray(d.campos) ? `Campos: ${d.campos.filter((c) => typeof c === 'string').join(', ')}` : '';
    case 'verde':
    case 'rojo':
      return DECISIONES[d.antes] ? `Antes: ${DECISIONES[d.antes]}` : '';
    default:
      return '';
  }
}

/** Una fila de la base, lista para mostrar. */
function filaDe(f) {
  const origen = f?.origen === 'historial' ? 'historial' : 'registro';
  const cedula = texto(f.cedula);
  let sobre = '';
  if (cedula) sobre = [cedula, texto(f.paciente)].filter(Boolean).join(' · ');
  else if (texto(f.cuenta)) sobre = [texto(f.cuenta), texto(f.correo)].filter(Boolean).join(' · ');
  else sobre = texto(f.correo);

  let quien = texto(f.quien);
  if (!quien) quien = SIN_CUENTA[f.accion] ?? '—';

  return {
    en: texto(f.en),
    hora: f.en ? horaBogota(new Date(f.en)) : '',
    fechaYHora: fechaYHora(f.en),
    quien,
    rol: ROLES[f.rol] ?? '',
    que: QUE[origen][f.accion] ?? texto(f.accion),
    sobre,
    detalle: detalleDe(f),
    ip: texto(f.ip),
  };
}

const filasDe = (lista) => (Array.isArray(lista) ? lista.filter((f) => f && typeof f === 'object').map(filaDe) : []);

/**
 * Lo que se pide ver o descargar: un mes ("AAAA-MM") o un día ("AAAA-MM-DD"). Sin ninguno, o mal escrito, hoy.
 * Devuelve { tipo, valor, desde, hasta, titulo }.
 */
function periodoDe(entrada, hoy) {
  if (esMesIso(entrada?.mes)) {
    const [desde, hasta] = limitesDelMes(entrada.mes);
    return { tipo: 'mes', valor: entrada.mes, desde, hasta, titulo: mesEnLetras(entrada.mes) };
  }
  const dia = esFechaIso(entrada?.dia) ? entrada.dia : hoy;
  return { tipo: 'dia', valor: dia, desde: dia, hasta: dia, titulo: `Día ${diaEscrito(dia)}` };
}

/** «Último mes» (30 días hasta hoy) y «Último año» (365 días). */
const ULTIMOS = { mes: 30, anio: 365 };
const ultimos = (opcion, hoy) => ({ desde: sumarDias(hoy, 1 - ULTIMOS[opcion]), hasta: hoy });

/** La pantalla: el título, el campo del día, la lista de meses, las filas y el modal de descarga. */
function armarRegistro(resultado, periodo, { elegido = false } = {}) {
  const hoy = esFechaIso(resultado?.hoy) ? resultado.hoy : null;
  const meses = (Array.isArray(resultado?.meses) ? resultado.meses : []).filter(esMesIso);
  if (hoy) meses.push(hoy.slice(0, 7));
  if (periodo.tipo === 'mes') meses.push(periodo.valor);
  const filas = filasDe(resultado?.filas);
  return {
    titulo: periodo.titulo,
    enMes: periodo.tipo === 'mes',
    dia: periodo.tipo === 'dia' ? periodo.valor : '',
    // El día que se eligió, para decirlo junto a «Día»; sin elegir ninguno (o viendo un mes), nada.
    diaElegido: elegido && periodo.tipo === 'dia' ? diaEscrito(periodo.valor) : null,
    // El ejemplo del campo es la fecha de hoy, y los textos rojos de abajo la llevan.
    ejemplo: diaEscrito(hoy),
    avisos: MENSAJES.fechaAvisos(diaEscrito(hoy)),
    hoy: hoy ?? '',
    meses: [...new Set(meses)].sort((a, b) => (a < b ? 1 : -1))
      .map((valor) => ({ valor, texto: mesEnLetras(valor), elegido: periodo.tipo === 'mes' && valor === periodo.valor })),
    filas: periodo.tipo === 'mes' ? filas.map((f) => ({ ...f, hora: f.fechaYHora })) : filas,
    actualizar: `/registro?${periodo.tipo}=${periodo.valor}`,
    viendo: { campo: periodo.tipo, valor: periodo.valor, texto: MENSAJES.descargarViendo(periodo.titulo) },
    vacio: periodo.tipo === 'mes' ? MENSAJES.registroVacioMes : MENSAJES.registroVacio,
    textos: { mes: MENSAJES.descargarMes, anio: MENSAJES.descargarAnio },
  };
}

module.exports = { armarRegistro, periodoDe, ultimos, ULTIMOS, filasDe, filaDe, detalleDe, QUE };
