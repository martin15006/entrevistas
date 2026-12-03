'use strict';

// Lee el censo (.xlsx o el .xls del sistema) en memoria y devuelve solo los 6 datos permitidos.
// Se abre en un hilo aparte con topes: si un archivo trucado lo tumba, el servidor sigue.

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const ExcelJS = require('exceljs');
const {
  normalizar, limpiarTexto, limpiarNombre, limpiarCedula, leerDias, esCandidato, recortar,
} = require('./reglas');
const { fechaIsoDesdeCelda, desdeFechaCorta } = require('./fechas');
const { hojaDesdeXml, pareceXmlSpreadsheet, pareceXlsViejo } = require('./censo-xml');

// Tamaño máximo: 5 MB.
const TAMANO_MAXIMO = 5 * 1024 * 1024;
const FILAS_PARA_ENCABEZADOS = 10;
const LIMITE_FILAS = 10000;
const LIMITE_MEMORIA_MB = 256;
const TIEMPO_MAXIMO_MS = 15000;
const LARGO_MAXIMO = Object.freeze({ cedula: 20, nombre: 200, piso: 80, cama: 80 });

const MENSAJES = {
  NO_ES_XLSX: 'El archivo debe ser el censo en Excel (.xlsx o .xls).',
  XLS_VIEJO: 'Este .xls es de un formato viejo que no se puede leer. Ábrelo en Excel y guárdalo como .xlsx.',
  MUY_GRANDE: 'El archivo pesa más de 5 MB. El censo normal pesa mucho menos: revisa que sea el archivo correcto.',
  SIN_ENCABEZADOS: 'Este archivo no parece el censo consolidado: no encontré las columnas Piso, Cama Asignada, Identificación, Nombre, Fecha Ingreso y Días.',
};

class ErrorCenso extends Error {
  constructor(codigo) {
    super(MENSAJES[codigo]);
    this.name = 'ErrorCenso';
    this.codigo = codigo;
  }
}

// Las únicas columnas que se leen; edad, entidad, médicos, siniestro y consumo se ignoran a propósito.
const COLUMNAS = {
  piso: 'piso',
  cama: 'cama asignada',
  cedula: 'identificacion',
  nombre: 'nombre',
  fechaIngreso: 'fecha ingreso',
  dias: 'dias',
};

function pareceZip(buffer) {
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}

function valorPlano(valor) {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date || typeof valor !== 'object') return valor;
  if (Array.isArray(valor.richText)) return valor.richText.map((parte) => parte.text).join('');
  if ('result' in valor) return valorPlano(valor.result);
  if ('text' in valor) return valorPlano(valor.text);
  return '';
}

function textoPlano(valor) {
  const plano = valorPlano(valor);
  if (plano instanceof Date) {
    return Number.isNaN(plano.getTime()) ? '' : plano.toISOString();
  }
  return String(plano);
}

function buscarEncabezados(hoja) {
  const ultima = Math.min(FILAS_PARA_ENCABEZADOS, hoja.rowCount);
  for (let numero = 1; numero <= ultima; numero += 1) {
    const fila = hoja.findRow(numero);
    if (!fila) continue;
    const columnas = {};
    fila.eachCell((celda, columna) => {
      const nombre = normalizar(textoPlano(celda.value));
      for (const [clave, encabezado] of Object.entries(COLUMNAS)) {
        if (nombre === encabezado && !(clave in columnas)) columnas[clave] = columna;
      }
    });
    if (Object.keys(columnas).length === Object.keys(COLUMNAS).length) return { fila: numero, columnas };
  }
  return null;
}

