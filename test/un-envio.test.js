'use strict';

// public/js/un-envio.js corre en el navegador: aquí se corre con un document de mentira.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODIGO = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'un-envio.js'), 'utf8');

function cargar() {
  const oyentes = {};
  const pendientes = [];
  const formularios = [];

  class HTMLFormElement {
    constructor({ marcado = true } = {}) {
      this.dataset = {};
      this.atributos = new Map(marcado ? [['data-un-envio', '']] : []);
      this.boton = { disabled: false };
      formularios.push(this);
    }
    hasAttribute(nombre) { return this.atributos.has(nombre); }
    getAttribute(nombre) { return this.atributos.get(nombre) ?? null; }
    setAttribute(nombre, valor) { this.atributos.set(nombre, String(valor)); }
    removeAttribute(nombre) { this.atributos.delete(nombre); }
    querySelectorAll() { return [this.boton]; }
  }

  vm.runInNewContext(CODIGO, {
    HTMLFormElement,
    document: {
      addEventListener: (tipo, oyente) => { oyentes[tipo] = oyente; },
      querySelectorAll: () => formularios.filter((f) => f.dataset.enviando === 'si'),
    },
    window: { addEventListener: (tipo, oyente) => { oyentes[`window:${tipo}`] = oyente; } },
    setTimeout: (tarea) => pendientes.push(tarea),
  });

  /** Un envío: primero este script, después los demás (otroLoDetiene simula la pregunta de salir sin guardar). */
  const enviar = (formulario, { otroLoDetiene = false } = {}) => {
    const evento = { target: formulario, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    oyentes.submit(evento);
    if (otroLoDetiene) evento.preventDefault();
    while (pendientes.length) pendientes.shift()();
    return { salio: !evento.defaultPrevented };
  };
  const volverConAtras = () => oyentes['window:pageshow']({ persisted: true });
  return { enviar, volverConAtras, HTMLFormElement };
}

test('HU-01.1 · HU-01.5 · "Entrar" y "Cerrar sesión" se mandan una sola vez: el segundo clic no hace nada', () => {
  const { enviar, HTMLFormElement } = cargar();
  const formulario = new HTMLFormElement();
  assert.equal(enviar(formulario).salio, true, 'el primero sale');
  assert.equal(formulario.boton.disabled, true, 'y el botón queda bloqueado');
  assert.equal(formulario.getAttribute('aria-busy'), 'true');
  assert.equal(enviar(formulario).salio, false, 'el segundo (otro clic o Enter) no sale');
  assert.equal(enviar(formulario).salio, false, 'ni el tercero');
});

test('base · si otro script detuvo el envío (la pregunta de salir sin guardar), el formulario no queda bloqueado', () => {
  const { enviar, HTMLFormElement } = cargar();
  const formulario = new HTMLFormElement();
  assert.equal(enviar(formulario, { otroLoDetiene: true }).salio, false);
  assert.equal(formulario.boton.disabled, false, 'se puede volver a tocar');
  assert.equal(enviar(formulario).salio, true, 'y la siguiente vez sale');
});

test('base · un formulario sin la marca no se toca, y al volver con "atrás" se desbloquea', () => {
  const { enviar, volverConAtras, HTMLFormElement } = cargar();
  const otro = new HTMLFormElement({ marcado: false });
  enviar(otro);
  assert.equal(enviar(otro).salio, true, 'sin data-un-envio se manda las veces que sea');
  assert.equal(otro.boton.disabled, false);

  const formulario = new HTMLFormElement();
  enviar(formulario);
  volverConAtras();
  assert.equal(formulario.boton.disabled, false, 'el navegador puede mostrar la página guardada con el botón bloqueado');
  assert.equal(enviar(formulario).salio, true);
});
