'use strict';

const { esCandidato, normalizar, recortar } = require('./reglas');

const LARGO_MAXIMO_BUSQUEDA = 200;
const { fechaCorta } = require('./fechas');

const MAXIMO_FILAS_LISTADAS = 10;

function listarFilas(numeros) {
  if (numeros.length > MAXIMO_FILAS_LISTADAS) {
    const primeras = numeros.slice(0, MAXIMO_FILAS_LISTADAS);
    return `${primeras.join(', ')} y ${numeros.length - MAXIMO_FILAS_LISTADAS} más`;
  }
  if (numeros.length === 1) return String(numeros[0]);
  return `${numeros.slice(0, -1).join(', ')} y ${numeros.at(-1)}`;
}

const plural = (cantidad, singular, varios) => `${cantidad} ${cantidad === 1 ? singular : varios}`;

function avisoYaExiste(fecha) {
  return `Ya hay un censo del ${fechaCorta(fecha)}. Se agregarán solo los pacientes nuevos; lo que ya se revisó se conserva.`;
}

function avisoSaltadas(saltadas) {
  const numeros = saltadas.map((s) => s.fila);
  if (numeros.length === 1) return `1 fila no se pudo leer (fila ${numeros[0]}).`;
  return `${numeros.length} filas no se pudieron leer (filas ${listarFilas(numeros)}).`;
}

function avisosRepetidas(repetidas) {
  const porFila = new Map();
  for (const { filaTomada } of repetidas) porFila.set(filaTomada, (porFila.get(filaTomada) ?? 1) + 1);
  return [...porFila].map(([fila, veces]) => `Una cédula aparece ${veces} veces; se tomó la fila ${fila}.`);
}

function armarResumen(censo, { fecha = censo.fecha, yaExiste = false, avisosExtra = [] } = {}) {
  const pacientes = censo.filas.length;
  const paraRevisar = censo.filas.filter(esCandidato).length;
  const cifras = `${plural(pacientes, 'paciente', 'pacientes')} · ${paraRevisar} para revisar`;

  const avisos = [];
  if (fecha && yaExiste) avisos.push(avisoYaExiste(fecha));
  avisos.push(...avisosExtra);
  if (censo.saltadas.length > 0) avisos.push(avisoSaltadas(censo.saltadas));
  avisos.push(...avisosRepetidas(censo.repetidas));

  return {
    fecha: fecha ?? null,
    sinFecha: !censo.fecha,
    linea: fecha ? `Censo del ${fechaCorta(fecha)} · ${cifras}` : `Censo · ${cifras}`,
    avisos,
    pacientes,
    paraRevisar,
  };
}

/** Lo que se guarda: solo los candidatos con sus 7 datos, el orden de su fila y el nombre sin tildes para buscar. */
function candidatosParaGuardar(filas) {
  return filas.filter(esCandidato).map((f) => ({
    entidad: f.entidad ?? '',
    cedula: f.cedula,
    fecha_ingreso: f.fechaIngreso,
    nombre: f.nombre,
    // Se recorta después de quitar las tildes (algunos caracteres se vuelven varios).
    nombre_busqueda: recortar(normalizar(f.nombre), LARGO_MAXIMO_BUSQUEDA),
    piso: f.piso,
    cama: f.cama,
    dias: f.dias,
    orden: f.fila,
  }));
}

module.exports = { armarResumen, candidatosParaGuardar, avisoYaExiste, listarFilas };
