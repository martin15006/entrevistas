'use strict';

// Los avisos llevan el id, nunca el nombre: el nombre no viaja en la dirección.

const express = require('express');
const { esFechaIso, hoyBogota, leerDia } = require('../lib/fechas');
const { armarEntrevistas, esPestana } = require('../lib/entrevistas');
const { MENSAJES } = require('../lib/mensajes');
const { armarExcelDelDia, nombreDelExcel } = require('../lib/excel-del-dia');

const ID = /^[1-9]\d{0,14}$/;
const idDe = (valor) => (typeof valor === 'string' && ID.test(valor) ? Number(valor) : null);

function crearRutasDeEntrevistas({ reloj = Date.now, sesion } = {}) {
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
    // El día se escribe a mano («2026/12/18»); en la dirección siempre queda «2026-12-18».
    // Con el campo vacío se ve la lista de hoy. Lo que está mal lo frena el script, antes de mandar;
    // si llega igual (sin JavaScript), no se avisa: se queda en el día que estaba ("actual").
    let dia = null;
    const escrito = typeof req.query.dia === 'string' ? req.query.dia.trim() : '';
    if (pestana !== 'pendientes' && escrito !== '') {
      dia = leerDia(escrito);
      if (dia !== null && dia !== req.query.dia) return res.redirect(303, `/entrevistas?pestana=${pestana}&dia=${dia}`);
      if (dia === null) dia = esFechaIso(req.query.actual) ? req.query.actual : null;
    }
    const exito = await avisoDe(req);
    const resultado = await req.datos.entrevistasDelDia(dia);
    const vista = armarEntrevistas(resultado, {
      pestana,
      hoy: hoyBogota(new Date(reloj())),
      diaPedido: dia,
      guardada: req.query.guardada === '1',
      exito,
    });
    res.render('entrevistas', { titulo: 'Entrevistas', pagina: 'entrevistas', cuenta: req.cuenta, vista });
  });

  rutas.post(`/entrevistas/excel`, async (req, res, next) => {
    const pestana = req.body?.pestana;
    const dia = req.body?.dia;
    if (!['entrevistados', 'salieron'].includes(pestana) || !esFechaIso(dia)) {
      return next(Object.assign(new Error('Excel'), { status: 400 }));
    }
    const filas = await req.datos.hojaDelDia(dia, pestana);
    const archivo = await armarExcelDelDia(pestana, dia, filas);
    await sesion.anotar(req, 'descargar_excel', { por: req.cuenta.id, detalle: { pestana, dia } });
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="${nombreDelExcel(pestana, dia)}"`);
    return res.send(archivo);
  });

  return rutas;
}

module.exports = { crearRutasDeEntrevistas };
