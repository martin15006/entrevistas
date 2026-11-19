'use strict';

// HU-09 · Llenar la entrevista.
// GET  /entrevistas/:id           el formulario (o el aviso de HU-09.9 si otra persona lo tiene abierto)
// GET  /entrevistas/:id?igual=1   "Abrir igual" (HU-09.9)
// POST /entrevistas/:id           "Guardar entrevista" (HU-09.4 a 09.7, CB-17)
// POST /entrevistas/:id/abrir     RN-13 · lo marca "En curso" (lo llama public/js/entrevista.js al abrir;
//                                 con igual=1 después de "Abrir igual"). Devuelve la hora de la apertura.
// POST /entrevistas/:id/soltar    RN-13 · lo suelta al salir del formulario (con esa hora: desde)
// GET  /token                     CB-02 · el token anti-falsificación nuevo, después de volver a entrar
// GET  /entrevistas/:id/estado    HU-06.7 · lo que pregunta el formulario cada 10 segundos (el pedido de rojo)
// GET|POST /entrevistas/:id/salio      HU-10.1 · la pregunta (sin JavaScript) y marcar Salió
// GET|POST /entrevistas/:id/deshacer   HU-10.2 · la pregunta (sin JavaScript) y deshacer (hasta 3 días)
// GET|POST /entrevistas/:id/corregir   HU-11 · corregir una Entrevistado (hasta 3 días, enmienda 9)
// Guardar es un formulario de verdad: sin JavaScript funciona recargando la página; con JavaScript
// guarda con fetch y, si algo falla, todo lo escrito sigue en la pantalla (CB-01, CB-02).
// La base decide quién gana si dos personas guardan a la vez (CB-17).

const express = require('express');
const { hoyBogota, esInstante, esFechaIso } = require('../lib/fechas');
const { validarEntrevista } = require('../lib/reglas');
const { armarFormulario } = require('../lib/formulario');
const { horaDe } = require('../lib/revision');
const { MENSAJES } = require('../lib/mensajes');
const { quiereJson, responderError } = require('../middleware/seguridad');

const ID = /^[1-9]\d{0,14}$/; // un número entero positivo (los id de la base)
const VOLVER_GUARDADA = '/entrevistas?guardada=1'; // HU-09.4: "Entrevista guardada." y a Pendientes
const VERSION = /^\d{1,9}$/; // HU-11 · CB-17: la versión de la entrevista con la que se abrió el formulario

function crearRutasDeFormulario({ reloj = Date.now } = {}) {
  const rutas = express.Router();

  /** El id de la ruta como número, o null si no es un id (y entonces esa ruta no es esta). */
  const idDe = (req) => (ID.test(req.params.id) ? Number(req.params.id) : null);

  async function mostrar(req, res, entrevista, opciones = {}, estado = 200) {
    const vista = armarFormulario(entrevista, opciones);
    res.status(estado).render('entrevista', { titulo: vista.titulo, pagina: 'entrevista', cuenta: req.cuenta, vista });
  }

  // CB-02 · Después de entrar otra vez (en otra pestaña), el token cambió: la pantalla pide el nuevo.
  rutas.get('/token', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ token: res.locals.csrf });
  });

  rutas.get('/entrevistas/:id', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste); // CB-20
    return mostrar(req, res, entrevista, { igual: req.query.igual === '1' });
  });

  // RN-13 · HU-09.9 · La base decide en el mismo momento si otra persona la tiene (PYA tanda 9):
  // sin "Abrir igual" no se le quita. Devuelve la hora de esta apertura (para soltarla después).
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

  // RN-13 · Se suelta solo la apertura de esta pantalla (desde): recargar u otra pestaña no la sueltan.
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
        // Justo a medianoche, el reloj de la base ya puede ir en el día siguiente (o el del servidor):
        // si la base dice que la fecha es posterior a hoy, se avisa en el campo (PYA tanda 9).
        if (error?.code !== '22023') throw error;
        revision.errores = { fecha_accidente: 'fechaAccidenteFutura' };
        revision.primero = 'fecha_accidente';
      }
    }

    // HU-09.5 · HU-09.6 · Falta algo o algo está fuera de las reglas: no se guarda nada.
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

    // CB-17 y los otros cambios de un momento antes: no se pisa nada, y la persona ve por qué.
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

  // HU-06.7 · Lo que pregunta el formulario cada 10 segundos: si sigue Pendiente, si hay un pedido de
  // rojo para quien la está haciendo y, si ya no existe porque pasó a rojo, adónde ir.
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

  // --- HU-10 · Salió y Deshacer. Sin JavaScript, el GET muestra la pregunta (RNF-11, dentro de la
  // página) y el POST hace el cambio; con JavaScript la pregunta sale en la misma pantalla. ---

  /** La página que pregunta antes de marcar Salió o deshacerlo (cuando no hay JavaScript). */
  function preguntar(res, req, { texto, accion, si, volver }) {
    res.render('confirmar', { titulo: 'Confirmar', pagina: 'entrevistas', cuenta: req.cuenta, confirmar: { texto, accion, si, no: MENSAJES.cancelar, volver } });
  }

  rutas.get('/entrevistas/:id/salio', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    if (entrevista.estado !== 'pendiente') return responderError(req, res, 409, MENSAJES.noPendiente);
    // Martín, 2026-11-17 · Mientras otra persona la está haciendo, solo ella marca "Salió" (la base lo revisa otra vez).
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
    else if (resultado === 'en_curso') error = MENSAJES.soloQuienLaHace(respuesta.por); // Martín, 2026-11-17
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

  // --- HU-11 · Corregir una entrevista guardada (enmienda 9). Sin "En curso": si dos personas corrigen
  // a la vez, las separa la versión con la que se abrió el formulario (CB-17). ---

  rutas.get('/entrevistas/:id/corregir', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    // Una que todavía no está hecha no se corrige: se llena (o se ve que salió).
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
        // Justo a medianoche la base ya puede ir en el día siguiente: el error va en el campo (PYA tanda 9).
        if (error?.code !== '22023') throw error;
        revision.errores = { fecha_accidente: 'fechaAccidenteFutura' };
        revision.primero = 'fecha_accidente';
      }
    }

    // HU-11.1 · Las mismas validaciones de HU-09: falta algo o algo está fuera de las reglas.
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
      // HU-11.1 · "Cambios guardados." en "Entrevistados" del día en que se hizo (con el id: el aviso lo confirma).
      const ir = `/entrevistas?pestana=entrevistados${esFechaIso(respuesta.dia) ? `&dia=${respuesta.dia}` : ''}&corregida=${id}`;
      return quiereJson(req) ? res.json({ ok: true, ir }) : res.redirect(303, ir);
    }

    let error;
    if (resultado === 'ya_corregida') error = MENSAJES.guardadaPorOtro(respuesta.por); // CB-17
    else if (resultado === 'vencido') error = MENSAJES.noSePuedeCorregir; // enmienda 9
    else if (resultado === 'no_existe') return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    else if (resultado === 'no_entrevistado') return responderError(req, res, 400, MENSAJES.solicitudMala);
    else throw new Error('corregir_entrevista respondió algo inesperado');

    if (quiereJson(req)) return res.status(409).json({ error, codigo: resultado });
    // Sin JavaScript: lo escrito sigue ahí, con el aviso (y la versión vieja: hay que recargar para ver lo otro).
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 409, error);
    return mostrar(req, res, entrevista, { corregir: true, version, enviados: req.body, aviso: error }, 409);
  });

  return rutas;
}

module.exports = { crearRutasDeFormulario };
