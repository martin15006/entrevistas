'use strict';

// Enmienda 33 (RN-17): lo que pasa de 365 días se borra solo. El borrado lo hace la base (database/24);
// el servidor se lo pide al arrancar y cada 24 horas, sin mandarle ningún número: los 365 días no se cambian desde acá.

const { registrarError } = require('./registro');

const CADA_MS = 24 * 60 * 60 * 1000;

const UNIDADES = [['censos', 'censo', 'censos'], ['pacientes', 'paciente', 'pacientes'], ['entrevistas', 'entrevista', 'entrevistas'], ['movimientos', 'movimiento', 'movimientos']];

/** "2 censos, 5 pacientes": solo cifras, sin lo que está en cero ni nada que no sea un número. */
function cifrasDe(datos) {
  const partes = [];
  for (const [clave, uno, varios] of UNIDADES) {
    const cuantos = datos?.[clave];
    if (Number.isInteger(cuantos) && cuantos > 0) partes.push(`${cuantos} ${cuantos === 1 ? uno : varios}`);
  }
  return partes.join(', ');
}

function crearBorradorDeLoViejo({
  clientes,
  temporizador = { cada: setInterval, parar: clearInterval },
  registrar = registrarError,
  avisar = (texto) => console.log(`[${new Date().toISOString()}] ${texto}`),
}) {
  /** Si falla, se anota el error y la app sigue: se vuelve a intentar a las 24 horas. */
  async function borrar() {
    try {
      const { data, error } = await clientes.admin().rpc('borrar_lo_viejo');
      if (error) throw error;
      const cifras = cifrasDe(data);
      if (cifras) avisar(`Se borró lo de más de 365 días: ${cifras}.`);
      return data;
    } catch (error) {
      registrar('borrar lo viejo', error);
      return null;
    }
  }

  function iniciar() {
    const primera = borrar();
    const id = temporizador.cada(borrar, CADA_MS);
    // Que el temporizador solo no mantenga vivo el proceso.
    if (typeof id?.unref === 'function') id.unref();
    return { primera, parar: () => temporizador.parar(id) };
  }

  return { borrar, iniciar };
}

module.exports = { crearBorradorDeLoViejo, cifrasDe, CADA_MS };