function buscarFecha(hoja, filaEncabezados) {
  for (let numero = 1; numero < filaEncabezados; numero += 1) {
    const fila = hoja.findRow(numero);
    if (!fila) continue;
    let fecha = null;
    fila.eachCell((celda) => {
      const coincide = /generado el:?\s*(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(textoPlano(celda.value));
      if (coincide && !fecha) fecha = desdeFechaCorta(coincide[1]);
    });
    if (fecha) return fecha;
  }
  return null;
}

async function abrirPrimeraHoja(buffer) {
  if (pareceZip(buffer)) {
    const libro = new ExcelJS.Workbook();
    try {
      await libro.xlsx.load(buffer);
    } catch {
      throw new ErrorCenso('NO_ES_XLSX');
    }
    return libro.worksheets[0];
  }
  if (!pareceXmlSpreadsheet(buffer)) throw new ErrorCenso('NO_ES_XLSX');
  try {
    return hojaDesdeXml(buffer);
  } catch {
    throw new ErrorCenso('NO_ES_XLSX');
  }
}

/** Lee el archivo sin protecciones: solo se usa dentro del hilo aparte. */
async function analizarCenso(buffer) {
  const hoja = await abrirPrimeraHoja(buffer);
  if (hoja && hoja.rowCount > LIMITE_FILAS) throw new ErrorCenso('NO_ES_XLSX');
  const encabezados = hoja ? buscarEncabezados(hoja) : null;
  if (!encabezados) throw new ErrorCenso('SIN_ENCABEZADOS');

  const { fila: filaEncabezados, columnas } = encabezados;
  const fecha = buscarFecha(hoja, filaEncabezados);

  const filas = [];
  const saltadas = [];
  const repetidas = [];
  const vistas = new Map();

  for (let numero = filaEncabezados + 1; numero <= hoja.rowCount; numero += 1) {
    const fila = hoja.findRow(numero);
    if (!fila) continue;
    const crudo = {};
    for (const [clave, columna] of Object.entries(columnas)) crudo[clave] = valorPlano(fila.findCell(columna)?.value);

    if (Object.values(crudo).every((valor) => String(valor).trim() === '')) continue;

    const cedula = limpiarCedula(crudo.cedula);
    const dias = leerDias(crudo.dias);
    const fechaIngreso = fechaIsoDesdeCelda(crudo.fechaIngreso);

    if (!cedula) { saltadas.push({ fila: numero, motivo: 'sin cédula' }); continue; }
    // Más larga que lo que acepta la base: guardarla haría fallar el censo entero.
    if (cedula.length > LARGO_MAXIMO.cedula) { saltadas.push({ fila: numero, motivo: 'cédula no válida' }); continue; }
    if (dias === null) { saltadas.push({ fila: numero, motivo: 'días vacío o no válido' }); continue; }
    if (!fechaIngreso) { saltadas.push({ fila: numero, motivo: 'fecha de ingreso vacía o no válida' }); continue; }

    if (vistas.has(cedula)) {
      repetidas.push({ filaTomada: vistas.get(cedula), filaIgnorada: numero });
      continue;
    }
    vistas.set(cedula, numero);

    filas.push({
      fila: numero,
      piso: recortar(limpiarTexto(textoPlano(crudo.piso)), LARGO_MAXIMO.piso),
      cama: recortar(limpiarTexto(textoPlano(crudo.cama)), LARGO_MAXIMO.cama),
      cedula,
      nombre: recortar(limpiarNombre(textoPlano(crudo.nombre)), LARGO_MAXIMO.nombre),
      fechaIngreso,
      dias,
    });
  }

  return { fecha, filas, saltadas, repetidas };
}

// El hilo que abre los censos: se reutiliza porque cargar ExcelJS tarda casi 2 segundos.

const SCRIPT_DEL_HILO = path.join(__dirname, 'censo-trabajador.js');
let hiloCompartido = null;
let cola = Promise.resolve();
let siguienteId = 1;

function crearHilo({ script, limiteMemoriaMb }) {
  const hilo = new Worker(script, {
    resourceLimits: { maxOldGenerationSizeMb: limiteMemoriaMb, maxYoungGenerationSizeMb: 32 },
  });
  hilo.unref();
  // Un error del hilo nunca tumba el servidor; si se cae, el siguiente censo abre uno nuevo.
  hilo.on('error', () => {});
  hilo.on('exit', () => {
    if (hiloCompartido === hilo) hiloCompartido = null;
  });
  return hilo;
}

function usarHilo(hilo, buffer, tiempoMaximoMs, alPerderElHilo) {
  return new Promise((resolver, rechazar) => {
    const id = siguienteId;
    siguienteId += 1;
    let listo = false;

    const terminar = (accion) => {
      if (listo) return;
      listo = true;
      clearTimeout(reloj);
      hilo.off('message', alResponder);
      hilo.off('error', alCaerse);
      hilo.off('exit', alCaerse);
      hilo.unref();
      accion();
    };
    function alResponder(respuesta) {
      if (respuesta?.id !== id) return;
      terminar(() => {
        if (respuesta.ok) resolver(respuesta.censo);
        else rechazar(new ErrorCenso(respuesta.codigo in MENSAJES ? respuesta.codigo : 'NO_ES_XLSX'));
      });
    }
    function alCaerse() {
      terminar(() => {
        alPerderElHilo();
        rechazar(new ErrorCenso('NO_ES_XLSX'));
      });
    }
    const reloj = setTimeout(() => terminar(() => {
      alPerderElHilo();
      hilo.terminate();
      rechazar(new ErrorCenso('NO_ES_XLSX'));
    }), tiempoMaximoMs);

    hilo.on('message', alResponder);
    hilo.once('error', alCaerse);
    hilo.once('exit', alCaerse);
    hilo.ref();
    hilo.postMessage({ id, archivo: buffer });
  });
}

function hiloDelLector() {
  hiloCompartido ??= crearHilo({ script: SCRIPT_DEL_HILO, limiteMemoriaMb: LIMITE_MEMORIA_MB });
  return hiloCompartido;
}

function precalentarLector() {
  hiloDelLector();
}

// Las pruebas solo aceptan scripts de test/ayudantes/.
const AYUDANTES_DE_PRUEBA = path.join(__dirname, '..', 'test', 'ayudantes') + path.sep;

async function leerConTopes(buffer, { tiempoMaximoMs = TIEMPO_MAXIMO_MS, limiteMemoriaMb, trabajadorParaPruebas } = {}) {
  if (!Buffer.isBuffer(buffer)) throw new ErrorCenso('NO_ES_XLSX');
  if (buffer.length > TAMANO_MAXIMO) throw new ErrorCenso('MUY_GRANDE');
  if (pareceXlsViejo(buffer)) throw new ErrorCenso('XLS_VIEJO');
  if (!pareceZip(buffer) && !pareceXmlSpreadsheet(buffer)) throw new ErrorCenso('NO_ES_XLSX');

  if (limiteMemoriaMb !== undefined || trabajadorParaPruebas !== undefined) {
    if (trabajadorParaPruebas !== undefined && !path.resolve(trabajadorParaPruebas).startsWith(AYUDANTES_DE_PRUEBA)) {
      throw new Error('Solo se aceptan hilos de prueba de test/ayudantes/');
    }
    const hilo = crearHilo({ script: trabajadorParaPruebas ?? SCRIPT_DEL_HILO, limiteMemoriaMb: limiteMemoriaMb ?? LIMITE_MEMORIA_MB });
    try {
      return await usarHilo(hilo, buffer, tiempoMaximoMs, () => {});
    } finally {
      hilo.terminate();
    }
  }

  const turno = cola.then(() => {
    const hilo = hiloDelLector();
    return usarHilo(hilo, buffer, tiempoMaximoMs, () => {
      if (hiloCompartido === hilo) hiloCompartido = null;
    });
  });
  cola = turno.catch(() => {});
  return turno;
}

function leerCenso(buffer) {
  return leerConTopes(buffer);
}

/** Solo para las pruebas: la misma lectura con otros topes. */
function leerCensoParaPruebas(buffer, opciones) {
  return leerConTopes(buffer, opciones);
}

function resumirCenso({ filas }) {
  return { pacientes: filas.length, paraRevisar: filas.filter(esCandidato).length };
}

module.exports = {
  leerCenso,
  leerCensoParaPruebas,
  precalentarLector,
  resumirCenso,
  analizarCenso,
  pareceZip,
  ErrorCenso,
  MENSAJES,
  TAMANO_MAXIMO,
  FILAS_PARA_ENCABEZADOS,
  LIMITE_FILAS,
  LARGO_MAXIMO,
};
