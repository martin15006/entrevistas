'use strict';

// El archivo nunca se escribe en el disco ni en la base.

const express = require('express');
const { leerCenso, ErrorCenso, MENSAJES: MENSAJES_CENSO, TAMANO_MAXIMO } = require('../lib/censo');
const { armarResumen, candidatosParaGuardar } = require('../lib/resumen-censo');
const { esFechaIso, hoyBogota, fechaCorta } = require('../lib/fechas');
const { MENSAJES } = require('../lib/mensajes');

function crearRutasDeCenso({ reloj = Date.now } = {}) {
  const rutas = express.Router();
  const hoy = () => hoyBogota(new Date(reloj()));

  // El archivo llega crudo y se corta en 5 MB al recibirlo; no se aceptan cuerpos comprimidos.
  const recibirArchivo = express.raw({ type: () => true, limit: TAMANO_MAXIMO, inflate: false });

  rutas.get('/censo', (req, res) => {
    res.render('censo', {
      titulo: 'Subir censo',
      pagina: 'censo',
      cuenta: req.cuenta,
      hoy: hoy(),
      tamanoMaximo: TAMANO_MAXIMO,
      mensajes: {
        grande: MENSAJES_CENSO.MUY_GRANDE,
        sinArchivo: MENSAJES.censoSinArchivo,
        conexion: MENSAJES.sinConexion,
      },
    });
  });

  async function leerDeLaPeticion(req, res) {
    let censo;
    try {
      censo = await leerCenso(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    } catch (error) {
      if (!(error instanceof ErrorCenso)) throw error;
      res.status(400).json({ error: error.message, codigo: error.codigo });
      return null;
    }
    if (censo.fecha && censo.fecha > hoy()) {
      res.status(400).json({ error: MENSAJES.censoFechaFutura(fechaCorta(censo.fecha)), codigo: 'FECHA_FUTURA' });
      return null;
    }
    return censo;
  }

  function resolverFecha(req, censo) {
    if (censo.fecha) return { fecha: censo.fecha, elegidaNoSirve: false };
    const elegida = typeof req.query.fecha === 'string' ? req.query.fecha : '';
    if (!elegida) return { fecha: null, elegidaNoSirve: false };
    const sirve = esFechaIso(elegida) && elegida <= hoy();
    return { fecha: sirve ? elegida : null, elegidaNoSirve: !sirve };
  }

  rutas.post('/censo/leer', recibirArchivo, async (req, res) => {
    const censo = await leerDeLaPeticion(req, res);
    if (!censo) return undefined;
    const { fecha, elegidaNoSirve } = resolverFecha(req, censo);
    const yaExiste = fecha ? Boolean(await req.datos.censoDelDia(fecha)) : false;
    const avisosExtra = elegidaNoSirve ? [MENSAJES.censoFechaNoValida] : [];
    return res.json(armarResumen(censo, { fecha, yaExiste, avisosExtra }));
  });

  rutas.post('/censo/guardar', recibirArchivo, async (req, res) => {
    const censo = await leerDeLaPeticion(req, res);
    if (!censo) return undefined;
    const { fecha } = resolverFecha(req, censo);
    if (!fecha) return res.status(400).json({ error: MENSAJES.censoFechaNoValida, codigo: 'SIN_FECHA' });

    const resultado = await req.datos.guardarCenso(fecha, candidatosParaGuardar(censo.filas));
    return res.json({ ok: true, redirigir: `/revision?dia=${fecha}`, agregados: resultado?.agregados ?? 0 });
  });

  rutas.use((error, req, res, next) => {
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: MENSAJES_CENSO.MUY_GRANDE, codigo: 'MUY_GRANDE' });
    }
    return next(error);
  });

  return rutas;
}

module.exports = { crearRutasDeCenso };
