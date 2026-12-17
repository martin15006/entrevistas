'use strict';

// Enmienda 23 (HU-15), paso 3: los dos Excel del día. Lo escribe Martín; esta prueba es su "examen".
// Lee el .xlsx que se genera, como lo abriría Excel. Todos los datos son inventados (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { armarExcelDelDia, nombreDelExcel } = require('../lib/excel-del-dia');

const TITULO = 'CENSO: OBSERVACION - PISO Y UCI';
const ENCABEZADOS_ENTREVISTADOS = ['Num. Cama', 'Identificación', 'Nombre del Paciente', 'Edad', 'Fecha-Accidente', 'Lugar', 'Residencia y Teléfono', 'Declaración', 'Placa'];
const ENCABEZADOS_SALIERON = ['Num. Cama', 'Servicio', 'Identificación', 'Nombre del Paciente', 'Hora', 'Lo marcó'];

const completa = {
  servicio: 'OBSERVACION', cama: '101', cedula: '1000000001', nombre: 'PACIENTE INVENTADO UNO', edad: 34,
  fecha_accidente: '2026-12-14', hora_accidente: '22:15:00', lugar: 'CALLE FALSA CON CARRERA 1',
  direccion: 'CARRERA 2 # 3-4', telefono: '3000000001', tipo_declaracion: 'C/M', relato: 'Iba en la moto y se cayó',
  placa: 'ABC12D', placa_no_sabe: false, salio_en: null, salio_por: null,
};

async function hojaDe(hoja, fecha, filas) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(await armarExcelDelDia(hoja, fecha, filas));
  assert.equal(libro.worksheets.length, 1, 'el libro trae una sola hoja');
  return libro.worksheets[0];
}

const textosDeLaFila = (hoja, numero, columnas) => Array.from({ length: columnas }, (_, i) => hoja.getRow(numero).getCell(i + 1).text);

function revisarTitulos(hoja, dia, encabezados, ultima, siguiente) {
  assert.equal(hoja.getCell('A1').text, TITULO);
  assert.equal(hoja.getCell('A2').text, dia);
  assert.deepEqual(textosDeLaFila(hoja, 3, encabezados.length), encabezados);
  // La fila 1 y la 2 van unidas de la A a la última columna, y no más allá.
  for (const fila of [1, 2]) {
    assert.equal(hoja.getCell(`${ultima}${fila}`).master.address, `A${fila}`, `la fila ${fila} va unida de A a ${ultima}`);
    assert.equal(hoja.getCell(`${siguiente}${fila}`).isMerged, false, `la fila ${fila} no se une más allá de ${ultima}`);
  }
}

test('HU-15.2 · Entrevistados: el nombre del archivo, el título, el día en letras y los 9 encabezados', async () => {
  assert.equal(nombreDelExcel('entrevistados', '2026-12-14'), 'entrevistados-2026-12-14.xlsx');
  const hoja = await hojaDe('entrevistados', '2026-12-14', [completa]);
  revisarTitulos(hoja, 'LUNES 14 DE DICIEMBRE DEL 2026', ENCABEZADOS_ENTREVISTADOS, 'I', 'J');
});

test('HU-15.2 · una fila por entrevista, desde la fila 4 y en el orden que manda la base (servicio y cama)', async () => {
  const filas = [
    { ...completa, cama: '101' },
    { ...completa, servicio: 'PISO 3', cama: '305' },
    { ...completa, servicio: 'UCI ADULTOS', cama: '2' },
  ];
  const hoja = await hojaDe('entrevistados', '2026-12-14', filas);
  assert.equal(hoja.rowCount, 6, '3 filas de títulos + 3 entrevistas');
  assert.deepEqual([4, 5, 6].map((n) => hoja.getCell(`A${n}`).text), ['101', '305', '2']);
});

test('HU-15.3 · Fecha-Accidente "DD/MM/AAAA HH:MM", Residencia "[dirección] · [teléfono]", Declaración "C/M - [relato]" y la placa', async () => {
  const peaton = { ...completa, cama: '102', tipo_declaracion: 'PEATON', relato: 'Lo atropelló un carro', placa: null, placa_no_sabe: true };
  const hoja = await hojaDe('entrevistados', '2026-12-14', [completa, peaton]);
  assert.deepEqual(textosDeLaFila(hoja, 4, 9), [
    '101', '1000000001', 'PACIENTE INVENTADO UNO', '34', '14/12/2026 22:15', 'CALLE FALSA CON CARRERA 1',
    'CARRERA 2 # 3-4 · 3000000001', 'C/M - Iba en la moto y se cayó', 'ABC12D',
  ]);
  assert.equal(hoja.getCell('H5').text, 'Peatón - Lo atropelló un carro', 'el tipo se escribe como en la pantalla');
  assert.equal(hoja.getCell('I5').text, 'No sabe');
});

