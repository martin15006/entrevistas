'use strict';

// HU-13 · Buscar por cédula o nombre (enmienda 10). No habla con la base: así se prueba sola
// (test/buscar.test.js). Dos partes:
// - leerBusqueda: lo que escribió la persona, preparado para buscar_entrevistas (database/15);
// - armarResultados: lo que devolvió la base, listo para mostrar (en la página o en el JSON de
//   public/js/buscar.js, que solo pone cada texto con textContent).

const { esFechaIso, fechaCorta } = require('./fechas');
const { normalizar, limpiarEscrito, limpiarCedula } = require('./reglas');
const { MENSAJES } = require('./mensajes');

const MINIMO = 3; // HU-13.4
const MAXIMO_LARGO = 100; // lo mismo que acepta la base
const ESTADOS = Object.freeze({
  pendiente: MENSAJES.estadoPendiente,
  entrevistado: MENSAJES.estadoEntrevistado,
  salio: MENSAJES.estadoSalio,
});

/**
 * Lo escrito, listo para buscar.
 * @returns {{ texto: string, corto: boolean, buscable: boolean, nombre: string, cedula: string }}
 *   texto    lo escrito, limpio (un solo espacio, sin espacios en las puntas) y hasta 100 caracteres;
 *   corto    tiene entre 1 y 2 caracteres (HU-13.4); vacío no es corto: no se dice nada;
 *   buscable se le puede preguntar a la base (el nombre normalizado también tiene 3 o más);
 *   nombre   como nombre_busqueda: sin tildes, sin ñ y en minúsculas (normalizar, lib/reglas.js);
 *   cedula   como se guarda la cédula: sin puntos, comas ni espacios y en mayúsculas (limpiarCedula),
 *            así "1.023 456" busca "1023456" (enmienda 10).
 */
function leerBusqueda(valor) {
  // Sin caracteres invisibles ni de control (los trae una cédula pegada desde WhatsApp o Excel), ni el
  // carácter nulo, ni mitades sueltas de un emoji: la base los rechaza o no los encuentra (PYA tanda 13).
  // Es la misma limpieza que lo escrito en el formulario (limpiarEscrito).
  const crudo = typeof valor === 'string' ? valor.toWellFormed().replace(/\x00/g, '') : '';
  const texto = recortarA(limpiarEscrito(crudo), MAXIMO_LARGO).trim();
  const largo = Array.from(texto).length;
  // Quitar tildes o pasar a mayúsculas puede alargar el texto ("ß" → "SS"): se recorta otra vez, para no
  // pasarse de lo que acepta la base (PYA tanda 13).
  const nombre = recortarA(normalizar(texto), MAXIMO_LARGO).trimEnd();
  return {
    texto,
    corto: largo > 0 && largo < MINIMO,
    buscable: largo >= MINIMO && Array.from(nombre).length >= MINIMO,
    nombre,
    cedula: recortarA(limpiarCedula(texto), MAXIMO_LARGO),
  };
}

/** Los primeros `n` caracteres (letras de verdad: un emoji cuenta uno). */
function recortarA(texto, n) {
  return Array.from(texto).slice(0, n).join('');
}

/** "Servicio · Cama" de la fila, y "Censo del DD/MM/AAAA" (HU-13.2). */
function lineaDe(f) {
  return [
    ESTADOS[f.estado] ?? '',
    String(f.piso ?? '').trim(),
    String(f.cama ?? '').trim(),
    esFechaIso(f.censo_fecha) ? MENSAJES.censoDel(fechaCorta(f.censo_fecha)) : '',
  ].filter(Boolean).join(' · ');
}

/**
 * Lo que se muestra de una búsqueda.
 * @param resultado lo que devuelve buscar_entrevistas(): { filas, hay_mas }, o null si no se buscó
 * @param busqueda  lo que devolvió leerBusqueda
 * @param sobre     el código cifrado de esta búsqueda (lib/sobre.js), para que "Volver" desde "Ver" regrese
 * @returns {{ texto, mensaje, hayMas, anuncio, resultados: Array<{ id, titulo, linea, ver }> }}
 */
function armarResultados(resultado, busqueda, { sobre = null } = {}) {
  const vista = { texto: busqueda.texto, mensaje: null, hayMas: null, anuncio: '', resultados: [] };
  if (busqueda.corto) {
    vista.mensaje = MENSAJES.escribeAlMenos3;
    vista.anuncio = vista.mensaje;
    return vista;
  }
  if (!busqueda.texto) return vista;

  // Sin resultado de la base (lo escrito no era buscable, por ejemplo solo tildes sueltas): no hay nada.
  const filas = Array.isArray(resultado?.filas) ? resultado.filas : [];
  vista.resultados = filas.map((f) => ({
    id: f.id,
    titulo: [String(f.nombre ?? '').trim(), String(f.cedula ?? '').trim()].filter(Boolean).join(' · '),
    linea: lineaDe(f),
    ver: `/entrevistas/${encodeURIComponent(f.id)}/ver?desde=buscar${sobre ? `&b=${sobre}` : ''}`,
  }));
  if (filas.length === 0) vista.mensaje = MENSAJES.sinResultados(busqueda.texto); // HU-13.3
  vista.hayMas = resultado?.hay_mas === true ? MENSAJES.hayMas : null; // enmienda 10
  vista.anuncio = vista.mensaje ?? MENSAJES.encontradas(filas.length);
  return vista;
}

module.exports = { leerBusqueda, armarResultados, MINIMO, MAXIMO_LARGO };
