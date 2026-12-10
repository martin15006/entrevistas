'use strict';

const { esFechaIso, fechaCorta } = require('./fechas');
const { normalizar, limpiarEscrito, limpiarCedula } = require('./reglas');
const { MENSAJES } = require('./mensajes');

const MINIMO = 3;
// Lo mismo que acepta la base.
const MAXIMO_LARGO = 100;
const ESTADOS = Object.freeze({
  pendiente: MENSAJES.estadoPendiente,
  entrevistado: MENSAJES.estadoEntrevistado,
  salio: MENSAJES.estadoSalio,
});

function leerBusqueda(valor) {
  // Quita caracteres invisibles y de control (llegan al pegar desde WhatsApp o Excel).
  const crudo = typeof valor === 'string' ? valor.toWellFormed().replace(/\x00/g, '') : '';
  const texto = recortarA(limpiarEscrito(crudo), MAXIMO_LARGO).trim();
  const largo = Array.from(texto).length;
  // Quitar tildes puede alargar el texto: se recorta otra vez.
  const nombre = recortarA(normalizar(texto), MAXIMO_LARGO).trimEnd();
  return {
    texto,
    corto: largo > 0 && largo < MINIMO,
    buscable: largo >= MINIMO && Array.from(nombre).length >= MINIMO,
    nombre,
    cedula: recortarA(limpiarCedula(texto), MAXIMO_LARGO),
  };
}

function recortarA(texto, n) {
  return Array.from(texto).slice(0, n).join('');
}

function lineaDe(f) {
  return [
    ESTADOS[f.estado] ?? '',
    String(f.piso ?? '').trim(),
    String(f.cama ?? '').trim(),
    esFechaIso(f.censo_fecha) ? MENSAJES.censoDel(fechaCorta(f.censo_fecha)) : (f.sin_censo === true ? MENSAJES.sinCenso : ''),
  ].filter(Boolean).join(' · ');
}

function armarResultados(resultado, busqueda, { sobre = null } = {}) {
  const vista = { texto: busqueda.texto, mensaje: null, hayMas: null, anuncio: '', resultados: [] };
  if (busqueda.corto) {
    vista.mensaje = MENSAJES.escribeAlMenos3;
    vista.anuncio = vista.mensaje;
    return vista;
  }
  if (!busqueda.texto) return vista;

  const filas = Array.isArray(resultado?.filas) ? resultado.filas : [];
  vista.resultados = filas.map((f) => ({
    id: f.id,
    titulo: [String(f.nombre ?? '').trim(), String(f.cedula ?? '').trim()].filter(Boolean).join(' · '),
    linea: lineaDe(f),
    ver: `/entrevistas/${encodeURIComponent(f.id)}/ver?desde=buscar${sobre ? `&b=${sobre}` : ''}`,
  }));
  if (filas.length === 0) vista.mensaje = MENSAJES.sinResultados(busqueda.texto);
  vista.hayMas = resultado?.hay_mas === true ? MENSAJES.hayMas : null;
  vista.anuncio = vista.mensaje ?? MENSAJES.encontradas(filas.length);
  return vista;
}

module.exports = { leerBusqueda, armarResultados, MINIMO, MAXIMO_LARGO };
