'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { armarEntrevistas } = require('../lib/entrevistas');

const VISTAS = path.join(__dirname, '..', 'views');
const render = (vista, datos) => ejs.renderFile(path.join(VISTAS, vista), datos);

function todasLasVistas(carpeta = VISTAS) {
  return fs.readdirSync(carpeta, { withFileTypes: true }).flatMap((entrada) => {
    const ruta = path.join(carpeta, entrada.name);
    if (entrada.isDirectory()) return todasLasVistas(ruta);
    return entrada.name.endsWith('.ejs') ? [ruta] : [];
  });
}

test('CL-03 · HU-02.11 · el usuario normal no ve "Usuarios" en el menú; el administrador sí', async () => {
  const vista = armarEntrevistas(null, { hoy: '2026-11-12', ahora: Date.now() });
  const usuario = await render('entrevistas.ejs', { cuenta: { nombre: 'ANA PRUEBA', rol: 'usuario' }, csrf: 't', vista });
  assert.ok(usuario.includes('href="/entrevistas"'));
  assert.ok(!usuario.includes('/usuarios'));
  assert.ok(!usuario.includes('Usuarios'));

  const admin = await render('entrevistas.ejs', { cuenta: { nombre: 'LUIS PRUEBA', rol: 'administrador' }, csrf: 't', vista });
  assert.ok(admin.includes('href="/usuarios"'));
});

test('base · sin sesión no aparece el menú', async () => {
  const html = await render('login.ejs', { cuenta: null, csrf: 't' });
  assert.ok(!html.includes('Cerrar sesión'));
  assert.ok(!html.includes('href="/entrevistas"'));
  assert.ok(!html.includes('popovertarget'), 'ni el botón "Menú"');
  assert.ok(!html.includes('class="con-menu"'), 'ni el menú a la izquierda');
});

test('base · enmienda 16 · el botón "Menú" abre el panel con popover, sin JavaScript', async () => {
  const vista = armarEntrevistas(null, { hoy: '2026-11-12', ahora: Date.now() });
  const html = await render('entrevistas.ejs', { cuenta: { nombre: 'ANA PRUEBA', rol: 'usuario' }, csrf: 't', vista });
  assert.ok(html.includes('<body data-csrf="t" class="con-menu">'));
  assert.match(html, /<button type="button" class="barra__abrir" popovertarget="menu-principal">/);
  assert.match(html, /popovertarget="menu-principal" popovertargetaction="hide" aria-label="Cerrar menú"/);

  const panel = html.slice(html.indexOf('<div id="menu-principal" class="menu" popover>'), html.indexOf('</header>'));
  assert.ok(panel.includes('<nav class="navegacion" aria-label="Principal">'), 'los enlaces van dentro del panel');
  assert.ok(panel.includes('ANA PRUEBA') && panel.includes('Cerrar sesión'), 'el nombre y "Cerrar sesión" también');
});

test('base · enmienda 17 · cada módulo va dentro de una caja', () => {
  for (const vista of ['entrevistas', 'censo', 'revision', 'buscar', 'usuarios', 'cuenta', 'entrevista', 'entrevista-ver']) {
    const texto = fs.readFileSync(path.join(VISTAS, `${vista}.ejs`), 'utf8');
    assert.match(texto, /<section [^>]*class="[^"]*\bcaja"/, `${vista}.ejs: la sección principal no tiene la caja`);
  }
});

test('base · enmienda 19 · los avisos de éxito del servidor flotan arriba y se van solos; los de error no', () => {
  let conAviso = 0;
  for (const ruta of todasLasVistas()) {
    const texto = fs.readFileSync(ruta, 'utf8');
    if (!texto.includes('data-flotante')) continue;
    conAviso += 1;
    const nombre = path.relative(VISTAS, ruta);
    assert.ok(texto.includes("'/js/avisos.js'"), `${nombre}: carga avisos.js`);
    assert.doesNotMatch(texto, /aviso--error[^>]*data-flotante/, `${nombre}: un error no se va solo`);
  }
  assert.equal(conAviso, 3, 'Entrevistas, Usuarios y Mi cuenta');

  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'componentes.css'), 'utf8');
  // La regla principal, al principio de la línea (no la del computador, que solo la corre).
  const flotante = /^\.aviso--flotante \{[^}]*\}/m.exec(css)?.[0] ?? '';
  assert.match(flotante, /\btop: /, 'arriba');
  assert.doesNotMatch(flotante, /\bbottom: /, 'ya no abajo');
});

test('CL-05 · lo que se muestra sale escapado (no se puede meter código en la página)', async () => {
  const html = await render('error.ejs', { mensaje: '<script>alert(1)</script>', csrf: '"><img src=x onerror=alert(1)>' });
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(!html.includes('<img src=x'));
});

test('CL-05 · las vistas no usan la etiqueta sin escapar salvo para include, ni código ni estilos en línea', () => {
  const vistas = todasLasVistas();
  assert.ok(vistas.length >= 4);
  for (const ruta of vistas) {
    const texto = fs.readFileSync(ruta, 'utf8');
    const nombre = path.relative(VISTAS, ruta);
    for (const coincidencia of texto.matchAll(/<%-\s*([^%]*)/g)) {
      assert.match(coincidencia[1], /^include\(/, `${nombre}: <%- solo para include`);
    }
    assert.doesNotMatch(texto, /<script(?![^>]*\ssrc=)[^>]*>/, `${nombre}: <script> en línea`);
    assert.doesNotMatch(texto, /\sstyle\s*=/, `${nombre}: style="" en línea`);
    assert.doesNotMatch(texto, /\son[a-z]+\s*=/, `${nombre}: atributo on…= en línea`);
  }
});

test('CL-07 · las páginas dicen su idioma y se adaptan al ancho del celular', async () => {
  const html = await render('login.ejs', { cuenta: null, csrf: 't' });
  assert.ok(html.includes('<html lang="es">'));
  assert.ok(html.includes('<meta name="viewport" content="width=device-width, initial-scale=1">'));
});
