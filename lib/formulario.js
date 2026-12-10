'use strict';

const { esFechaIso, fechaCorta, fechaYHora, hoyBogota } = require('./fechas');
const { TIPOS_DE_DECLARACION, CAMPOS_DE_LA_ENTREVISTA, MAXIMOS, CAMPOS_DEL_PACIENTE, MAXIMOS_DEL_PACIENTE } = require('./reglas');
const { MENSAJES } = require('./mensajes');
const { horaDe } = require('./revision');
const { confirmar } = require('./entrevistas');

const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor));

function valoresDe(entrevista, enviados) {
  const valores = {};
  for (const nombre of CAMPOS_DE_LA_ENTREVISTA) {
    valores[nombre] = enviados ? texto(enviados[nombre]) : texto(entrevista[nombre]);
  }
  valores.placa_no_sabe = enviados ? enviados.placa_no_sabe === 'si' : entrevista.placa_no_sabe === true;
  if (valores.placa_no_sabe) valores.placa = '';
  return valores;
}

function valoresDelPaciente(entrevista, enviados) {
  const valores = {};
  for (const nombre of CAMPOS_DEL_PACIENTE) valores[nombre] = enviados ? texto(enviados[nombre]) : texto(entrevista[nombre]);
  return valores;
}

function volverAEntrevistados(entrevistadoEn) {
  const instante = new Date(entrevistadoEn ?? '');
  const dia = entrevistadoEn && !Number.isNaN(instante.getTime()) ? hoyBogota(instante) : null;
  return `/entrevistas?pestana=entrevistados${dia ? `&dia=${dia}` : ''}`;
}

function hechaYCorregida(entrevista) {
  const hecha = fechaYHora(entrevista.entrevistado_en);
  if (!hecha) return null;
  const partes = [MENSAJES.hechaPor(entrevista.entrevistado_por, hecha)];
  const corregida = fechaYHora(entrevista.corregido_en);
  if (corregida) partes.push(MENSAJES.corregidaPor(entrevista.corregido_por, corregida));
  return partes.join(' · ');
}

/**
 * nueva: la entrevista de un paciente que no está en el censo (todavía no existe: sus 4 datos se escriben aquí).
 * enlace: un botón debajo del aviso (por ejemplo, a la entrevista pendiente de esa cédula).
 */
