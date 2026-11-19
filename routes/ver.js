'use strict';

// HU-14 · Ver una entrevista y copiar sus campos.
// GET /entrevistas/:id/ver   la entrevista (en cualquier estado), con "Copiar" en cada campo
//                            (?desde=entrevistados|salieron&dia=AAAA-MM-DD, o ?desde=buscar&b=<sobre>:
//                            adónde vuelve "Volver")
// Se llega con el botón "Ver" de cada fila de "Entrevistados" y "Salieron" (aclaración 2026-11-19) y
// de cada resultado de Buscar (HU-13.2). Solo lee: lo que dice la base (ver_entrevista, database/14).

const express = require('express');
const { armarVista } = require('../lib/ver');
const { MENSAJES } = require('../lib/mensajes');
const { responderError } = require('../middleware/seguridad');

const ID = /^[1-9]\d{0,14}$/; // un número entero positivo (los id de la base)

function crearRutasDeVer() {
  const rutas = express.Router();

  rutas.get('/entrevistas/:id/ver', async (req, res, next) => {
    if (!ID.test(req.params.id)) return next();
    const entrevista = await req.datos.verEntrevista(Number(req.params.id));
    if (!entrevista) return responderError(req, res, 404, MENSAJES.entrevistaNoExiste); // CB-20
    // De dónde se abrió, para "Volver". armarVista solo usa una de las dos pestañas y un día válido, o
    // Buscar con un sobre que tenga su forma (HU-13.2): lo demás (otra palabra, una lista, otro sitio)
    // lo ignora (test/ver.test.js y test/ver-rutas.test.js).
    const vista = armarVista(entrevista, { desde: req.query.desde, dia: req.query.dia, b: req.query.b });
    return res.render('entrevista-ver', { titulo: 'Entrevista', pagina: 'entrevistas', cuenta: req.cuenta, vista });
  });

  return rutas;
}

module.exports = { crearRutasDeVer };
