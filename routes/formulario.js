'use strict';

const express = require('express');
const { hoyBogota, esInstante, esFechaIso, fechaCorta } = require('../lib/fechas');
const {
  validarEntrevista, validarPaciente, CAMPOS_DEL_PACIENTE, CAMPOS_DE_LA_ENTREVISTA, TIPOS_DE_DECLARACION,
} = require('../lib/reglas');
const { armarFormulario } = require('../lib/formulario');
const { horaDe } = require('../lib/revision');
const { MENSAJES } = require('../lib/mensajes');
const { quiereJson, responderError } = require('../middleware/seguridad');

const ID = /^[1-9]\d{0,14}$/;
const VOLVER_GUARDADA = '/entrevistas?guardada=1';
const VERSION = /^\d{1,9}$/;
const NUEVA = '/entrevistas/nueva';
// La sin censo se guarda ya hecha: se vuelve a "Entrevistados" de hoy.
const VOLVER_NUEVA = '/entrevistas?pestana=entrevistados&guardada=1';

const mensajeDe = (errores) => Object.fromEntries(Object.entries(errores).map(([campo, clave]) => [campo, MENSAJES[clave]]));

/** Lo escrito, tal como llegó, para que viaje escondido en la página de confirmación (sin JavaScript). */
function camposEnviados(cuerpo) {
  const campos = [...CAMPOS_DEL_PACIENTE, ...CAMPOS_DE_LA_ENTREVISTA]
    .filter((nombre) => typeof cuerpo?.[nombre] === 'string')
    .map((nombre) => [nombre, cuerpo[nombre]]);
  if (cuerpo?.placa_no_sabe === 'si') campos.push(['placa_no_sabe', 'si']);
  return campos;
}

function resumenDe(paciente, datos) {
  const tipo = TIPOS_DE_DECLARACION.find((t) => t.valor === datos.tipo_declaracion)?.texto ?? datos.tipo_declaracion;
  return [
    ['Servicio', paciente.piso], ['Cama', paciente.cama], ['Nombre', paciente.nombre], ['Cédula', paciente.cedula],
    ['Edad', String(datos.edad)], ['Fecha del accidente', fechaCorta(datos.fecha_accidente)],
    ['Hora del accidente', datos.hora_accidente ?? '—'], ['Lugar del accidente', datos.lugar],
    ['Dirección de residencia', datos.direccion ?? '—'], ['Teléfono', datos.telefono ?? '—'],
    ['Declaración', tipo], ['Relato', datos.relato], ['Placa', datos.placa_no_sabe ? 'No sabe' : datos.placa],
  ];
}

