'use strict';

// HU-09 · HU-11 · Arma la pantalla del formulario de una entrevista con lo que devuelve
// ver_entrevista() (database/13). No habla con la base: así se prueba sola (test/formulario.test.js).
// Cuatro casos:
//   'formulario' · la entrevista pendiente, para llenarla (HU-09.1 a 09.8); o, con corregir, una
//                  Entrevistado dentro del plazo, para corregirla (HU-11.1, modo 'corregir');
//   'en_curso'   · otra persona la abrió hace menos de 15 minutos: se pregunta antes (HU-09.9);
//   'cerrada'    · ya no está pendiente (se guardó o salió), o ya pasó el plazo para corregirla.

const { esFechaIso, fechaCorta, fechaYHora, hoyBogota } = require('./fechas');
const { TIPOS_DE_DECLARACION, CAMPOS_DE_LA_ENTREVISTA, MAXIMOS } = require('./reglas');
const { MENSAJES } = require('./mensajes');
const { horaDe } = require('./revision');
const { confirmar } = require('./entrevistas');

const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor));

/** Lo que está escrito en cada campo: lo que se acaba de enviar (si volvió con errores) o lo guardado. */
function valoresDe(entrevista, enviados) {
  const valores = {};
  for (const nombre of CAMPOS_DE_LA_ENTREVISTA) {
    valores[nombre] = enviados ? texto(enviados[nombre]) : texto(entrevista[nombre]);
  }
  valores.placa_no_sabe = enviados ? enviados.placa_no_sabe === 'si' : entrevista.placa_no_sabe === true;
  if (valores.placa_no_sabe) valores.placa = ''; // CB-14
  return valores;
}

/** HU-11.1 · "Entrevistados" del día en que se hizo (en Colombia): adónde lleva "Volver" al corregir. */
function volverAEntrevistados(entrevistadoEn) {
  const instante = new Date(entrevistadoEn ?? '');
  const dia = entrevistadoEn && !Number.isNaN(instante.getTime()) ? hoyBogota(instante) : null;
  return `/entrevistas?pestana=entrevistados${dia ? `&dia=${dia}` : ''}`;
}

/** HU-11.2 · "Hecha por [nombre] el [fecha hora]" y, si se corrigió, "· Corregida por [nombre] el [fecha hora]". */
function hechaYCorregida(entrevista) {
  const hecha = fechaYHora(entrevista.entrevistado_en);
  if (!hecha) return null;
  const partes = [MENSAJES.hechaPor(entrevista.entrevistado_por, hecha)];
  const corregida = fechaYHora(entrevista.corregido_en);
  if (corregida) partes.push(MENSAJES.corregidaPor(entrevista.corregido_por, corregida));
  return partes.join(' · ');
}

/**
 * @param entrevista lo que devuelve ver_entrevista() (no null)
 * @param igual      la persona eligió "Abrir igual" (HU-09.9)
 * @param enviados   lo que se envió, si el formulario vuelve con errores (sin JavaScript)
 * @param errores    { campo: clave de MENSAJES } (de validarEntrevista)
 * @param aviso      un mensaje arriba del formulario (por ejemplo CB-17, sin JavaScript)
 * @param corregir   HU-11 · el formulario para corregir una Entrevistado
 * @param version    HU-11 · CB-17 · la versión con la que se abrió (si vuelve con errores, la misma)
 */
