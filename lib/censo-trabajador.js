'use strict';

// El hilo aparte donde se abren los censos: si un archivo trucado lo tumba, el servidor sigue.

const { parentPort } = require('node:worker_threads');
const { analizarCenso, pareceZip } = require('./censo');
const { revisarZip } = require('./zip-seguro');

parentPort.on('message', async ({ id, archivo }) => {
  const buffer = Buffer.from(archivo.buffer, archivo.byteOffset, archivo.byteLength);
  // Solo viaja el código del error, nunca datos del archivo.
  const fallar = (codigo) => parentPort.postMessage({ id, ok: false, codigo });

  if (pareceZip(buffer) && !revisarZip(buffer)) {
    fallar('NO_ES_XLSX');
    return;
  }
  try {
    parentPort.postMessage({ id, ok: true, censo: await analizarCenso(buffer) });
  } catch (error) {
    fallar(error && error.name === 'ErrorCenso' ? error.codigo : 'NO_ES_XLSX');
  }
});
