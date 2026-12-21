'use strict';

// Enmienda 23 (HU-15), paso 3, con la enmienda 24 (11 columnas, líneas y colores): los dos Excel del día.
// Lo escribe Martín; esta prueba es su "examen". Lee el .xlsx que se genera, como lo abriría Excel.
// Todos los datos son inventados (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { armarExcelDelDia, nombreDelExcel } = require('../lib/excel-del-dia');

const TITULO = 'CENSO: OBSERVACION - PISO Y UCI';
const ENCABEZADOS_ENTREVISTADOS = ['Num. Cama', 'Identificación', 'Nombre del Paciente', 'Edad', 'Fecha-Accidente', 'Hora', 'Lugar', 'Residencia', 'Teléfono', 'Declaración', 'Placa'];
const ENCABEZADOS_SALIERON = ['Num. Cama', 'Servicio', 'Identificación', 'Nombre del Paciente', 'Hora', 'Lo marcó'];
const AMARILLO = 'FFFFFF00';
const AZUL_ENFASIS_1_CLARO_60 = 'FFB4C6E7';
const GRIS_CLARO = 'FFD9D9D9';

const completa = {
  servicio: 'OBSERVACION', cama: '101', cedula: '1000000001', nombre: 'PACIENTE INVENTADO UNO', edad: 34,
  fecha_accidente: '2026-12-14', hora_accidente: '22:15:00', lugar: 'CALLE FALSA CON CARRERA 1',
  direccion: 'CARRERA 2 # 3-4', telefono: '3000000001', tipo_declaracion: 'C/M', relato: 'Iba en la moto y se cayó',
  placa: 'ABC12D', placa_no_sabe: false, salio_en: null, salio_por: null,
};

async function hojaDe(pestana, fecha, filas) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(await armarExcelDelDia(pestana, fecha, filas));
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

