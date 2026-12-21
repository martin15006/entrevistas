'use strict';

// Enmienda 31 (HU-14.6): quien abre entrevistas por su número a la carrera, se frena.
// El contador vive en la memoria del servidor: si se reinicia, vuelve a cero.

const LIMITE = 40;
const VENTANA_MS = 5 * 60 * 1000;
const ESPERA_MS = 5 * 60 * 1000;

const PASA = { frenado: false, recienFrenado: false };

/** contar(cuenta, entrevista) → { frenado, recienFrenado }. Cada cuenta lleva su propia cuenta. */
function crearFrenoDeLecturas({ reloj = Date.now } = {}) {
  const cuentas = new Map();

  return function contar(cuenta, entrevista) {
    const ahora = reloj();
    let estado = cuentas.get(cuenta);
    if (!estado) {
      estado = { abiertas: new Map(), hasta: 0 };
      cuentas.set(cuenta, estado);
    }

    if (ahora < estado.hasta) return { frenado: true, recienFrenado: false };
    if (estado.hasta !== 0) {
      estado.abiertas.clear();
      estado.hasta = 0;
    }

    for (const [numero, cuando] of estado.abiertas) {
      if (ahora - cuando >= VENTANA_MS) estado.abiertas.delete(numero);
    }
    if (estado.abiertas.has(entrevista)) return PASA;
    if (estado.abiertas.size >= LIMITE) {
      estado.hasta = ahora + ESPERA_MS;
      return { frenado: true, recienFrenado: true };
    }
    estado.abiertas.set(entrevista, ahora);
    return PASA;
  };
}

/** Lo que usan las rutas: cuenta la apertura y, la primera vez que frena, lo deja en el Registro. Devuelve si hay que frenar. */
function crearFrenarAperturas({ freno, anotar }) {
  return async function frenar(req, entrevista) {
    const { frenado, recienFrenado } = freno(req.cuenta.id, String(entrevista));
    if (recienFrenado) {
      await anotar(req, 'ver_frenado', { por: req.cuenta.id, detalle: { limite: LIMITE, minutos: VENTANA_MS / 60000 } });
    }
    return frenado;
  };
}

module.exports = { crearFrenoDeLecturas, crearFrenarAperturas, LIMITE, VENTANA_MS, ESPERA_MS };
