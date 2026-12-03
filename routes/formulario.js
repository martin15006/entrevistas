'use strict';

const express = require('express');
const { hoyBogota, esInstante, esFechaIso } = require('../lib/fechas');
const { validarEntrevista } = require('../lib/reglas');
const { armarFormulario } = require('../lib/formulario');
const { horaDe } = require('../lib/revision');
const { MENSAJES } = require('../lib/mensajes');
const { quiereJson, responderError } = require('../middleware/seguridad');

const ID = /^[1-9]\d{0,14}$/;
const VOLVER_GUARDADA = '/entrevistas?guardada=1';
const VERSION = /^\d{1,9}$/;

function crearRutasDeFormulario({ reloj = Date.now } = {}) {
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

  rutas.get('/entrevistas/:id', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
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
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    if (entrevista.estado !== 'entrevistado') return res.redirect(303, `/entrevistas/${id}`);
    return mostrar(req, res, entrevista, { corregir: true });
  });

  rutas.post('/entrevistas/:id/corregir', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();

    const revision = validarEntrevista(req.body, hoyBogota(new Date(reloj())));
    const versionEnviada = req.body?.version;
    if (revision.malo || typeof versionEnviada !== 'string' || !VERSION.test(versionEnviada)) {
      return responderError(req, res, 400, MENSAJES.solicitudMala);
    }
    const version = Number(versionEnviada);

    let respuesta;
    if (!revision.primero) {
      try {
        respuesta = await req.datos.corregirEntrevista(id, revision.datos, version);
      } catch (error) {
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
      return mostrar(req, res, entrevista, { corregir: true, version, enviados: req.body, errores: revision.errores }, 422);
    }

    const resultado = respuesta?.resultado;
    if (resultado === 'ok') {
      const ir = `/entrevistas?pestana=entrevistados${esFechaIso(respuesta.dia) ? `&dia=${respuesta.dia}` : ''}&corregida=${id}`;
      return quiereJson(req) ? res.json({ ok: true, ir }) : res.redirect(303, ir);
    }

    let error;
    if (resultado === 'ya_corregida') error = MENSAJES.guardadaPorOtro(respuesta.por);
    else if (resultado === 'vencido') error = MENSAJES.noSePuedeCorregir;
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
