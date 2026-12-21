'use strict';

const express = require('express');
const { esFechaIso, esInstante, hoyBogota, leerDia } = require('../lib/fechas');
const { armarRevision, horaDe } = require('../lib/revision');
const { MENSAJES } = require('../lib/mensajes');
const { quiereJson, responderError } = require('../middleware/seguridad');

const DECISIONES = new Set(['entrevistar', 'no_entrevistar']);
const ID = /^[1-9]\d{0,14}$/;

function crearRutasDeRevision({ reloj = Date.now } = {}) {
  const rutas = express.Router();

  async function mostrar(req, res, { dia, aviso = null, pregunta = null, estado = 200 }) {
    const revision = armarRevision(await req.datos.revisionDelCenso(dia), { diaPedido: dia, hoy: hoyBogota(new Date(reloj())) });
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

  // El día se escribe a mano («2026/11/05»); en la dirección siempre queda «2026-11-05». Con el campo vacío, el censo más reciente.
  // Lo que está mal lo frena el script, antes de mandar; si llega igual (sin JavaScript), no se avisa:
  // se queda en el censo que estaba ("actual").
  rutas.get('/revision', async (req, res) => {
    let dia = null;
    const escrito = typeof req.query.dia === 'string' ? req.query.dia.trim() : '';
    if (escrito !== '') {
      dia = leerDia(escrito);
      if (dia !== null && dia !== req.query.dia) return res.redirect(303, `/revision?dia=${dia}`);
      if (dia === null) dia = esFechaIso(req.query.actual) ? req.query.actual : null;
    }
    return mostrar(req, res, { dia });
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

    if (resultado === 'pedido') {
      const texto = MENSAJES.pedidoEsperando(respuesta.para, horaDe(respuesta.vence_en));
      if (quiereJson(req)) return res.json({ pedido: { id: respuesta.pedido, estadoHref: `/pedidos/${respuesta.pedido}`, texto } });
      return res.redirect(303, volver);
    }

    if (resultado === 'en_curso') {
      const texto = MENSAJES.pedirRojo(respuesta.por);
      if (quiereJson(req)) return res.status(409).json({ error: texto, codigo: 'en_curso' });
      const pregunta = { texto, campos: { candidato, decision, desde, desde_en: desdeEn, dia, pedir: '1' }, cancelar: volver };
      return mostrar(req, res, { dia: dia || null, pregunta, estado: 409 });
    }

    let error;
    if (resultado === 'ya_revisado') error = MENSAJES.yaRevisado(respuesta.por);
    else if (resultado === 'ya_entrevistado') error = MENSAJES.entrevistaHecha;
    else if (resultado === 'pedido_pendiente') error = MENSAJES.pedidoDeOtro(respuesta.por, horaDe(respuesta.vence_en));
    // Si ya dijo que no, no se le vuelve a pedir en 15 minutos; un Salió de más de 3 días no cambia.
    else if (resultado === 'pedido_cancelado') error = MENSAJES.pedidoCancelado(respuesta.por);
    else if (resultado === 'salio_bloqueado') error = MENSAJES.salioBloqueado;
    else throw new Error('decidir_candidato respondió algo inesperado');

    if (quiereJson(req)) return res.status(409).json({ error, codigo: resultado });
    return mostrar(req, res, { dia: dia || null, aviso: error, estado: 409 });
  });

  return rutas;
}

module.exports = { crearRutasDeRevision };