test('HU-15.3 · un dato que no se llenó queda vacío (sin separadores sueltos)', async () => {
  const incompleta = {
    ...completa, edad: null, hora_accidente: null, lugar: null, direccion: null, telefono: '3000000002',
    tipo_declaracion: null, relato: null, placa: null, placa_no_sabe: false,
  };
  const sinFecha = { ...completa, cama: '103', fecha_accidente: null, hora_accidente: null, direccion: 'CARRERA 5', telefono: null, relato: null };
  const hoja = await hojaDe('entrevistados', '2026-12-14', [incompleta, sinFecha]);
  assert.deepEqual(textosDeLaFila(hoja, 4, 9), [
    '101', '1000000001', 'PACIENTE INVENTADO UNO', '', '14/12/2026', '', '3000000002', '', '',
  ]);
  assert.equal(hoja.getCell('E5').text, '');
  assert.equal(hoja.getCell('G5').text, 'CARRERA 5');
  assert.equal(hoja.getCell('H5').text, 'C/M', 'sin relato, solo el tipo');
});

test('HU-15.4 · Salieron: el nombre del archivo, los títulos, los 6 encabezados, la hora de Colombia y quién lo marcó', async () => {
  assert.equal(nombreDelExcel('salieron', '2026-12-15'), 'salieron-2026-12-15.xlsx');
  const filas = [
    { ...completa, servicio: 'PISO 4', cama: '410', estado: 'salio', salio_en: '2026-12-15T13:05:00+00:00', salio_por: 'CUENTA INVENTADA' },
    // 03:10 en Londres todavía es el 15 a las 22:10 en Colombia.
    { ...completa, servicio: 'UCI ADULTOS', cama: '3', salio_en: '2026-12-16T03:10:00+00:00', salio_por: null },
  ];
  const hoja = await hojaDe('salieron', '2026-12-15', filas);
  revisarTitulos(hoja, 'MARTES 15 DE DICIEMBRE DEL 2026', ENCABEZADOS_SALIERON, 'F', 'G');
  assert.deepEqual(textosDeLaFila(hoja, 4, 6), ['410', 'PISO 4', '1000000001', 'PACIENTE INVENTADO UNO', '08:05', 'CUENTA INVENTADA']);
  assert.deepEqual(textosDeLaFila(hoja, 5, 6), ['3', 'UCI ADULTOS', '1000000001', 'PACIENTE INVENTADO UNO', '22:10', '']);
  assert.equal(hoja.rowCount, 5);
});

test('HU-15.5 · CB-21 · un día sin entrevistas o sin salidas: solo los títulos y los encabezados', async () => {
  for (const [nombre, encabezados] of [['entrevistados', ENCABEZADOS_ENTREVISTADOS], ['salieron', ENCABEZADOS_SALIERON]]) {
    const hoja = await hojaDe(nombre, '2026-12-14', []);
    assert.equal(hoja.rowCount, 3, nombre);
    assert.equal(hoja.getCell('A1').text, TITULO, nombre);
    assert.deepEqual(textosDeLaFila(hoja, 3, encabezados.length), encabezados, nombre);
  }
});

test('HU-15.6 · listo para imprimir: horizontal, carta, ajustado al ancho; títulos en negrita y centrados; los anchos del formato', async () => {
  for (const nombre of ['entrevistados', 'salieron']) {
    const hoja = await hojaDe(nombre, '2026-12-14', [completa]);
    const pagina = hoja.pageSetup;
    assert.equal(pagina.orientation, 'landscape', `${nombre}: horizontal`);
    assert.equal(pagina.paperSize, 1, `${nombre}: carta (1 = Letter)`);
    assert.equal(pagina.fitToPage, true, `${nombre}: ajustado a la página`);
    assert.equal(pagina.fitToWidth, 1, `${nombre}: una hoja de ancho`);
    assert.equal(pagina.fitToHeight, 0, `${nombre}: las hojas de alto que hagan falta`);
    for (const fila of [1, 2, 3]) assert.equal(hoja.getCell(`A${fila}`).font?.bold, true, `${nombre}: fila ${fila} en negrita`);
    for (const fila of [1, 2, 3]) assert.equal(hoja.getCell(`A${fila}`).alignment?.horizontal, 'center', `${nombre}: fila ${fila} centrada`);
    assert.equal(hoja.getCell('B4').alignment?.wrapText, true, `${nombre}: un texto largo baja de renglón en vez de cortarse`);
  }
  const hoja = await hojaDe('entrevistados', '2026-12-14', []);
  assert.deepEqual(Array.from({ length: 9 }, (_, i) => hoja.getColumn(i + 1).width), [6.3, 13, 33.3, 6.1, 13.7, 34.3, 25.9, 37.1, 11.1]);
});

test('HU-15.6 · las tildes y la ñ llegan bien, y nada de lo guardado se vuelve una fórmula', async () => {
  const rara = { ...completa, nombre: 'MUÑOZ PEÑA JOSÉ ÁNGEL', lugar: '=HYPERLINK("http://ejemplo.test","clic")' };
  const hoja = await hojaDe('entrevistados', '2026-12-14', [rara]);
  assert.equal(hoja.getCell('C4').text, 'MUÑOZ PEÑA JOSÉ ÁNGEL');
  assert.equal(hoja.getCell('F4').type, ExcelJS.ValueType.String, 'el lugar es texto, no una fórmula');
  assert.equal(hoja.getCell('F4').value, '=HYPERLINK("http://ejemplo.test","clic")');
});
