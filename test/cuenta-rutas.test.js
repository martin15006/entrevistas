'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador, SESION_FALSA } = require('./ayudantes/supabase-falso');
const { crearCuentasFalsas } = require('./ayudantes/cuentas-falsas');
const { camposObligatorios } = require('./ayudantes/obligatorios');

const LUIS = 'bbbbbbbb-0000-4000-8000-000000000001';
const ANA = 'bbbbbbbb-0000-4000-8000-000000000002';
const TOMAS = 'bbbbbbbb-0000-4000-8000-000000000003';

const ACTUAL_MAL = 'La contraseña actual no es correcta.';
const TEMPORAL = 'Tu contraseña es temporal. Cámbiala para seguir.';

const cuentas = () => [
  { id: LUIS, correo: 'luis@prueba.test', contrasena: 'clave-luis-123', perfil: { nombre: 'LUIS PRUEBA', rol: 'administrador', activo: true } },
  { id: ANA, correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  // Un administrador con la contraseña que le dio otro administrador (RN-15).
  {
    id: TOMAS,
    correo: 'tomas@prueba.test',
    contrasena: 'temporal-tomas',
    perfil: { nombre: 'TOMAS PRUEBA', rol: 'administrador', activo: true, contrasena_temporal: true },
  },
];

function preparar() {
  const falso = crearSupabaseFalso(cuentas());
  const falsas = crearCuentasFalsas(falso);
  const reloj = { ahora: Date.parse('2026-12-03T15:00:00Z') };
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeCuentas: falsas.fabrica, reloj: () => reloj.ahora });
  return { app, falso, falsas };
}

/** Entra, comprueba adónde lo manda el login y abre «Mi cuenta» (así tiene el token del formulario). */
async function entrar(base, correo, contrasena, destino = '/entrevistas') {
  const nav = crearNavegador(base);
  await nav.get('/login');
  const entrada = await nav.post('/login', { correo, contrasena });
  assert.equal(entrada.ubicacion, destino, `${correo} debería ir a ${destino}`);
  const pagina = await nav.get('/cuenta');
  assert.equal(pagina.estado, 200);
  return { nav, pagina: pagina.texto };
}

const menuDe = (html) => html.slice(html.indexOf('<nav class="navegacion"'), html.indexOf('</nav>'));
const cambiar = (nav, actual, nueva, repetida = nueva) => nav.post('/cuenta', { actual, nueva, repetida });

test('HU-03.4 · "Mi cuenta" muestra mi nombre, correo y rol, solo para leer', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const { pagina } = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    assert.ok(pagina.includes('<dt>Nombre</dt>\n          <dd>ANA PRUEBA</dd>'));
    assert.ok(pagina.includes('<dt>Correo</dt>\n          <dd>ana@prueba.test</dd>'));
    assert.ok(pagina.includes('<dt>Rol</dt>\n          <dd>Usuario</dd>'));
    assert.ok(!/<input[^>]+name="(nombre|correo|rol)"/.test(pagina), 'nombre, correo y rol no se cambian aquí');
    assert.ok(pagina.includes('<a href="/cuenta" aria-current="page">Mi cuenta</a>'));
    for (const rotulo of ['Contraseña actual', 'Contraseña nueva', 'Repite la contraseña nueva']) {
      assert.ok(pagina.includes(`<span class="campo__nombre">${rotulo}</span>`), rotulo);
    }
    assert.ok(pagina.includes('<button type="submit" class="boton">Cambiar</button>'));
    assert.ok(!pagina.includes(TEMPORAL));

    const luis = await entrar(base, 'luis@prueba.test', 'clave-luis-123');
    assert.ok(luis.pagina.includes('<dt>Rol</dt>\n          <dd>Administrador</dd>'));
  });
});

test('HU-03.1 · "Contraseña cambiada.": sigo dentro en este equipo y se cierran las otras sesiones', async () => {
  const { app, falsas } = preparar();
  await conServidor(app, async (base) => {
    const { nav } = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    const hecho = await cambiar(nav, 'clave-ana-123', 'clave-ana-nueva');
    assert.equal(hecho.estado, 303);
    assert.equal(hecho.ubicacion, '/cuenta?aviso=cambiada');
    assert.ok((await nav.get(hecho.ubicacion)).texto.includes('<p class="aviso aviso--exito" role="status" data-flotante>Contraseña cambiada.</p>'));
    // Con su propia sesión: con la llave del servidor, Supabase la sacaría también de este equipo.
    assert.deepEqual(falsas.llamadas.at(-1), { accion: 'propia', id: ANA, conservar: SESION_FALSA });
    assert.equal((await nav.get('/buscar')).estado, 200, 'en este equipo sigo dentro');

    const vieja = crearNavegador(base);
    await vieja.get('/login');
    assert.ok((await vieja.post('/login', { correo: 'ana@prueba.test', contrasena: 'clave-ana-123' })).texto.includes('Correo o contraseña incorrectos.'));
    await entrar(base, 'ana@prueba.test', 'clave-ana-nueva');
  });
});

