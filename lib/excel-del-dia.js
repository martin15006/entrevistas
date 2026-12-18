'use strict';

const ExcelJS = require('exceljs');
const { diaEnLetras, fechaCorta, horaBogota } = require('./fechas');
const { declaracion } = require('./ver');
const { MENSAJES } = require('./mensajes');

const TITULO = 'CENSO: OBSERVACION - PISO Y UCI';

const COLORES = { 1: 'FFFFFF00', 2: 'FFB4C6E7', 3: 'FFD9D9D9' };
const LINEA = { style: 'thin' };

const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor).trim());

function horaDeSalida(f) {
    const instante = new Date(f.salio_en ?? '');
    return Number.isNaN(instante.getTime()) ? '' : horaBogota(instante);
}


const HOJAS = {
    entrevistados: {
        nombre: 'ENTREVISTAS',
        columnas: [
            { titulo: 'Num. Cama', ancho: 14.44, centrada: true, valor: (f) => f.cama },
            { titulo: 'Identificación', ancho: 13, centrada: true, valor: (f) => f.cedula },
            { titulo: 'Nombre del Paciente', ancho: 33.3, valor: (f) => f.nombre },
            { titulo: 'Edad', ancho: 6.1, centrada: true, valor: (f) => f.edad },
            { titulo: 'Fecha-Accidente', ancho: 11, centrada: true, valor: (f) => fechaCorta(f.fecha_accidente) },
            { titulo: 'Hora', ancho: 7, centrada: true, valor: (f) => texto(f.hora_accidente).slice(0, 5) },
            { titulo: 'Lugar', ancho: 34.3, valor: (f) => f.lugar },
            { titulo: 'Residencia', ancho: 22, valor: (f) => f.direccion },
            { titulo: 'Teléfono', ancho: 12, centrada: true, valor: (f) => f.telefono },
            { titulo: 'Declaración', ancho: 37.1, valor: declaracion },
            { titulo: 'Placa', ancho: 11.1, centrada: true, valor: (f) => (f.placa_no_sabe === true ? MENSAJES.placaNoSabe : f.placa) },
        ],
    },

    salieron: {
        nombre: 'SALIERON',
        columnas: [
            { titulo: 'Num. Cama', ancho: 14.44, centrada: true, valor: (f) => f.cama },
            { titulo: 'Servicio', ancho: 22, valor: (f) => f.servicio },
            { titulo: 'Identificación', ancho: 14, centrada: true, valor: (f) => f.cedula },
            { titulo: 'Nombre del Paciente', ancho: 36, valor: (f) => f.nombre },
            { titulo: 'Hora', ancho: 8, centrada: true, valor: horaDeSalida },
            { titulo: 'Lo marcó', ancho: 30, valor: (f) => f.salio_por },
        ],
    },
};

const nombreDelExcel = (pestana, fecha) => `${pestana}-${fecha}.xlsx`;


async function armarExcelDelDia(pestana, fecha, filas) {
    const { nombre, columnas } = HOJAS[pestana];
    const libro = new ExcelJS.Workbook();
    libro.creator = 'Entrevistas';
    const hoja = libro.addWorksheet(nombre, {
        pageSetup: {
            orientation: 'landscape', paperSize: 1, fitToPage: true, fitToWidth: 1,
            fitToHeight: 0
        },
    });
    hoja.columns = columnas.map(({ ancho }) => ({ width: ancho }));

    hoja.addRow([TITULO]);
    hoja.addRow([diaEnLetras(fecha)]);
    hoja.addRow(columnas.map(({ titulo }) => titulo));

    const ultima = hoja.getColumn(columnas.length).letter;
    hoja.mergeCells(`A1:${ultima}1`);
    hoja.mergeCells(`A2:${ultima}2`);

    for (const numero of [1, 2, 3]) {
        for (let columna = 1; columna <= columnas.length; columna += 1) {
            const celda = hoja.getCell(numero, columna);
            celda.font = { bold: true, size: numero < 3 ? 12 : 11 };
            celda.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
            celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORES[numero] } };
        }
    }
    hoja.getRow(1).height = 24;
    hoja.getRow(2).height = 24;

    for (const f of filas) {
        const fila = hoja.addRow(columnas.map(({ valor }) => texto(valor(f)) || null));
        for (let columna = 1; columna <= columnas.length; columna += 1) {
            const horizontal = columnas[columna - 1].centrada ? 'center' : 'left';
            fila.getCell(columna).alignment = { horizontal, vertical: 'middle', wrapText: true };
        }
    }

    for (let numero = 1; numero <= hoja.rowCount; numero += 1) {
        for (let columna = 1; columna <= columnas.length; columna += 1) {
            hoja.getCell(numero, columna).border = {
                top: LINEA, left: LINEA, bottom: LINEA,
                right: LINEA
            };
        }
    }
    return Buffer.from(await libro.xlsx.writeBuffer());
}

module.exports = { armarExcelDelDia, nombreDelExcel, HOJAS };