'use strict';

// Servidor de desarrollo (npm run dev): se reinicia solo cuando un archivo vigilado se guarda, se crea o se borra.
// En Windows, node --watch también reiniciaba cuando un archivo solo se LEÍA (cambia su "último acceso").
// Aquí se compara la fecha de guardado y el tamaño, que leer no cambia.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const VIGILADOS = ['server.js', 'app.js', 'lib', 'middleware', 'routes', 'views', '.env'];

/** ruta → "fecha de guardado:tamaño" de cada archivo (recorre las carpetas). */
function tomarFoto(rutas) {
  const foto = new Map();
  const agregar = (ruta) => {
    let datos;
    try {
      datos = fs.statSync(ruta);
    } catch {
      return;
    }
    if (datos.isDirectory()) {
      for (const nombre of fs.readdirSync(ruta)) agregar(path.join(ruta, nombre));
    } else {
      foto.set(ruta, `${datos.mtimeMs}:${datos.size}`);
    }
  };
  for (const ruta of rutas) agregar(ruta);
  return foto;
}

/** El primer archivo guardado, nuevo o borrado entre dos fotos; null si nada cambió. */
function primerCambio(antes, ahora) {
  for (const [ruta, firma] of ahora) if (antes.get(ruta) !== firma) return ruta;
  for (const ruta of antes.keys()) if (!ahora.has(ruta)) return ruta;
  return null;
}

function vigilar({ rutas, cada = 500, avisar = console.log }) {
  let hijo = null;
  let reiniciando = false;
  let detenido = false;
  let foto = tomarFoto(rutas);

  const arrancar = () => {
    if (detenido) return;
    hijo = spawn(process.execPath, ['server.js'], { cwd: RAIZ, stdio: 'inherit' });
    hijo.on('exit', (codigo) => {
      hijo = null;
      if (detenido) return;
      // Un solo servidor a la vez: el nuevo arranca cuando el viejo terminó de apagarse.
      if (reiniciando) {
        reiniciando = false;
        arrancar();
      } else if (codigo) {
        avisar('El servidor se detuvo por un error. Guarda el arreglo y arranca solo.');
      }
    });
  };

  const reloj = setInterval(() => {
    const nueva = tomarFoto(rutas);
    const cambio = primerCambio(foto, nueva);
    foto = nueva;
    if (!cambio || reiniciando) return;
    avisar(`Cambió ${path.relative(RAIZ, cambio)}: reiniciando…`);
    if (!hijo) return arrancar();
    reiniciando = true;
    hijo.kill();
  }, cada);

  arrancar();

  return {
    detener() {
      detenido = true;
      clearInterval(reloj);
      if (!hijo) return Promise.resolve();
      const ultimo = hijo;
      return new Promise((listo) => {
        ultimo.once('exit', listo);
        ultimo.kill();
      });
    },
  };
}

if (require.main === module) {
  const vigilante = vigilar({ rutas: VIGILADOS.map((ruta) => path.join(RAIZ, ruta)) });
  for (const senal of ['SIGINT', 'SIGTERM']) {
    process.on(senal, () => vigilante.detener().then(() => process.exit(0)));
  }
}

module.exports = { tomarFoto, primerCambio, vigilar, VIGILADOS };