test('HU-03.2 · contraseña actual equivocada: "La contraseña actual no es correcta." y no cambia nada', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const { nav } = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    const mal = await cambiar(nav, 'otra-clave-1', 'clave-ana-nueva');
    assert.equal(mal.estado, 403);
    assert.ok(mal.texto.includes(`<p class="aviso aviso--error" role="alert">${ACTUAL_MAL}</p>`));
    assert.ok(!mal.texto.includes('otra-clave-1') && !mal.texto.includes('clave-ana-nueva'), 'las contraseñas no vuelven a la página');
    assert.equal(falso.registro.comprobaciones.length, 1, 'la actual se comprobó con Supabase');

    // Vacía: el mismo mensaje, sin preguntarle a Supabase y sin contar como intento.
    for (let i = 0; i < 6; i++) {
      const vacia = await cambiar(nav, '', 'clave-ana-nueva');
      assert.equal(vacia.estado, 403);
      assert.ok(vacia.texto.includes(ACTUAL_MAL));
    }
    assert.equal(falso.registro.comprobaciones.length, 1, 'las vacías no llegan a Supabase');
    assert.deepEqual(falsas.llamadas.filter((l) => l.accion === 'contrasena'), []);
    await entrar(base, 'ana@prueba.test', 'clave-ana-123');
  });
});

test('HU-03.3 · las nuevas no coinciden, son cortas, largas o iguales a la actual: su mensaje y no cambia nada', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const { nav } = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    const casos = [
      [['clave-ana-123', 'clave-ana-nueva', 'clave-ana-otra'], 'Las contraseñas nuevas no coinciden.'],
      [['clave-ana-123', '1234567'], 'La contraseña debe tener al menos 8 caracteres.'],
      [['clave-ana-123', 'a'.repeat(73)], 'La contraseña puede tener hasta 72 caracteres.'],
      [['clave-ana-123', 'clave-ana-123'], 'La contraseña nueva debe ser distinta de la actual.'],
    ];
    for (const [datos, mensaje] of casos) {
      const respuesta = await cambiar(nav, ...datos);
      assert.equal(respuesta.estado, 400, mensaje);
      assert.ok(respuesta.texto.includes(`role="alert">${mensaje}</p>`), mensaje);
    }
    assert.equal(falso.registro.comprobaciones.length, 0, 'ni se le preguntó a Supabase por la actual');
    assert.deepEqual(falsas.llamadas, []);
  });
});

test('CB-30 · 5 contraseñas actuales equivocadas en 15 minutos cierran la sesión, contando las de Usuarios', async () => {
  const { app, falsas } = preparar();
  await conServidor(app, async (base) => {
    const { nav } = await entrar(base, 'luis@prueba.test', 'clave-luis-123');
    await nav.get('/usuarios');
    for (let i = 0; i < 3; i++) {
      assert.equal((await nav.post(`/usuarios/${ANA}/desactivar`, { confirmar: 'otra-clave-1' })).estado, 403);
    }
    await nav.get('/cuenta');
    assert.equal((await cambiar(nav, 'otra-clave-1', 'clave-luis-nueva')).estado, 403, 'la 4.ª');
    const quinta = await cambiar(nav, 'otra-clave-1', 'clave-luis-nueva');
    assert.equal(quinta.estado, 303);
    assert.equal(quinta.ubicacion, '/login?motivo=intentos');
    assert.ok((await nav.get(quinta.ubicacion)).texto.includes('Demasiados intentos. Vuelve a iniciar sesión.'));
    assert.equal((await nav.get('/cuenta')).ubicacion, '/login', 'la sesión quedó cerrada');
    assert.deepEqual(falsas.llamadas, [], 'no cambió nada');
  });
});

test('HU-03.5 · HU-01.2 · con la contraseña temporal solo se llega a «Mi cuenta» hasta cambiarla', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const { nav, pagina } = await entrar(base, 'tomas@prueba.test', 'temporal-tomas', '/cuenta');
    assert.ok(pagina.includes(`<p class="aviso" role="status">${TEMPORAL}</p>`));
    const menu = menuDe(pagina);
    assert.ok(!menu.includes('<a href='), 'el menú no tiene enlaces');
    // "Cerrar sesión" va junto al nombre, fuera del menú de páginas.
    const cuentaEnLaBarra = pagina.slice(pagina.indexOf('<div class="barra__cuenta">'), pagina.indexOf('</header>'));
    assert.ok(cuentaEnLaBarra.includes('TOMAS PRUEBA') && cuentaEnLaBarra.includes('Cerrar sesión'));

    for (const ruta of ['/', '/entrevistas', '/censo', '/revision', '/buscar', '/usuarios', `/usuarios/${ANA}/editar`]) {
      assert.equal((await nav.get(ruta)).ubicacion, '/cuenta', ruta);
    }
    // Otro formulario no hace nada, aunque traiga el token bueno; tampoco por JSON.
    await nav.get('/cuenta');
    const formulario = await nav.post('/usuarios/nueva', {
      nombre: 'Otra', correo: 'otra@prueba.test', rol: 'usuario', contrasena: 'temporal1', confirmar: 'temporal-tomas',
    });
    assert.equal(formulario.estado, 303);
    assert.equal(formulario.ubicacion, '/cuenta');
    const json = await nav.enviarJson(`/usuarios/${ANA}/desactivar`, { confirmar: 'temporal-tomas' });
    assert.equal(json.estado, 403);
    assert.deepEqual(JSON.parse(json.texto), { error: TEMPORAL, ir: '/cuenta' });
    assert.deepEqual(falsas.llamadas, []);
    assert.equal(falso.cuentas.find((c) => c.id === ANA).perfil.activo, true);

    const hecho = await cambiar(nav, 'temporal-tomas', 'clave-tomas-propia');
    assert.equal(hecho.ubicacion, '/cuenta?aviso=cambiada');
    const despues = (await nav.get(hecho.ubicacion)).texto;
    assert.ok(despues.includes('role="status" data-flotante>Contraseña cambiada.</p>'));
    assert.ok(!despues.includes(TEMPORAL));
    assert.ok(menuDe(despues).includes('<a href="/usuarios">Usuarios</a>'), 'el menú vuelve');
    assert.equal((await nav.get('/usuarios')).estado, 200, 'ya puede usar todo');

    await entrar(base, 'tomas@prueba.test', 'clave-tomas-propia', '/entrevistas');
  });
});

