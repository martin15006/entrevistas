'use strict';

// Un hilo que gasta memoria sin parar: para probar que el servidor sobrevive.

const { isMainThread } = require('node:worker_threads');

if (!isMainThread) {
  const basura = [];
  for (;;) basura.push(new Array(100000).fill({ relleno: Math.random() }));
}
