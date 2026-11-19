'use strict';

// HU-08 · Ver las entrevistas por estado. Es la pantalla de inicio (HU-01.2).
// GET /entrevistas                                 Pendientes (todas)
// GET /entrevistas?pestana=entrevistados&dia=…     Entrevistados o Salieron hechas ese día (HU-08.3)
// GET /entrevistas?guardada=1                      al volver de guardar una entrevista (HU-09.4)
// GET /entrevistas?salio=<id> · ?deshecho=<id>     al marcar Salió o deshacerlo (HU-10)
// GET /entrevistas?rojo=<id del pedido>            el pedido de rojo pasó (HU-06.7)
// GET /entrevistas?pestana=entrevistados&dia=…&corregida=<id>   al volver de corregir una (HU-11.1)
// Los avisos llevan el id, nunca el nombre: el nombre se busca aquí (no viaja en la dirección).
// Las pestañas son enlaces normales: funcionan sin JavaScript.

const express = require('express');
const { esFechaIso, hoyBogota } = require('../lib/fechas');
const { armarEntrevistas, esPestana } = require('../lib/entrevistas');
const { MENSAJES } = require('../lib/mensajes');

const ID = /^[1-9]\d{0,14}$/;
const idDe = (valor) => (typeof valor === 'string' && ID.test(valor) ? Number(valor) : null);

function crearRutasDeEntrevistas({ reloj = Date.now } = {}) {
  const rutas = express.Router();

  /** El aviso de lo que acaba de pasar, solo si de verdad pasó (el estado lo confirma). */
  async function avisoDe(req) {
    // HU-11.1 · "Cambios guardados.", solo si esa entrevista de verdad está hecha (PYA tanda 11).
    const corregida = idDe(req.query.corregida);
    if (corregida) {
      const e = await req.datos.verEntrevista(corregida);
      return e?.estado === 'entrevistado' ? MENSAJES.cambiosGuardados : null;
    }
    const salio = idDe(req.query.salio);
    if (salio) {
      const e = await req.datos.verEntrevista(salio);
      return e?.estado === 'salio' ? MENSAJES.pasoASalieron(e.nombre) : null;
    }
    const deshecho = idDe(req.query.deshecho);
    if (deshecho) {
      const e = await req.datos.verEntrevista(deshecho);
      return e?.estado === 'pendiente' ? MENSAJES.volvioAPendientes(e.nombre) : null;
    }
    const rojo = idDe(req.query.rojo);
    if (rojo) {
      const p = await req.datos.pedidoRojo(rojo);
      return p && ['confirmado', 'vencido'].includes(p.estado) ? MENSAJES.pasoANoEntrevistar(p.paciente) : null;
    }
    return null;
  }

  rutas.get('/entrevistas', async (req, res) => {
    const pestana = esPestana(req.query.pestana) ? req.query.pestana : 'pendientes';
    const dia = typeof req.query.dia === 'string' && esFechaIso(req.query.dia) ? req.query.dia : null;
    const exito = await avisoDe(req);
    // Las pendientes son de cualquier día; el día solo cambia Entrevistados y Salieron.
    const resultado = await req.datos.entrevistasDelDia(pestana === 'pendientes' ? null : dia);
    // "hoy" lo dice la base (un solo reloj); el del servidor queda solo por si no llegó.
    const vista = armarEntrevistas(resultado, {
      pestana,
      hoy: hoyBogota(new Date(reloj())),
      diaPedido: pestana === 'pendientes' ? null : dia,
      guardada: req.query.guardada === '1',
      exito,
    });
    res.render('entrevistas', { titulo: 'Entrevistas', pagina: 'entrevistas', cuenta: req.cuenta, vista });
  });

  return rutas;
}

module.exports = { crearRutasDeEntrevistas };
