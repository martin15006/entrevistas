'use strict';

const express = require('express');
const { requiereRol } = require('../middleware/sesion');
const { hoyBogota, esFechaIso, esMesIso, leerDia } = require('../lib/fechas');
const { armarRegistro, periodoDe, ultimos, ULTIMOS } = require('../lib/vista-registro');
const { armarExcelDelRegistro, nombreDelArchivo } = require('../lib/excel-registro');

/** Solo el Desarrollador ve y descarga el registro de movimientos. */
function crearRutasDeRegistro({ reloj = Date.now } = {}) {
  const rutas = express.Router();
  const hoy = () => hoyBogota(new Date(reloj()));

  rutas.use('/registro', requiereRol('desarrollador'));

  // Un día (?dia=AAAA-MM-DD) o un mes (?mes=AAAA-MM); vacío es hoy, y si llega algo mal se vuelve a lo que se veía.
  rutas.get('/registro', async (req, res) => {
    let entrada = req.query;
    if (!esMesIso(req.query.mes) && typeof req.query.dia === 'string') {
      const escrito = req.query.dia.trim();
      const dia = escrito === '' ? null : leerDia(escrito);
      if (dia !== null && dia !== req.query.dia) return res.redirect(303, `/registro?dia=${dia}`);
      if (escrito === '') entrada = {};
      else if (dia === null) entrada = esMesIso(req.query.actual) ? { mes: req.query.actual } : { dia: req.query.actual };
    }
    const periodo = periodoDe(entrada, hoy());
    const resultado = await req.datos.registroEntre(periodo.desde, periodo.hasta);
    return res.render('registro', {
      titulo: 'Registro',
      pagina: 'registro',
      cuenta: req.cuenta,
      vista: armarRegistro(resultado, periodo, { elegido: esFechaIso(entrada.dia) }),
    });
  });

  // Descargar deja su propio movimiento en el registro.
  rutas.post('/registro/descargar', async (req, res, next) => {
    const opcion = typeof req.body?.periodo === 'string' ? req.body.periodo : '';
    let rango;
    if (opcion === 'viendo') rango = periodoDe(req.body, hoy());
    else if (Object.hasOwn(ULTIMOS, opcion)) rango = { tipo: 'rango', ...ultimos(opcion, hoy()) };
    else return next(Object.assign(new Error('periodo'), { status: 400 }));

    const { filas } = await req.datos.descargarRegistro(rango.desde, rango.hasta);
    const archivo = await armarExcelDelRegistro(filas);
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="${nombreDelArchivo(rango)}"`);
    return res.send(archivo);
  });

  return rutas;
}

module.exports = { crearRutasDeRegistro };
