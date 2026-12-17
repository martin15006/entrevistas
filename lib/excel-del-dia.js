'use strict';

const ExcelJS = require('exceljs');
const { diaEnLetras, fechaCorta, horaBogota } = require('./fechas');
const { declaracion } = require('./ver');
const { MENSAJES } = require('./mensajes');

const TITULO = 'CENSO: OBSERVACION - PISO Y UCI';

const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor).trim());


function fechaDelAccidente(f) {
    return [fechaCorta(f.fecha_accidente), texto(f.hora_accidente).slice(0, 5)].filter(Boolean).join(' ');
}

function horaDeSalida(f) {
    const instante = new Date(f.salio_en ?? '');
    return Number.isNaN(instante.getTime()) ? '' : horaBogota(instante);
}


const HOJAS = {
    entrevistados: {
        nombre: 'ENTREVISTAS',
        columnas: [
            { titulo: 'Num. Cama', ancho: 6.3, valor: (f) => f.cama },
            { titulo: 'Identificación', ancho: 13, valor: (f) => f.cedula },
            { titulo: 'Nombre del Paciente', ancho: 33.3, valor: (f) => f.nombre },
            { titulo: 'Edad', ancho: 6.1, valor: (f) => f.edad },
            { titulo: 'Fecha-Accidente', ancho: 13.7, valor: fechaDelAccidente },
            { titulo: 'Lugar', ancho: 34.3, valor: (f) => f.lugar },
            {
                titulo: 'Residencia y Teléfono', ancho: 25.9, valor: (f) => [texto(f.direccion),
                texto(f.telefono)].filter(Boolean).join(' · ')
            },
            { titulo: 'Declaración', ancho: 37.1, valor: declaracion },
            { titulo: 'Placa', ancho: 11.1, valor: (f) => (f.placa_no_sabe === true ? MENSAJES.placaNoSabe : f.placa) },
        ],
    },

    salieron: {
        nombre: 'SALIERON',
        columnas: [
            { titulo: 'Num. Cama', ancho: 9, valor: (f) => f.cama },
            { titulo: 'Servicio', ancho: 22, valor: (f) => f.servicio },
            { titulo: 'Identificación', ancho: 14, valor: (f) => f.cedula },
            { titulo: 'Nombre del Paciente', ancho: 36, valor: (f) => f.nombre },
            { titulo: 'Hora', ancho: 8, valor: horaDeSalida },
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
        hoja.getRow(numero).font = { bold: true };
        hoja.getRow(numero).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    }

    for (const f of filas) {
        const fila = hoja.addRow(columnas.map(({ valor }) => texto(valor(f)) || null));
        fila.alignment = { vertical: 'top', wrapText: true };
    }
    return Buffer.from(await libro.xlsx.writeBuffer());
}

module.exports = { armarExcelDelDia, nombreDelExcel, HOJAS };