function crearRutasDeFormulario({ reloj = Date.now, sesion, frenar } = {}) {
  const rutas = express.Router();

  const idDe = (req) => (ID.test(req.params.id) ? Number(req.params.id) : null);

  async function mostrar(req, res, entrevista, opciones = {}, estado = 200) {
    const vista = armarFormulario(entrevista, opciones);
    res.status(estado).render('entrevista', { titulo: vista.titulo, pagina: 'entrevista', cuenta: req.cuenta, vista });
  }

  rutas.get('/token', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ token: res.locals.csrf });
  });

  // Entrevistar a un paciente que no está en el censo: el paciente y la entrevista en un solo formulario.

  function mostrarNueva(req, res, opciones = {}, estado = 200) {
    const vista = armarFormulario({ hoy: hoyBogota(new Date(reloj())) }, { ...opciones, nueva: true });
    res.status(estado).render('entrevista', { titulo: vista.titulo, pagina: 'entrevista', cuenta: req.cuenta, vista });
  }

  rutas.get(NUEVA, (req, res) => mostrarNueva(req, res));

  rutas.post(NUEVA, async (req, res) => {
    const paciente = validarPaciente(req.body);
    const revision = validarEntrevista(req.body, hoyBogota(new Date(reloj())));
    if (paciente.malo || revision.malo) return responderError(req, res, 400, MENSAJES.solicitudMala);
    // "Revisar" en la página de confirmación (sin JavaScript): de vuelta al formulario, con todo lo escrito.
    if (req.body?.revisar === 'si') return mostrarNueva(req, res, { enviados: req.body });

    let errores = { ...paciente.errores, ...revision.errores };
    // Los datos del paciente van arriba en el formulario: si faltan, se baja primero a ellos.
    let primero = paciente.primero ?? revision.primero;
    const confirmado = req.body?.confirmado === 'si';

    let respuesta;
    if (!primero && confirmado) {
      try {
        respuesta = await req.datos.guardarEntrevistaSinCenso(paciente.datos, revision.datos);
      } catch (error) {
        // A medianoche la base puede ir ya en el día siguiente: el error va en el campo.
        if (error?.code !== '22023') throw error;
        errores = { fecha_accidente: 'fechaAccidenteFutura' };
        primero = 'fecha_accidente';
      }
    }

    if (primero) {
      if (quiereJson(req)) return res.status(422).json({ errores: mensajeDe(errores), primero });
      return mostrarNueva(req, res, { enviados: req.body, errores }, 422);
    }

    // Todo está bien: antes de guardar, la pregunta.
    if (!confirmado) {
      if (quiereJson(req)) return res.json({ confirmar: true });
      return res.render('confirmar', {
        titulo: 'Confirmar', pagina: 'entrevistas', cuenta: req.cuenta,
        confirmar: {
          texto: MENSAJES.confirmarNueva, accion: NUEVA, si: MENSAJES.confirmarGuardar, revisar: MENSAJES.confirmarRevisar,
          campos: camposEnviados(req.body), resumen: resumenDe(paciente.datos, revision.datos),
        },
      });
    }

    const resultado = respuesta?.resultado;
    if (resultado === 'ok') {
      return quiereJson(req) ? res.json({ ok: true, ir: VOLVER_NUEVA }) : res.redirect(303, VOLVER_NUEVA);
    }

    // No se crea otra entrevista del mismo paciente: se dice cuál ya tiene.
    let error;
    let enlace;
    if (resultado === 'pendiente' && ID.test(String(respuesta.id))) {
      error = MENSAJES.pacienteConPendiente;
      enlace = { href: `/entrevistas/${respuesta.id}`, texto: MENSAJES.abrirPendiente };
    } else if (resultado === 'ya_tiene' && ID.test(String(respuesta.id))) {
      error = MENSAJES.pacienteConEntrevistaDeHoy;
      enlace = { href: `/entrevistas/${respuesta.id}/ver`, texto: MENSAJES.verLaEntrevista };
    } else {
      throw new Error('guardar_entrevista_sin_censo respondió algo inesperado');
    }
    if (quiereJson(req)) return res.status(409).json({ error, enlace, codigo: resultado });
    return mostrarNueva(req, res, { enviados: req.body, aviso: error, enlace }, 409);
  });

  rutas.get('/entrevistas/:id', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    if (await frenar(req, id)) return responderError(req, res, 429, MENSAJES.muchasEntrevistas);
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    return mostrar(req, res, entrevista, { igual: req.query.igual === '1' });
  });

  rutas.post('/entrevistas/:id/abrir', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const respuesta = (await req.datos.abrirEntrevista(id, req.body?.igual === '1')) ?? {};
    if (respuesta.resultado === 'ok') return res.json({ ok: true, desde: respuesta.desde });
    if (respuesta.resultado === 'no_existe') return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    if (respuesta.resultado === 'en_curso') {
      return res.status(409).json({ error: MENSAJES.haciendoEntrevista(respuesta.por), codigo: 'en_curso' });
    }
    return res.status(409).json({ error: MENSAJES.noPendiente, codigo: 'no_pendiente' });
  });

  // Se suelta solo la apertura de esta pantalla (recargar u otra pestaña no la sueltan).
  rutas.post('/entrevistas/:id/soltar', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    if (!esInstante(req.body?.desde)) return responderError(req, res, 400, MENSAJES.solicitudMala);
    await req.datos.soltarEntrevista(id, req.body.desde);
    return res.status(204).end();
  });

  rutas.post('/entrevistas/:id', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();

    const revision = validarEntrevista(req.body, hoyBogota(new Date(reloj())));
    if (revision.malo) return responderError(req, res, 400, MENSAJES.solicitudMala);

    let respuesta;
    if (!revision.primero) {
      try {
        respuesta = await req.datos.guardarEntrevista(id, revision.datos);
      } catch (error) {
        // A medianoche la base puede ir ya en el día siguiente: el error va en el campo.
        if (error?.code !== '22023') throw error;
        revision.errores = { fecha_accidente: 'fechaAccidenteFutura' };
        revision.primero = 'fecha_accidente';
      }
    }

    if (revision.primero) {
      if (quiereJson(req)) {
        const errores = Object.fromEntries(Object.entries(revision.errores).map(([campo, clave]) => [campo, MENSAJES[clave]]));
        return res.status(422).json({ errores, primero: revision.primero });
      }
      const entrevista = await req.datos.verEntrevista(id);
      if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
      return mostrar(req, res, entrevista, { igual: true, enviados: req.body, errores: revision.errores }, 422);
    }

    const resultado = respuesta?.resultado;
    if (resultado === 'ok') {
      return quiereJson(req) ? res.json({ ok: true, ir: VOLVER_GUARDADA }) : res.redirect(303, VOLVER_GUARDADA);
    }

    // Otra persona la cambió un momento antes: no se pisa nada, y se dice por qué.
    let error;
    if (resultado === 'ya_entrevistado') error = MENSAJES.guardadaPorOtro(respuesta.por);
    else if (resultado === 'salio') error = MENSAJES.salioPorOtro(respuesta.por);
    else if (resultado === 'no_existe') error = MENSAJES.entrevistaBorrada;
    else throw new Error('guardar_entrevista respondió algo inesperado');

    if (quiereJson(req)) return res.status(409).json({ error, codigo: resultado });
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 409, error);
    return mostrar(req, res, { ...entrevista, estado: 'pendiente' }, { igual: true, enviados: req.body, aviso: error }, 409);
  });

  rutas.get('/entrevistas/:id/estado', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const { estado = null, pedido = null, rojo = null } = (await req.datos.estadoDeEntrevista(id)) ?? {};
    const respuesta = { estado, pedido: null, ir: null };
    if (pedido && pedido.para_mi === true && ID.test(String(pedido.id))) {
      respuesta.pedido = {
        id: pedido.id,
        texto: MENSAJES.pedidoParaTi(pedido.por, pedido.paciente, horaDe(pedido.vence_en)),
        responder: `/pedidos/${pedido.id}/responder`,
      };
    }
    if (estado === null && rojo && ID.test(String(rojo.id))) respuesta.ir = `/entrevistas?rojo=${rojo.id}`;
    res.set('Cache-Control', 'no-store');
    return res.json(respuesta);
  });

  function preguntar(res, req, { texto, accion, si, volver }) {
    res.render('confirmar', { titulo: 'Confirmar', pagina: 'entrevistas', cuenta: req.cuenta, confirmar: { texto, accion, si, no: MENSAJES.cancelar, volver } });
  }

  rutas.get('/entrevistas/:id/salio', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    if (entrevista.estado !== 'pendiente') return responderError(req, res, 409, MENSAJES.noPendiente);
    // Mientras otra persona la está haciendo, solo ella marca "Salió".
    if (entrevista.en_curso_por) return responderError(req, res, 409, MENSAJES.soloQuienLaHace(entrevista.en_curso_por));
    return preguntar(res, req, {
      texto: MENSAJES.salioPregunta(entrevista.nombre), accion: `/entrevistas/${id}/salio`, si: MENSAJES.salioSi, volver: '/entrevistas',
    });
  });

  rutas.post('/entrevistas/:id/salio', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const respuesta = await req.datos.marcarSalio(id);
    const resultado = respuesta?.resultado;
    if (resultado === 'ok') {
      const ir = `/entrevistas?salio=${id}`;
      return quiereJson(req) ? res.json({ ok: true, ir }) : res.redirect(303, ir);
    }
    let error;
    if (resultado === 'ya_entrevistado') error = MENSAJES.guardadaPorOtro(respuesta.por);
    else if (resultado === 'ya_salio') error = MENSAJES.yaSalio(respuesta.por);
    else if (resultado === 'no_existe') error = MENSAJES.entrevistaBorrada;
    else if (resultado === 'en_curso') error = MENSAJES.soloQuienLaHace(respuesta.por);
    else throw new Error('marcar_salio respondió algo inesperado');
    return responderError(req, res, 409, error);
  });

  rutas.get('/entrevistas/:id/deshacer', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    if (entrevista.estado !== 'salio') return responderError(req, res, 409, MENSAJES.yaNoSalio);
    if (entrevista.puede_deshacer !== true) return responderError(req, res, 409, MENSAJES.noSePuedeDeshacer);
    return preguntar(res, req, {
      texto: MENSAJES.deshacerPregunta(entrevista.nombre), accion: `/entrevistas/${id}/deshacer`, si: MENSAJES.deshacerSi,
      volver: '/entrevistas?pestana=salieron',
    });
  });

  rutas.post('/entrevistas/:id/deshacer', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const { resultado } = (await req.datos.deshacerSalio(id)) ?? {};
    if (resultado === 'ok') {
      const ir = `/entrevistas?deshecho=${id}`;
      return quiereJson(req) ? res.json({ ok: true, ir }) : res.redirect(303, ir);
    }
    if (resultado === 'vencido') return responderError(req, res, 409, MENSAJES.noSePuedeDeshacer);
    if (resultado === 'no_salio') return responderError(req, res, 409, MENSAJES.yaNoSalio);
    if (resultado === 'no_existe') return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    throw new Error('deshacer_salio respondió algo inesperado');
  });

  // Corregir una entrevista: si dos corrigen a la vez, gana la primera (por la versión).

  rutas.get('/entrevistas/:id/corregir', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    if (await frenar(req, id)) return responderError(req, res, 429, MENSAJES.muchasEntrevistas);
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    if (entrevista.estado !== 'entrevistado') return res.redirect(303, `/entrevistas/${id}`);
    await sesion.anotar(req, 'ver_entrevista', { por: req.cuenta.id, entrevista: id, detalle: { pantalla: 'corregir' } });
    return mostrar(req, res, entrevista, { corregir: true });
  });

  rutas.post('/entrevistas/:id/corregir', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();

    const revision = validarEntrevista(req.body, hoyBogota(new Date(reloj())));
    // Solo una sin censo manda los datos del paciente (su formulario los tiene como campos).
    const conPaciente = CAMPOS_DEL_PACIENTE.some((nombre) => req.body?.[nombre] !== undefined);
    const paciente = conPaciente ? validarPaciente(req.body) : null;
    const versionEnviada = req.body?.version;
    if (revision.malo || paciente?.malo || typeof versionEnviada !== 'string' || !VERSION.test(versionEnviada)) {
      return responderError(req, res, 400, MENSAJES.solicitudMala);
    }
    const version = Number(versionEnviada);

    let errores = { ...(paciente?.errores ?? {}), ...revision.errores };
    let primero = paciente?.primero ?? revision.primero;
    let respuesta;
    if (!primero) {
      try {
        respuesta = paciente
          ? await req.datos.corregirEntrevistaSinCenso(id, paciente.datos, revision.datos, version)
          : await req.datos.corregirEntrevista(id, revision.datos, version);
      } catch (error) {
        if (error?.code !== '22023') throw error;
        errores = { fecha_accidente: 'fechaAccidenteFutura' };
        primero = 'fecha_accidente';
      }
    }

    if (primero) {
      if (quiereJson(req)) return res.status(422).json({ errores: mensajeDe(errores), primero });
      const entrevista = await req.datos.verEntrevista(id);
      if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
      return mostrar(req, res, entrevista, { corregir: true, version, enviados: req.body, errores }, 422);
    }

    const resultado = respuesta?.resultado;
    if (resultado === 'ok') {
      const ir = `/entrevistas?pestana=entrevistados${esFechaIso(respuesta.dia) ? `&dia=${respuesta.dia}` : ''}&corregida=${id}`;
      return quiereJson(req) ? res.json({ ok: true, ir }) : res.redirect(303, ir);
    }

    let error;
    if (resultado === 'ya_corregida') error = MENSAJES.guardadaPorOtro(respuesta.por);
    else if (resultado === 'vencido') error = MENSAJES.noSePuedeCorregir;
    else if (resultado === 'cedula_en_uso') error = MENSAJES.cedulaEnUso;
    else if (resultado === 'no_existe') return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    else if (resultado === 'no_entrevistado') return responderError(req, res, 400, MENSAJES.solicitudMala);
    else throw new Error('corregir_entrevista respondió algo inesperado');

    if (quiereJson(req)) return res.status(409).json({ error, codigo: resultado });
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 409, error);
    return mostrar(req, res, entrevista, { corregir: true, version, enviados: req.body, aviso: error }, 409);
  });

  return rutas;
}

module.exports = { crearRutasDeFormulario };
