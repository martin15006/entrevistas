'use strict';

// HU-13 · Buscar por cédula o nombre (enmienda 10).
// GET  /buscar            la página, vacía
// GET  /buscar?b=<sobre>  la página con una búsqueda: lo escrito viaja cifrado (HU-13.5, lib/sobre.js)
// POST /buscar            texto=…
//                         - sin JavaScript: lleva a /buscar?b=… (o muestra el aviso si es corto);
//                         - con JavaScript (Accept: application/json, public/js/buscar.js): responde los
//                           resultados y el sobre nuevo, mientras se escribe, sin recargar.
// Lo escrito nunca va en la dirección, ni la cédula ni el nombre (HU-13.5): va en el cuerpo del POST,
// y la dirección solo lleva el sobre cerrado, que abre únicamente este servidor, para esa misma
// cuenta y durante 8 horas (lo que dura una sesión).

const express = require('express');
const { leerBusqueda, armarResultados } = require('../lib/buscar');
const { cerrarSobre, abrirSobre } = require('../lib/sobre');
const { OCHO_HORAS } = require('../lib/supabase');
const { quiereJson } = require('../middleware/seguridad');
const { MENSAJES } = require('../lib/mensajes');

const PROPOSITO = 'buscar';
const DURA = OCHO_HORAS * 1000; // OCHO_HORAS va en segundos

/** Los textos que usa la página y su JavaScript (CL-05: van en atributos, escapados). */
const TEXTOS = Object.freeze({
  campo: MENSAJES.campoBuscar,
  boton: MENSAJES.botonBuscar,
  corto: MENSAJES.escribeAlMenos3,
  conexion: MENSAJES.sinConexion,
});

function crearRutasDeBuscar({ claveFirma, reloj = Date.now }) {
  const rutas = express.Router();

  const cerrar = (texto, cuenta) => cerrarSobre({ t: texto, c: cuenta }, { clave: claveFirma, proposito: PROPOSITO, ahora: reloj(), duracion: DURA });

  /** Lo escrito que guarda un sobre, si es de esta cuenta y no venció; si no, ''. */
  function abrir(sobre, cuenta) {
    const datos = abrirSobre(sobre, { clave: claveFirma, proposito: PROPOSITO, ahora: reloj() });
    return datos && datos.c === cuenta && typeof datos.t === 'string' ? datos.t : '';
  }

  /** Busca, si lo escrito se puede buscar, y arma lo que se muestra (con su sobre, para "Ver"). */
  async function buscar(req, busqueda, sobre) {
    const resultado = busqueda.buscable ? await req.datos.buscarEntrevistas(busqueda.nombre, busqueda.cedula) : null;
    return armarResultados(resultado, busqueda, { sobre: busqueda.buscable ? sobre : null });
  }

  const pintar = (req, res, vista) => res.render('buscar', { titulo: 'Buscar', pagina: 'buscar', cuenta: req.cuenta, vista, textos: TEXTOS });

  rutas.get('/buscar', async (req, res) => {
    const sobre = typeof req.query.b === 'string' ? req.query.b : null;
    const texto = sobre ? abrir(sobre, req.cuenta.id) : '';
    // Un sobre de otra cuenta, cambiado o vencido: la página vacía, como si no se hubiera buscado.
    const busqueda = leerBusqueda(texto);
    return pintar(req, res, await buscar(req, busqueda, sobre));
  });

  rutas.post('/buscar', async (req, res) => {
    const busqueda = leerBusqueda(req.body?.texto);
    const sobre = busqueda.buscable ? cerrar(busqueda.texto, req.cuenta.id) : null;

    if (quiereJson(req)) {
      // Mientras se escribe (public/js/buscar.js): los resultados y el sobre para la dirección.
      const vista = await buscar(req, busqueda, sobre);
      return res.json({ ...vista, b: sobre });
    }
    // Sin JavaScript. Lo que se puede buscar va a la dirección con su sobre (así "atrás" y "Volver" la
    // muestran otra vez); lo vacío, a la página vacía; lo corto, aquí mismo con el aviso (HU-13.4).
    if (sobre) return res.redirect(303, `/buscar?b=${sobre}`);
    if (!busqueda.texto) return res.redirect(303, '/buscar');
    return pintar(req, res, await buscar(req, busqueda, null));
  });

  return rutas;
}

module.exports = { crearRutasDeBuscar, PROPOSITO };
