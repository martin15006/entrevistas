'use strict';

const express = require('express');
const { requiereRol } = require('../middleware/sesion');
const { hoyBogota } = require('../lib/fechas');
const { armarRegistro, periodoDe, ultimos, ULTIMOS } = require('../lib/vista-registro');
const { armarExcelDelRegistro, nombreDelArchivo } = require('../lib/excel-registro');

/** HU-17: solo el Desarrollador ve y descarga el registro de movimientos. */
function crearRutasDeRegistro({ reloj = Date.now } = {}) {
  const rutas = express.Router();
  const hoy = () => hoyBogota(new Date(reloj()));

  rutas.use('/registro', requiereRol('desarrollador'));

  // Un día (?dia=AAAA-MM-DD, del calendario) o un mes (?mes=AAAA-MM). Se actualiza a mano (HU-17.5).
  rutas.get('/registro', async (req, res) => {
    const periodo = periodoDe(req.query, hoy());
    const resultado = await req.datos.registroEntre(periodo.desde, periodo.hasta);
    return res.render('registro', {
      titulo: 'Registro',
      pagina: 'registro',
      cuenta: req.cuenta,
      vista: armarRegistro(resultado, periodo),
    });
  });

  // POST: descargar deja su propio movimiento en el registro (HU-17.4).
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
