'use strict';

// El servidor de desarrollo se reinicia solo cuando un archivo cambia de verdad: en Windows, leerlo
// cambia su "último acceso", y node --watch lo tomaba como un cambio (2026-12-11).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tomarFoto, primerCambio } = require('../scripts/dev');

function carpetaDePrueba() {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'entrevistas-dev-'));
  fs.mkdirSync(path.join(carpeta, 'lib'));
  fs.writeFileSync(path.join(carpeta, 'lib', 'a.js'), 'uno');
  fs.writeFileSync(path.join(carpeta, '.env'), 'X=1');
  return carpeta;
}
const rutasDe = (carpeta) => [path.join(carpeta, 'lib'), path.join(carpeta, '.env'), path.join(carpeta, 'no-existe.js')];

test('base · leer un archivo (cambia solo su último acceso) no cuenta como cambio', (t) => {
  const carpeta = carpetaDePrueba();
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  const archivo = path.join(carpeta, 'lib', 'a.js');
  // Una fecha de guardado fija, en segundos enteros: así se puede volver a poner idéntica (con decimales, se redondea).
  const guardado = Math.floor(Date.now() / 1000) - 60;
  fs.utimesSync(archivo, guardado, guardado);
  const antes = tomarFoto(rutasDe(carpeta));
  fs.readFileSync(archivo);
  fs.utimesSync(archivo, guardado + 30, guardado);
  assert.notEqual(fs.statSync(archivo).atimeMs, guardado * 1000, 'el último acceso sí cambió');
  assert.equal(primerCambio(antes, tomarFoto(rutasDe(carpeta))), null);
});

test('base · guardar, crear o borrar un archivo vigilado sí es un cambio (también el .env)', (t) => {
  const carpeta = carpetaDePrueba();
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  const archivo = path.join(carpeta, 'lib', 'a.js');

  let foto = tomarFoto(rutasDe(carpeta));
  const { mtime } = fs.statSync(archivo);
  fs.utimesSync(archivo, new Date(), new Date(mtime.getTime() + 2000));
  let ahora = tomarFoto(rutasDe(carpeta));
  assert.equal(primerCambio(foto, ahora), archivo, 'la fecha de guardado cambió');

  foto = ahora;
  fs.writeFileSync(path.join(carpeta, 'lib', 'b.js'), 'nuevo');
  ahora = tomarFoto(rutasDe(carpeta));
  assert.equal(primerCambio(foto, ahora), path.join(carpeta, 'lib', 'b.js'), 'un archivo nuevo');

  foto = ahora;
  fs.rmSync(path.join(carpeta, 'lib', 'b.js'));
  ahora = tomarFoto(rutasDe(carpeta));
  assert.equal(primerCambio(foto, ahora), path.join(carpeta, 'lib', 'b.js'), 'un archivo borrado');

  foto = ahora;
  fs.writeFileSync(path.join(carpeta, '.env'), 'X=22');
  assert.equal(primerCambio(foto, tomarFoto(rutasDe(carpeta))), path.join(carpeta, '.env'), 'el .env, por su tamaño');
});

test('base · npm run dev usa este vigilante y no node --watch', () => {
  const paquete = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(paquete.scripts.dev, 'node scripts/dev.js');
});
