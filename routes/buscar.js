'use strict';

// Lo escrito nunca va en la dirección: solo un código cifrado.

const express = require('express');
const { leerBusqueda, armarResultados } = require('../lib/buscar');
const { cerrarSobre, abrirSobre } = require('../lib/sobre');
const { OCHO_HORAS } = require('../lib/supabase');
const { quiereJson } = require('../middleware/seguridad');
const { MENSAJES } = require('../lib/mensajes');

const PROPOSITO = 'buscar';
// OCHO_HORAS va en segundos.
const DURA = OCHO_HORAS * 1000;

const TEXTOS = Object.freeze({
  campo: MENSAJES.campoBuscar,
  boton: MENSAJES.botonBuscar,
  corto: MENSAJES.escribeAlMenos3,
  conexion: MENSAJES.sinConexion,
});

function crearRutasDeBuscar({ claveFirma, reloj = Date.now }) {
  const rutas = express.Router();

  const cerrar = (texto, cuenta) => cerrarSobre({ t: texto, c: cuenta }, { clave: claveFirma, proposito: PROPOSITO, ahora: reloj(), duracion: DURA });

  function abrir(sobre, cuenta) {
    const datos = abrirSobre(sobre, { clave: claveFirma, proposito: PROPOSITO, ahora: reloj() });
    return datos && datos.c === cuenta && typeof datos.t === 'string' ? datos.t : '';
  }

  async function buscar(req, busqueda, sobre) {
    const resultado = busqueda.buscable ? await req.datos.buscarEntrevistas(busqueda.nombre, busqueda.cedula) : null;
    return armarResultados(resultado, busqueda, { sobre: busqueda.buscable ? sobre : null });
  }

  const pintar = (req, res, vista) => res.render('buscar', { titulo: 'Buscar', pagina: 'buscar', cuenta: req.cuenta, vista, textos: TEXTOS });

  rutas.get('/buscar', async (req, res) => {
    const sobre = typeof req.query.b === 'string' ? req.query.b : null;
    const texto = sobre ? abrir(sobre, req.cuenta.id) : '';
    const busqueda = leerBusqueda(texto);
    return pintar(req, res, await buscar(req, busqueda, sobre));
  });

  rutas.post('/buscar', async (req, res) => {
    const busqueda = leerBusqueda(req.body?.texto);
    const sobre = busqueda.buscable ? cerrar(busqueda.texto, req.cuenta.id) : null;

    if (quiereJson(req)) {
      const vista = await buscar(req, busqueda, sobre);
      return res.json({ ...vista, b: sobre });
    }
    if (sobre) return res.redirect(303, `/buscar?b=${sobre}`);
    if (!busqueda.texto) return res.redirect(303, '/buscar');
    return pintar(req, res, await buscar(req, busqueda, null));
  });

  return rutas;
}

module.exports = { crearRutasDeBuscar, PROPOSITO };
