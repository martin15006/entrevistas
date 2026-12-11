'use strict';

// El Excel del registro de movimientos (HU-17.2): una fila por movimiento, del más reciente al más antiguo.

const ExcelJS = require('exceljs');
const { filasDe } = require('./vista-registro');

const COLUMNAS = [
  { header: 'Fecha y hora', key: 'fechaYHora', width: 18 },
  { header: 'Quién', key: 'quien', width: 28 },
  { header: 'Rol', key: 'rol', width: 15 },
  { header: 'Qué', key: 'que', width: 30 },
  { header: 'Paciente o cuenta', key: 'sobre', width: 42 },
  { header: 'Detalle', key: 'detalle', width: 50 },
  { header: 'IP', key: 'ip', width: 18 },
];

/** Un día: registro-AAAA-MM-DD; un mes: registro-AAAA-MM; último mes o año: registro-desde-a-hasta. */
function nombreDelArchivo({ tipo, valor, desde, hasta }) {
  if (tipo === 'dia' || tipo === 'mes') return `registro-${valor}.xlsx`;
  return `registro-${desde}-a-${hasta}.xlsx`;
}

/** Devuelve el .xlsx en un Buffer. Todo va como texto: nada de lo guardado se vuelve una fórmula. */
async function armarExcelDelRegistro(filas) {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Entrevistas';
  const hoja = libro.addWorksheet('Registro', { views: [{ state: 'frozen', ySplit: 1 }] });
  hoja.columns = COLUMNAS;
  hoja.getRow(1).font = { bold: true };
  for (const f of filasDe(filas)) {
    hoja.addRow(Object.fromEntries(COLUMNAS.map(({ key }) => [key, String(f[key] ?? '')])));
  }
  return Buffer.from(await libro.xlsx.writeBuffer());
}

module.exports = { armarExcelDelRegistro, nombreDelArchivo, COLUMNAS };