function armarFormulario(entrevista, {
  igual = false, enviados = null, errores = {}, aviso = null, corregir = false, version = null, nueva = false, enlace = null,
} = {}) {
  const id = nueva ? null : entrevista.id;
  const ruta = nueva ? '/entrevistas/nueva' : `/entrevistas/${encodeURIComponent(id)}`;
  const sinCenso = nueva || entrevista.sin_censo === true;
  const vista = {
    id,
    modo: nueva ? 'nueva' : (corregir ? 'corregir' : 'llenar'),
    titulo: nueva ? MENSAJES.nuevaEntrevista : (corregir ? MENSAJES.corregirTitulo : 'Entrevista'),
    accion: corregir ? `${ruta}/corregir` : ruta,
    paciente: {
      cama: texto(entrevista.cama),
      servicio: texto(entrevista.piso),
      nombre: texto(entrevista.nombre),
      cedula: texto(entrevista.cedula),
    },
    censo: sinCenso ? MENSAJES.sinCenso : (esFechaIso(entrevista.censo_fecha) ? fechaCorta(entrevista.censo_fecha) : null),
    caso: 'formulario',
    mensaje: null,
    abrirIgual: nueva ? null : `${ruta}?igual=1`,
    verHref: !nueva && entrevista.estado !== 'pendiente' ? `${ruta}/ver` : null,
    corregirHref: !corregir && entrevista.estado === 'entrevistado' && entrevista.puede_corregir === true ? `${ruta}/corregir` : null,
    volver: corregir ? volverAEntrevistados(entrevista.entrevistado_en) : '/entrevistas',
  };

  // Una nueva todavía no existe: no hay estado que revisar.
  if (corregir) {
    if (entrevista.estado !== 'entrevistado') return { ...vista, caso: 'cerrada', mensaje: MENSAJES.noPendiente };
    // Pasados 3 días desde que se hizo, ya no se corrige.
    if (entrevista.puede_corregir !== true) return { ...vista, caso: 'cerrada', mensaje: MENSAJES.noSePuedeCorregir };
  } else if (!nueva) {
    if (entrevista.estado !== 'pendiente') {
      return { ...vista, caso: 'cerrada', mensaje: MENSAJES.noPendiente };
    }
    // La base solo dice quién la está haciendo si es otra persona y no pasaron 15 minutos.
    if (entrevista.en_curso_por && !igual) {
      return { ...vista, caso: 'en_curso', mensaje: MENSAJES.haciendoEntrevista(entrevista.en_curso_por) };
    }
  }

  const valores = valoresDe(entrevista, enviados);
  const conErrores = {};
  for (const [campo, clave] of Object.entries(errores ?? {})) {
    if (typeof MENSAJES[clave] === 'string') conErrores[campo] = MENSAJES[clave];
  }

  // Los 4 datos del paciente se escriben al hacerla sin censo, y se corrigen igual que la entrevista.
  const pacienteEditable = nueva || (corregir && sinCenso);
  const comun = {
    ...vista,
    aviso,
    enlace: enlace && typeof enlace.href === 'string' ? enlace : null,
    pacienteEditable,
    valoresPaciente: pacienteEditable ? valoresDelPaciente(entrevista, enviados) : null,
    maximosPaciente: MAXIMOS_DEL_PACIENTE,
    valores,
    errores: conErrores,
    tipos: TIPOS_DE_DECLARACION.map((t) => ({ ...t, id: `tipo-${t.valor.toLowerCase().replace(/[^a-z]/g, '')}`, elegido: t.valor === valores.tipo_declaracion })),
    hoy: esFechaIso(entrevista.hoy) ? entrevista.hoy : '',
    maximos: MAXIMOS,
    contador: `${Array.from(valores.relato).length}/${MAXIMOS.relato}`,
    mensajes: {
      cambios: MENSAJES.cambiosSinGuardar,
      conexion: MENSAJES.noSeGuardo,
      pedidoConfirmar: MENSAJES.pedidoConfirmar,
      pedidoCancelar: MENSAJES.pedidoCancelar,
      confirmarNueva: MENSAJES.confirmarNueva,
      confirmarGuardar: MENSAJES.confirmarGuardar,
      confirmarRevisar: MENSAJES.confirmarRevisar,
    },
  };

  if (nueva) {
    return { ...comun, igual: false, boton: 'Guardar entrevista', hecha: null, version: null, salio: null, pedido: null };
  }

  if (corregir) {
    const conVersion = Number.isSafeInteger(version) ? version : entrevista.version;
    return {
      ...comun,
      igual: false,
      boton: MENSAJES.guardarCambios,
      hecha: hechaYCorregida(entrevista),
      // Si dos corrigen a la vez, gana la primera.
      version: Number.isSafeInteger(conVersion) ? conVersion : null,
      salio: null,
      pedido: null,
    };
  }

  return {
    ...comun,
    // Con "Abrir igual", la base le quita el "En curso" a la otra persona.
    igual,
    boton: 'Guardar entrevista',
    hecha: null,
    version: null,
    salio: confirmar(`${ruta}/salio`, MENSAJES.salioPregunta(vista.paciente.nombre), MENSAJES.salioSi),
    pedido: verPedidoParaMi(entrevista.pedido, vista.paciente.nombre, id),
  };
}

function verPedidoParaMi(pedido, paciente, entrevista) {
  if (!pedido || pedido.para_mi !== true || !Number.isSafeInteger(pedido.id) || pedido.id <= 0) return null;
  return {
    id: pedido.id,
    texto: MENSAJES.pedidoParaTi(pedido.por, paciente, horaDe(pedido.vence_en)),
    responder: `/pedidos/${pedido.id}/responder`,
    volver: String(entrevista),
  };
}

module.exports = { armarFormulario, hechaYCorregida };
