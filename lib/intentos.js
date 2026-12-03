'use strict';

// Freno del login: 5 contraseñas equivocadas por cuenta, o 20 por equipo, en 15 minutos,
// bloquean 15 minutos.

const VENTANA_MS = 15 * 60 * 1000;
const BLOQUEO_MS = 15 * 60 * 1000;
const LIMITE_POR_CUENTA = 5;
const LIMITE_POR_EQUIPO = 20;
// Para que nadie llene la memoria inventando correos.
const MAXIMO_DE_CLAVES = 10000;

function crearFreno({ reloj = Date.now } = {}) {
  const registros = new Map();

  function registro(clave) {
    let actual = registros.get(clave);
    if (!actual) {
      if (registros.size >= MAXIMO_DE_CLAVES) registros.delete(registros.keys().next().value);
      actual = { fallos: [], bloqueadoHasta: 0 };
      registros.set(clave, actual);
    }
    return actual;
  }

  const claves = ({ correo, equipo }) => [
    { clave: `cuenta:${correo}`, limite: LIMITE_POR_CUENTA },
    { clave: `equipo:${equipo}`, limite: LIMITE_POR_EQUIPO },
  ];

  function estaFrenado(datos) {
    const ahora = reloj();
    return claves(datos).some(({ clave }) => (registros.get(clave)?.bloqueadoHasta ?? 0) > ahora);
  }

  /** Anota el intento antes de preguntar a Supabase (así varios a la vez no se saltan el límite). */
  function anotarIntento(datos) {
    const ahora = reloj();
    for (const { clave, limite } of claves(datos)) {
      const actual = registro(clave);
      actual.fallos = actual.fallos.filter((hora) => ahora - hora < VENTANA_MS);
      actual.fallos.push(ahora);
      if (actual.fallos.length >= limite) actual.bloqueadoHasta = ahora + BLOQUEO_MS;
    }
    return function terminar({ bien }) {
      if (!bien) return;
      registros.delete(`cuenta:${datos.correo}`);
      const equipo = registros.get(`equipo:${datos.equipo}`);
      if (equipo) {
        equipo.fallos.pop();
        if (equipo.fallos.length < LIMITE_POR_EQUIPO) equipo.bloqueadoHasta = 0;
      }
    };
  }

  return { estaFrenado, anotarIntento };
}

module.exports = { crearFreno, LIMITE_POR_CUENTA, LIMITE_POR_EQUIPO, VENTANA_MS, BLOQUEO_MS };
