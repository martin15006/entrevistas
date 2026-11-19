'use strict';

// HU-05 · Ver los candidatos por servicio. HU-06 · Decidir en verde o rojo.
// GET  /revision?dia=AAAA-MM-DD   la revisión de ese día (sin día: el censo más reciente)
// POST /revision/decidir          verde, rojo o "Cambiar decisión" (con pedir=1: pedirle el rojo a quien la hace, HU-06.6)
// Los botones son formularios de verdad: sin JavaScript funcionan recargando la página, y
// con JavaScript (public/js/revision.js) deciden sin recargar (HU-06.2 y 06.3).
// La base decide quién gana si dos personas tocan a la vez (CB-16), rechaza cambiar una
// entrevista hecha (CB-11) y no pasa a rojo una entrevista que otra persona está haciendo sin
// pedírselo (HU-06.6, enmienda 6), también si alguien envía el formulario a mano.

const express = require('express');
const { esFechaIso, esInstante } = require('../lib/fechas');
const { armarRevision, horaDe } = require('../lib/revision');
const { MENSAJES } = require('../lib/mensajes');
const { quiereJson, responderError } = require('../middleware/seguridad');

const DECISIONES = new Set(['entrevistar', 'no_entrevistar']);
const ID = /^[1-9]\d{0,14}$/; // un número entero positivo (los id de la base)

function crearRutasDeRevision() {
  const rutas = express.Router();

  /**
   * Arma y muestra la página. aviso: un mensaje arriba de la lista (cuando no hay JavaScript).
   * pregunta: HU-06.6 sin JavaScript, la pregunta de pedirle el rojo, con su formulario.
   */
  async function mostrar(req, res, { dia, aviso = null, pregunta = null, estado = 200 }) {
    const revision = armarRevision(await req.datos.revisionDelCenso(dia), { diaPedido: dia });
    res.status(estado).render('revision', {
      titulo: 'Revisión',
      pagina: 'revision',
      cuenta: req.cuenta,
      revision,
      aviso,
      pregunta,
      mensajes: {
        listo: MENSAJES.pasoARevisados,
        conexion: MENSAJES.sinConexion,
        pedirSi: MENSAJES.pedirRojoSi,
        cancelar: MENSAJES.cancelar,
      },
    });
  }

  // HU-05.1 · Sin día (o con uno que no es una fecha): el censo más reciente.
  rutas.get('/revision', async (req, res) => {
    const dia = typeof req.query.dia === 'string' && esFechaIso(req.query.dia) ? req.query.dia : null;
    await mostrar(req, res, { dia });
  });

  rutas.post('/revision/decidir', async (req, res) => {
    const { candidato, decision, desde = '', desde_en: desdeEn = '', dia = '', pedir = '' } = req.body ?? {};
    const valido = typeof candidato === 'string' && ID.test(candidato)
      && DECISIONES.has(decision)
      && (desde === '' || DECISIONES.has(desde))
      && (desdeEn === '' || esInstante(desdeEn))
      && (dia === '' || esFechaIso(dia))
      && (pedir === '' || pedir === '1');
    if (!valido) return responderError(req, res, 400, MENSAJES.solicitudMala);

    const respuesta = await req.datos.decidirCandidato(Number(candidato), decision, desde || null, desdeEn || null, pedir === '1');
    const resultado = respuesta?.resultado;
    const volver = dia ? `/revision?dia=${dia}` : '/revision';

    if (resultado === 'ok') {
      return quiereJson(req) ? res.json({ ok: true }) : res.redirect(303, volver);
    }
    if (resultado === 'no_existe') return responderError(req, res, 400, MENSAJES.solicitudMala);

    // HU-06.7 · El pedido quedó hecho: se espera la respuesta de quien está haciendo la entrevista.
    if (resultado === 'pedido') {
      const texto = MENSAJES.pedidoEsperando(respuesta.para, horaDe(respuesta.vence_en));
      if (quiereJson(req)) return res.json({ pedido: { id: respuesta.pedido, estadoHref: `/pedidos/${respuesta.pedido}`, texto } });
      return res.redirect(303, volver);
    }

    // HU-06.6 · Otra persona la está haciendo: primero se pregunta si se le pide el rojo.
    if (resultado === 'en_curso') {
      const texto = MENSAJES.pedirRojo(respuesta.por);
      if (quiereJson(req)) return res.status(409).json({ error: texto, codigo: 'en_curso' });
      const pregunta = { texto, campos: { candidato, decision, desde, desde_en: desdeEn, dia, pedir: '1' }, cancelar: volver };
      return mostrar(req, res, { dia: dia || null, pregunta, estado: 409 });
    }

    // HU-06.4 y 06.5: no cambia nada, y la persona ve por qué.
    let error;
    if (resultado === 'ya_revisado') error = MENSAJES.yaRevisado(respuesta.por);
    else if (resultado === 'ya_entrevistado') error = MENSAJES.entrevistaHecha;
    else if (resultado === 'pedido_pendiente') error = MENSAJES.pedidoDeOtro(respuesta.por, horaDe(respuesta.vence_en));
    // Martín, 2026-11-17: si ya dijo que no, no se le vuelve a pedir (15 minutos); un Salió de más de 3 días no cambia.
    else if (resultado === 'pedido_cancelado') error = MENSAJES.pedidoCancelado(respuesta.por);
    else if (resultado === 'salio_bloqueado') error = MENSAJES.salioBloqueado;
    else throw new Error('decidir_candidato respondió algo inesperado');

    if (quiereJson(req)) return res.status(409).json({ error, codigo: resultado });
    return mostrar(req, res, { dia: dia || null, aviso: error, estado: 409 });
  });

  return rutas;
}

module.exports = { crearRutasDeRevision };