test('HU-03.5 · "Cerrar sesión" sigue sirviendo con la contraseña temporal', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const { nav } = await entrar(base, 'tomas@prueba.test', 'temporal-tomas', '/cuenta');
    const salida = await nav.post('/salir');
    assert.equal(salida.ubicacion, '/login');
    assert.equal((await nav.get('/cuenta')).ubicacion, '/login');
  });
});

test('HU-01.1 · sin sesión, "Mi cuenta" lleva a "Iniciar sesión"', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const nav = crearNavegador(base);
    assert.equal((await nav.get('/cuenta')).ubicacion, '/login');
    await nav.get('/login');
    assert.equal((await nav.post('/cuenta', { actual: 'x', nueva: 'clave-nueva-1', repetida: 'clave-nueva-1' })).ubicacion, '/login');
  });
});

test('RNF-17 · Mi cuenta: la contraseña actual, la nueva y su repetición llevan «*» y su campo dice required', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const { pagina } = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    assert.deepEqual(camposObligatorios(pagina), [
      { nombre: 'Contraseña actual', requerido: true },
      { nombre: 'Contraseña nueva', requerido: true },
      { nombre: 'Repite la contraseña nueva', requerido: true },
    ]);
  });
});

const ENLACE_EXTERNO = '<a class="navegacion__externo" href="https://asotrauma.ngrok.app/actualizar-datos/" target="_blank" rel="noopener noreferrer" aria-label="Actualización de Datos (se abre en otra pestaña)">Actualización de Datos</a>';

test('base · el enlace a «Actualización de Datos» sale en el menú, abre otra pestaña sin darle control a esa página, y no sale con la contraseña temporal', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const { pagina } = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    const menu = menuDe(pagina);
    assert.ok(menu.includes(ENLACE_EXTERNO), 'target="_blank" abre otra pestaña; noopener y noreferrer le quitan a esa página el control de esta');
    assert.ok(menu.indexOf('Mi cuenta') < menu.indexOf('Actualización de Datos'), 'va después de las páginas de la app');
    assert.equal(menu.split('target="_blank"').length - 1, 1, 'es el único enlace que abre otra pestaña');

    const temporal = await entrar(base, 'tomas@prueba.test', 'temporal-tomas', '/cuenta');
    assert.ok(!menuDe(temporal.pagina).includes('Actualización de Datos'), 'con la contraseña temporal el menú sigue sin enlaces (HU-03.5)');
  });
});

test('base · el enlace externo se ve distinto de las páginas de la app: su propio color, legible, y una flecha ↗', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = (nombre) => fs.readFileSync(path.join(__dirname, '..', 'public', 'css', nombre), 'utf8');
  const color = /--externo:\s*(#[0-9a-f]{6})\s*;/i.exec(css('base.css'))?.[1];
  assert.ok(color, 'falta --externo en base.css');
  assert.notEqual(color.toLowerCase(), '#0b6466', 'distinto del color de las demás páginas');

  // Contraste con el blanco del menú (WCAG): al menos 4.5 para texto normal.
  const luz = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  assert.ok(1.05 / (luz(color) + 0.05) >= 4.5, `el contraste de ${color} sobre blanco es bajo`);

  const componentes = css('componentes.css');
  assert.match(componentes, /\.navegacion \.navegacion__externo\s*\{[^}]*color:\s*var\(--externo\)/);
  assert.match(componentes, /\.navegacion \.navegacion__externo::after\s*\{[^}]*content:\s*"\\2197"\s*\/\s*""/, 'la flecha ↗ no la lee el lector de pantalla');
  assert.match(componentes, /\.navegacion a\.navegacion__externo:not\(\[aria-current="page"\]\):hover\s*\{[^}]*background-color:\s*var\(--externo\)/, 'al pasar el mouse, el fondo es el suyo');
});
