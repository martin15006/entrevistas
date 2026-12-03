'use strict';

// La sesión se cierra tras 8 horas sin uso. La marca de la última acción va firmada y atada a la cuenta.

const { firmar, iguales } = require('./firma');

const LIMITE_INACTIVIDAD_MS = 8 * 60 * 60 * 1000;

function crearMarca(ahora, clave, usuarioId) {
  return `${ahora}.${firmar('actividad', `${usuarioId}:${ahora}`, clave)}`;
}

function sigueActiva(marca, ahora, clave, usuarioId) {
  if (typeof marca !== 'string' || typeof usuarioId !== 'string' || !usuarioId) return false;
  const [texto, firma, sobra] = marca.split('.');
  if (sobra !== undefined) return false;
  const momento = Number(texto);
  // Una hora del futuro no vale.
  if (!Number.isSafeInteger(momento) || momento > ahora) return false;
  if (!iguales(firma, firmar('actividad', `${usuarioId}:${texto}`, clave))) return false;
  return ahora - momento < LIMITE_INACTIVIDAD_MS;
}

module.exports = { crearMarca, sigueActiva, LIMITE_INACTIVIDAD_MS };