function armarFormulario(entrevista, { igual = false, enviados = null, errores = {}, aviso = null, corregir = false, version = null } = {}) {
  const id = entrevista.id;
  const ruta = `/entrevistas/${encodeURIComponent(id)}`;
  const vista = {
    id,
    modo: corregir ? 'corregir' : 'llenar',
    titulo: corregir ? MENSAJES.corregirTitulo : 'Entrevista',
    accion: corregir ? `${ruta}/corregir` : ruta,
    // HU-09.1 · Los datos fijos del paciente, sin poder cambiarlos.
    paciente: {
      cama: texto(entrevista.cama),
      servicio: texto(entrevista.piso),
      nombre: texto(entrevista.nombre),
      cedula: texto(entrevista.cedula),
    },
    censo: esFechaIso(entrevista.censo_fecha) ? fechaCorta(entrevista.censo_fecha) : null, // RN-05: de qué censo es
    caso: 'formulario',
    mensaje: null,
    abrirIgual: `${ruta}?igual=1`,
    // HU-14 · Una que ya no está pendiente se puede ver y copiar.
    verHref: entrevista.estado !== 'pendiente' ? `${ruta}/ver` : null,
    // HU-11.1 · Una Entrevistado que se abre como para llenarla: el enlace para corregirla, si todavía se puede.
    corregirHref: !corregir && entrevista.estado === 'entrevistado' && entrevista.puede_corregir === true ? `${ruta}/corregir` : null,
    // "Volver": a Pendientes al llenar; al corregir, a "Entrevistados" del día en que se hizo.
    volver: corregir ? volverAEntrevistados(entrevista.entrevistado_en) : '/entrevistas',
  };

  if (corregir) {
    if (entrevista.estado !== 'entrevistado') return { ...vista, caso: 'cerrada', mensaje: MENSAJES.noPendiente };
    // Enmienda 9 · Pasados 3 días desde que se hizo, ya no se corrige (lo dice la base).
    if (entrevista.puede_corregir !== true) return { ...vista, caso: 'cerrada', mensaje: MENSAJES.noSePuedeCorregir };
  } else {
    if (entrevista.estado !== 'pendiente') {
      return { ...vista, caso: 'cerrada', mensaje: MENSAJES.noPendiente };
    }
    // HU-09.9 · RN-13 · La base solo dice quién la está haciendo si es otra persona y no pasaron 15 minutos.
    if (entrevista.en_curso_por && !igual) {
      return { ...vista, caso: 'en_curso', mensaje: MENSAJES.haciendoEntrevista(entrevista.en_curso_por) };
    }
  }

  const valores = valoresDe(entrevista, enviados);
  const conErrores = {};
  for (const [campo, clave] of Object.entries(errores ?? {})) {
    if (typeof MENSAJES[clave] === 'string') conErrores[campo] = MENSAJES[clave];
  }

  const comun = {
    ...vista,
    aviso,
    valores,
    errores: conErrores,
    // HU-09.2 · Los botones de la declaración, con el elegido marcado.
    tipos: TIPOS_DE_DECLARACION.map((t) => ({ ...t, id: `tipo-${t.valor.toLowerCase().replace(/[^a-z]/g, '')}`, elegido: t.valor === valores.tipo_declaracion })),
    // HU-09.6 · La fecha del accidente no puede ser posterior a hoy (el día lo dice la base).
    hoy: esFechaIso(entrevista.hoy) ? entrevista.hoy : '',
    maximos: MAXIMOS,
    // CB-12 · El contador del relato.
    contador: `${Array.from(valores.relato).length}/${MAXIMOS.relato}`,
    mensajes: {
      cambios: MENSAJES.cambiosSinGuardar,
      conexion: MENSAJES.noSeGuardo,
      pedidoConfirmar: MENSAJES.pedidoConfirmar,
      pedidoCancelar: MENSAJES.pedidoCancelar,
    },
  };

  if (corregir) {
    const conVersion = Number.isSafeInteger(version) ? version : entrevista.version;
    return {
      ...comun,
      igual: false,
      boton: MENSAJES.guardarCambios,
      hecha: hechaYCorregida(entrevista), // HU-11.2
      version: Number.isSafeInteger(conVersion) ? conVersion : null, // CB-17: gana la primera
      salio: null, // una hecha no "sale"
      pedido: null, // ni tiene pedido de rojo
    };
  }

  return {
    ...comun,
    igual, // HU-09.9 · la pantalla abre con "Abrir igual": la base le quita el "En curso" a la otra persona
    boton: 'Guardar entrevista',
    hecha: null,
    version: null,
    // HU-10.1 · "Salió" también desde el formulario, con la pregunta antes.
    salio: confirmar(`${ruta}/salio`, MENSAJES.salioPregunta(vista.paciente.nombre), MENSAJES.salioSi),
    // HU-06.7 · Un pedido de rojo para quien la está haciendo (sin JavaScript se responde aquí).
    pedido: verPedidoParaMi(entrevista.pedido, vista.paciente.nombre, id),
  };
}

/** HU-06.7 · El pedido de rojo, si es para quien tiene el formulario abierto. null si no hay. */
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
