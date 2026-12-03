'use strict';

// Un hilo que nunca contesta: para probar el corte por tiempo.

const { parentPort, isMainThread } = require('node:worker_threads');

if (!isMainThread) parentPort.on('message', () => {});
