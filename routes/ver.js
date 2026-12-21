'use strict';

const express = require('express');
const { armarVista } = require('../lib/ver');
const { MENSAJES } = require('../lib/mensajes');
const { responderError } = require('../middleware/seguridad');

const ID = /^[1-9]\d{0,14}$/;

function crearRutasDeVer({ sesion, frenar }) {
  const rutas = express.Router();

  rutas.get('/entrevistas/:id/ver', async (req, res, next) => {
    if (!ID.test(req.params.id)) return next();
    const id = Number(req.params.id);
    if (await frenar(req, id)) return responderError(req, res, 429, MENSAJES.muchasEntrevistas);
    const entrevista = await req.datos.verEntrevista(id);
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    await sesion.anotar(req, 'ver_entrevista', { por: req.cuenta.id, entrevista: id, detalle: { pantalla: 'ver' } });
    const vista = armarVista(entrevista, { desde: req.query.desde, dia: req.query.dia, b: req.query.b });
    return res.render('entrevista-ver', { titulo: 'Entrevista', pagina: 'entrevistas', cuenta: req.cuenta, vista });
  });

  return rutas;
}

module.exports = { crearRutasDeVer };