test('HU-15.2 · Entrevistados: el nombre del archivo, el título, el día en letras y los 11 encabezados (enmienda 24)', async () => {
  assert.equal(nombreDelExcel('entrevistados', '2026-12-14'), 'entrevistados-2026-12-14.xlsx');
  const hoja = await hojaDe('entrevistados', '2026-12-14', [completa]);
  revisarTitulos(hoja, 'LUNES 14 DE DICIEMBRE DEL 2026', ENCABEZADOS_ENTREVISTADOS, 'K', 'L');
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

test('HU-15.3 · Fecha-Accidente "AAAA/MM/DD" y Hora "HH:MM" aparte; Residencia y Teléfono aparte; Declaración "C/M - [relato]" y la placa', async () => {
  const peaton = { ...completa, cama: '102', tipo_declaracion: 'PEATON', relato: 'Lo atropelló un carro', placa: null, placa_no_sabe: true };
  const hoja = await hojaDe('entrevistados', '2026-12-14', [completa, peaton]);
  assert.deepEqual(textosDeLaFila(hoja, 4, 11), [
    '101', '1000000001', 'PACIENTE INVENTADO UNO', '34', '2026/12/14', '22:15', 'CALLE FALSA CON CARRERA 1',
    'CARRERA 2 # 3-4', '3000000001', 'C/M - Iba en la moto y se cayó', 'ABC12D',
  ]);
  assert.equal(hoja.getCell('J5').text, 'Peatón - Lo atropelló un carro', 'el tipo se escribe como en la pantalla');
  assert.equal(hoja.getCell('K5').text, 'No sabe');
});

test('HU-15.3 · un dato que no se llenó queda vacío', async () => {
  const incompleta = {
    ...completa, edad: null, hora_accidente: null, lugar: null, direccion: null, telefono: '3000000002',
    tipo_declaracion: null, relato: null, placa: null, placa_no_sabe: false,
  };
  const sinFecha = { ...completa, cama: '103', fecha_accidente: null, hora_accidente: null, direccion: 'CARRERA 5', telefono: null, relato: null };
  const hoja = await hojaDe('entrevistados', '2026-12-14', [incompleta, sinFecha]);
  assert.deepEqual(textosDeLaFila(hoja, 4, 11), [
    '101', '1000000001', 'PACIENTE INVENTADO UNO', '', '2026/12/14', '', '', '', '3000000002', '', '',
  ]);
  assert.deepEqual(textosDeLaFila(hoja, 5, 11).slice(4, 10), ['', '', 'CALLE FALSA CON CARRERA 1', 'CARRERA 5', '', 'C/M']);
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

test('HU-15.6 · listo para imprimir: horizontal, carta, ajustado al ancho; títulos en negrita y centrados; los anchos', async () => {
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
  // «Num. Cama» va en 14,44 (Martín, 2026-12-18): así su título cabe en un solo renglón.
  assert.deepEqual(Array.from({ length: 11 }, (_, i) => hoja.getColumn(i + 1).width), [14.44, 13, 33.3, 6.1, 11, 7, 34.3, 22, 12, 37.1, 11.1]);
});

test('HU-15.6 · enmienda 24 · el diseño: líneas finas en todas las celdas, también las vacías; título amarillo, día azul y encabezados grises', async () => {
  const conVacios = { ...completa, cama: '102', lugar: null, placa: null, placa_no_sabe: false };
  for (const [nombre, columnas] of [['entrevistados', 11], ['salieron', 6]]) {
    const hoja = await hojaDe(nombre, '2026-12-14', [completa, conVacios]);
    for (let fila = 1; fila <= 5; fila += 1) {
      for (let columna = 1; columna <= columnas; columna += 1) {
        const celda = hoja.getCell(fila, columna);
        for (const lado of ['top', 'left', 'bottom', 'right']) {
          assert.equal(celda.border?.[lado]?.style, 'thin', `${nombre}: la celda ${celda.address} lleva línea fina (${lado})`);
        }
      }
    }
    assert.equal(hoja.getCell(1, columnas + 1).border?.top, undefined, `${nombre}: no hay líneas fuera de la tabla`);
    assert.equal(hoja.getCell('A1').fill?.fgColor?.argb, AMARILLO, `${nombre}: el título, amarillo`);
    assert.equal(hoja.getCell('A2').fill?.fgColor?.argb, AZUL_ENFASIS_1_CLARO_60, `${nombre}: el día, «Azul, Énfasis 1, claro 60 %»`);
    for (let columna = 1; columna <= columnas; columna += 1) {
      const celda = hoja.getCell(3, columna);
      assert.equal(celda.fill?.pattern, 'solid', `${nombre}: ${celda.address} con fondo`);
      assert.equal(celda.fill?.fgColor?.argb, GRIS_CLARO, `${nombre}: el encabezado ${celda.address}, gris claro`);
    }
    assert.equal(hoja.getCell('A4').fill?.fgColor, undefined, `${nombre}: las filas de datos van sin color`);
    // Enmienda 25: el color se pinta celda por celda; si se pinta la fila entera, sigue hasta el final de la hoja.
    for (const fila of [1, 2, 3]) {
      assert.equal(hoja.getCell(fila, columnas + 1).fill?.fgColor, undefined, `${nombre}: el color de la fila ${fila} no pasa de la tabla`);
    }
  }
});

test('HU-15.6 · enmienda 25 · título y día más altos y con letra 12; las columnas cortas centradas, las demás a la izquierda, todas al medio', async () => {
  const salio = { ...completa, salio_en: '2026-12-15T13:05:00+00:00', salio_por: 'CUENTA INVENTADA' };
  // Identificación se sumó a las centradas después de firmar ("Sí, la quiero centrada", 2026-12-17).
  for (const [nombre, columnas, centradas] of [['entrevistados', 11, [1, 2, 4, 5, 6, 9, 11]], ['salieron', 6, [1, 3, 5]]]) {
    const hoja = await hojaDe(nombre, '2026-12-14', [salio]);
    for (const fila of [1, 2]) {
      assert.equal(hoja.getRow(fila).height, 24, `${nombre}: la fila ${fila} es más alta`);
      assert.equal(hoja.getCell(fila, 1).font?.size, 12, `${nombre}: la fila ${fila} lleva letra 12`);
      assert.equal(hoja.getCell(fila, 1).font?.bold, true, `${nombre}: la fila ${fila} sigue en negrita`);
    }
    for (let columna = 1; columna <= columnas; columna += 1) {
      const celda = hoja.getCell(4, columna);
      const { horizontal, vertical, wrapText } = celda.alignment ?? {};
      assert.equal(vertical, 'middle', `${nombre}: ${celda.address} centrada en vertical`);
      assert.equal(wrapText, true, `${nombre}: ${celda.address} baja de renglón si no cabe`);
      if (centradas.includes(columna)) assert.equal(horizontal, 'center', `${nombre}: ${celda.address} centrada en horizontal`);
      else assert.notEqual(horizontal, 'center', `${nombre}: ${celda.address} a la izquierda`);
    }
  }
});

test('HU-15.6 · las tildes y la ñ llegan bien, y nada de lo guardado se vuelve una fórmula', async () => {
  const rara = { ...completa, nombre: 'MUÑOZ PEÑA JOSÉ ÁNGEL', lugar: '=HYPERLINK("http://ejemplo.test","clic")' };
  const hoja = await hojaDe('entrevistados', '2026-12-14', [rara]);
  assert.equal(hoja.getCell('C4').text, 'MUÑOZ PEÑA JOSÉ ÁNGEL');
  assert.equal(hoja.getCell('G4').type, ExcelJS.ValueType.String, 'el lugar es texto, no una fórmula');
  assert.equal(hoja.getCell('G4').value, '=HYPERLINK("http://ejemplo.test","clic")');
});
