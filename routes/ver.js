'use strict';

const express = require('express');
const { armarVista } = require('../lib/ver');
const { MENSAJES } = require('../lib/mensajes');
const { responderError } = require('../middleware/seguridad');

const ID = /^[1-9]\d{0,14}$/;

function crearRutasDeVer() {
  const rutas = express.Router();

  rutas.get('/entrevistas/:id/ver', async (req, res, next) => {
    if (!ID.test(req.params.id)) return next();
    const entrevista = await req.datos.verEntrevista(Number(req.params.id));
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste);
    const vista = armarVista(entrevista, { desde: req.query.desde, dia: req.query.dia, b: req.query.b });
    return res.render('entrevista-ver', { titulo: 'Entrevista', pagina: 'entrevistas', cuenta: req.cuenta, vista });
  });

  return rutas;
}

module.exports = { crearRutasDeVer };
