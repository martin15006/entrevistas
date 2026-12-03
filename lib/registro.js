'use strict';

// Lo que el servidor escribe en su registro: nunca nombres, cédulas ni datos.
// De un error se anota solo su código (su texto puede traer datos).

const CODIGO_SEGURO = /^[A-Za-z0-9_.-]{1,40}$/;

function codigoDe(error) {
  const candidato = error?.code ?? error?.codigo ?? error?.name;
  return typeof candidato === 'string' && CODIGO_SEGURO.test(candidato) ? candidato : 'sin-codigo';
}

/** Anota un error. El contexto lo escribimos nosotros, nunca viene de la persona. */
function registrarError(contexto, error) {
  const estado = Number.isInteger(error?.status) ? ` (${error.status})` : '';
  console.error(`[${new Date().toISOString()}] ${contexto}: ${codigoDe(error)}${estado}`);
}

module.exports = { registrarError, codigoDe };
