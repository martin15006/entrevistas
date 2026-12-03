'use strict';

// Los avisos llevan el id, nunca el nombre: el nombre no viaja en la dirección.

const express = require('express');
const { esFechaIso, hoyBogota } = require('../lib/fechas');
const { armarEntrevistas, esPestana } = require('../lib/entrevistas');
const { MENSAJES } = require('../lib/mensajes');

const ID = /^[1-9]\d{0,14}$/;
const idDe = (valor) => (typeof valor === 'string' && ID.test(valor) ? Number(valor) : null);

function crearRutasDeEntrevistas({ reloj = Date.now } = {}) {
  const rutas = express.Router();

  async function avisoDe(req) {
    // "Cambios guardados." solo si esa entrevista de verdad está hecha.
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
    const resultado = await req.datos.entrevistasDelDia(pestana === 'pendientes' ? null : dia);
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
