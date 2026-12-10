'use strict';

const { esFechaIso } = require('./fechas');

function normalizar(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function limpiarTexto(texto) {
  return String(texto ?? '').replace(/\s+/g, ' ').trim();
}

/** Recorta a `maximo` caracteres como los cuenta la base, sin partir un carácter especial. */
function recortar(texto, maximo) {
  const caracteres = Array.from(String(texto ?? ''));
  return caracteres.length > maximo ? caracteres.slice(0, maximo).join('') : String(texto ?? '');
}

function limpiarNombre(texto) {
  return limpiarTexto(texto).toLocaleUpperCase('es-CO');
}

function limpiarCedula(valor) {
  if (typeof valor === 'number') {
    return Number.isInteger(valor) && valor > 0 ? String(valor) : '';
  }
  let texto = String(valor ?? '').trim();
  // "9900000001.0" → número entero.
  if (/^\d+\.0+$/.test(texto)) texto = texto.replace(/\.0+$/, '');
  return texto.replace(/[\s.,]/g, '').toUpperCase();
}

function leerDias(valor) {
  if (typeof valor === 'number') {
    return Number.isInteger(valor) && valor >= 0 ? valor : null;
  }
  const texto = String(valor ?? '').trim().replace(',', '.');
  if (!/^\d+(\.0+)?$/.test(texto)) return null;
  return Number.parseInt(texto, 10);
}

function esCandidato({ piso, dias }) {
  return (dias === 0 || dias === 1) && normalizar(piso) !== 'quirofano';
}

function claveEstancia({ cedula, fechaIngreso }) {
  return `${cedula}|${fechaIngreso}`;
}

const TIPOS_DE_DECLARACION = Object.freeze([
  { valor: 'C/M', texto: 'C/M' }, { valor: 'P/M', texto: 'P/M' }, { valor: 'C/A', texto: 'C/A' },
  { valor: 'P/A', texto: 'P/A' }, { valor: 'PEATON', texto: 'Peatón' }, { valor: 'CICLISTA', texto: 'Ciclista' },
  { valor: 'OTRO', texto: 'Otro' },
]);
const ES_TIPO = new Set(TIPOS_DE_DECLARACION.map((t) => t.valor));

/** Los campos en el orden del formulario (así se baja al primero que falta). */
const CAMPOS_DE_LA_ENTREVISTA = Object.freeze([
  'edad', 'fecha_accidente', 'hora_accidente', 'lugar', 'direccion', 'telefono', 'tipo_declaracion', 'relato', 'placa',
]);

// Los mismos largos que la tabla de la base.
const MAXIMOS = Object.freeze({ lugar: 200, direccion: 200, relato: 500 });
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

const soloNumeros = (texto) => String(texto ?? '').replace(/\D/g, '');

const limpiarPlaca = (texto) => String(texto ?? '').toUpperCase().replace(/[\s-]/g, '');

// Como la base: por carácter.
const largo = (texto) => Array.from(texto).length;

// Lo que no se ve (controles, ancho cero, marcas de dirección y BOM): se quita.
const INVISIBLES = /[\x01-\x08\x0b-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const ESPACIOS_SIN_SALTO = /[\t \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

/**
 * Lugar, dirección y relato tal como se guardan (la base hace lo mismo).
 * Con variasLineas se respetan los saltos de línea.
 */
function limpiarEscrito(texto, { variasLineas = false } = {}) {
  const sinInvisibles = String(texto ?? '').replace(/\r\n/g, '\n').replace(INVISIBLES, '');
  return sinInvisibles.replace(variasLineas ? ESPACIOS_SIN_SALTO : /\s+/g, ' ').replace(/^\s+|\s+$/g, '');
}

function validarEntrevista(campos, hoy) {
  const leidos = {};
  for (const nombre of [...CAMPOS_DE_LA_ENTREVISTA, 'placa_no_sabe']) {
    const valor = campos?.[nombre];
    if (valor !== undefined && typeof valor !== 'string') return { malo: true };
    leidos[nombre] = valor ?? '';
  }

  const edad = soloNumeros(leidos.edad);
  const fecha = leidos.fecha_accidente.trim();
  const hora = leidos.hora_accidente.trim();
  const lugar = limpiarEscrito(leidos.lugar);
  const direccion = limpiarEscrito(leidos.direccion);
  const telefono = soloNumeros(leidos.telefono);
  const tipo = leidos.tipo_declaracion;
  // El navegador manda los saltos como \r\n: se cuentan como uno.
  const relato = limpiarEscrito(leidos.relato, { variasLineas: true });
  const noSabe = leidos.placa_no_sabe === 'si';
  const placa = noSabe ? '' : limpiarPlaca(leidos.placa);

  if ((hora && !HORA.test(hora)) || (tipo && !ES_TIPO.has(tipo))
      || largo(lugar) > MAXIMOS.lugar || largo(direccion) > MAXIMOS.direccion || largo(relato) > MAXIMOS.relato) {
    return { malo: true };
  }

  const errores = {};
  if (!edad) errores.edad = 'faltaDato';
  else if (Number(edad) > 120) errores.edad = 'edadFuera';
  if (!fecha || !esFechaIso(fecha)) errores.fecha_accidente = 'faltaDato';
  else if (fecha > hoy) errores.fecha_accidente = 'fechaAccidenteFutura';
  if (!lugar) errores.lugar = 'faltaDato';
  if (telefono && (telefono.length < 7 || telefono.length > 10)) errores.telefono = 'telefonoFuera';
  if (!tipo) errores.tipo_declaracion = 'faltaDato';
  if (!relato) errores.relato = 'faltaDato';
  // La placa vacía solo vale si marcaron "No sabe": así se sabe que sí se preguntó.
  if (!placa && !noSabe) errores.placa = 'faltaDato';
  else if (placa && !/^[A-Z0-9]{1,7}$/.test(placa)) errores.placa = 'placaFuera';

  const primero = CAMPOS_DE_LA_ENTREVISTA.find((nombre) => errores[nombre]) ?? null;
  if (primero) return { datos: null, errores, primero };

  return {
    errores: {},
    primero: null,
    datos: {
      edad: Number(edad),
      fecha_accidente: fecha,
      hora_accidente: hora || null,
      lugar,
      direccion: direccion || null,
      telefono: telefono || null,
      tipo_declaracion: tipo,
      relato,
      placa: placa || null,
      placa_no_sabe: noSabe,
    },
  };
}

/** El paciente escrito a mano (entrevista sin censo), en el orden del formulario. */
const CAMPOS_DEL_PACIENTE = Object.freeze(['piso', 'cama', 'nombre', 'cedula']);
// Los mismos largos que la base; la cédula, como la deja el censo (sin puntos ni espacios).
const MAXIMOS_DEL_PACIENTE = Object.freeze({ piso: 80, cama: 80, nombre: 200, cedula: 20 });

function validarPaciente(campos) {
  const leidos = {};
  for (const nombre of CAMPOS_DEL_PACIENTE) {
    const valor = campos?.[nombre];
    if (valor !== undefined && typeof valor !== 'string') return { malo: true };
    leidos[nombre] = valor ?? '';
  }

  const piso = limpiarEscrito(leidos.piso);
  const cama = limpiarEscrito(leidos.cama);
  const nombre = limpiarNombre(limpiarEscrito(leidos.nombre));
  const cedula = limpiarCedula(leidos.cedula);
  if (largo(piso) > MAXIMOS_DEL_PACIENTE.piso || largo(cama) > MAXIMOS_DEL_PACIENTE.cama || largo(nombre) > MAXIMOS_DEL_PACIENTE.nombre) {
    return { malo: true };
  }

  const errores = {};
  if (!piso) errores.piso = 'faltaDato';
  if (!cama) errores.cama = 'faltaDato';
  if (!nombre) errores.nombre = 'faltaDato';
  if (!cedula) errores.cedula = 'faltaDato';
  else if (!/^[A-Z0-9]{1,20}$/.test(cedula)) errores.cedula = 'cedulaFuera';

  const primero = CAMPOS_DEL_PACIENTE.find((campo) => errores[campo]) ?? null;
  if (primero) return { datos: null, errores, primero };
  return {
    errores: {},
    primero: null,
    datos: { piso, cama, nombre, cedula, nombre_busqueda: recortar(normalizar(nombre), MAXIMOS_DEL_PACIENTE.nombre) },
  };
}

module.exports = {
  CAMPOS_DEL_PACIENTE,
  MAXIMOS_DEL_PACIENTE,
  validarPaciente,
  normalizar,
  limpiarTexto,
  limpiarNombre,
  limpiarCedula,
  leerDias,
  esCandidato,
  claveEstancia,
  recortar,
  TIPOS_DE_DECLARACION,
  CAMPOS_DE_LA_ENTREVISTA,
  MAXIMOS,
  soloNumeros,
  limpiarPlaca,
  limpiarEscrito,
  validarEntrevista,
};
