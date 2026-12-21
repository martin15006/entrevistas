'use strict';

// Fechas y horas en hora de Colombia, aunque el servidor esté en otra zona.

const ZONA = 'America/Bogota';

const DIAS = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
const MESES = [
  'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
  'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE',
];

const formatoBogota = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function partesBogota(instante = new Date()) {
  const partes = {};
  for (const { type, value } of formatoBogota.formatToParts(instante)) partes[type] = value;
  return { anio: partes.year, mes: partes.month, dia: partes.day, hora: partes.hour, minuto: partes.minute };
}

function hoyBogota(instante = new Date()) {
  const p = partesBogota(instante);
  return `${p.anio}-${p.mes}-${p.dia}`;
}

function horaBogota(instante = new Date()) {
  const p = partesBogota(instante);
  return `${p.hora}:${p.minuto}`;
}

function esFechaIso(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const [anio, mes, dia] = texto.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

function esInstante(texto) {
  return typeof texto === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(texto);
}

function desdeFechaCorta(texto) {
  const coincide = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(String(texto ?? ''));
  if (!coincide) return null;
  const iso = `${coincide[3]}-${coincide[2].padStart(2, '0')}-${coincide[1].padStart(2, '0')}`;
  return esFechaIso(iso) ? iso : null;
}

/** "2026-11-06" → "2026/11/06": cómo se ve toda fecha en la app, año primero (enmienda 32). */
function fechaCorta(iso) {
  if (!esFechaIso(iso)) return '';
  return iso.replaceAll('-', '/');
}

function fechaYHora(instante) {
  const fecha = new Date(instante ?? '');
  if (instante === null || instante === undefined || Number.isNaN(fecha.getTime())) return '';
  return `${fechaCorta(hoyBogota(fecha))} ${horaBogota(fecha)}`;
}

function diaEnLetras(iso) {
  if (!esFechaIso(iso)) return '';
  const [anio, mes, dia] = iso.split('-').map(Number);
  const diaSemana = new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay();
  return `${DIAS[diaSemana]} ${dia} DE ${MESES[mes - 1]} DEL ${anio}`;
}

/** "2026-12" (mes válido). */
const esMesIso = (texto) => typeof texto === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(texto);

/** "2026-12" → "Diciembre de 2026". */
function mesEnLetras(mesIso) {
  if (!esMesIso(mesIso)) return '';
  const [anio, mes] = mesIso.split('-').map(Number);
  const nombre = MESES[mes - 1];
  return `${nombre[0]}${nombre.slice(1).toLowerCase()} de ${anio}`;
}

/** El primer y el último día de un mes: "2026-02" → ["2026-02-01", "2026-02-28"]. */
function limitesDelMes(mesIso) {
  if (!esMesIso(mesIso)) return null;
  const [anio, mes] = mesIso.split('-').map(Number);
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return [`${mesIso}-01`, `${mesIso}-${String(ultimo).padStart(2, '0')}`];
}

/** Suma días a una fecha "AAAA-MM-DD" (sin zonas: cuenta días del calendario). */
function sumarDias(iso, dias) {
  const [anio, mes, dia] = iso.split('-').map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia + dias)).toISOString().slice(0, 10);
}

function fechaIsoDesdeCelda(valor) {
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return null;
    // Excel guarda las fechas sin zona; ExcelJS las entrega a medianoche UTC.
    const iso = valor.toISOString().slice(0, 10);
    return esFechaIso(iso) ? iso : null;
  }
  const texto = String(valor ?? '').trim();
  if (esFechaIso(texto)) return texto;
  return desdeFechaCorta(texto);
}

/**
 * "2026/12/18" (también "2026/1/5") → "2026-12-18". Da null si no existe o está en otro orden.
 * Vale también con «-» ("2026-12-18"), porque el teclado numérico del celular no trae la «/» (enmienda 32); se pueden mezclar.
 */
function leerDiaEscrito(texto) {
  if (typeof texto !== 'string') return null;
  const coincide = /^\s*(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s*$/.exec(texto);
  if (!coincide) return null;
  const iso = `${coincide[1]}-${coincide[2].padStart(2, '0')}-${coincide[3].padStart(2, '0')}`;
  return esFechaIso(iso) ? iso : null;
}

/** "2026-12-18" → "2026/12/18": lo mismo que fechaCorta; se usa para el ejemplo del campo del día. */
const diaEscrito = fechaCorta;

/** El día escrito a mano o el que ya viaja en la dirección: "2026/12/18" y "2026-12-18" se leen igual (la «-» vale como la «/»). */
const leerDia = leerDiaEscrito;

module.exports = {
  ZONA,
  partesBogota,
  hoyBogota,
  horaBogota,
  esFechaIso,
  esInstante,
  desdeFechaCorta,
  fechaCorta,
  fechaYHora,
  diaEnLetras,
  esMesIso,
  mesEnLetras,
  limitesDelMes,
  sumarDias,
  fechaIsoDesdeCelda,
  leerDiaEscrito,
  diaEscrito,
  leerDia,
};
