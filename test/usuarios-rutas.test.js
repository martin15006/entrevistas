'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador, SESION_FALSA } = require('./ayudantes/supabase-falso');
const { crearCuentasFalsas } = require('./ayudantes/cuentas-falsas');
const { camposObligatorios } = require('./ayudantes/obligatorios');

const LUIS = 'aaaaaaaa-0000-4000-8000-000000000001';
const ANA = 'aaaaaaaa-0000-4000-8000-000000000002';
const EVA = 'aaaaaaaa-0000-4000-8000-000000000003';
const BETO = 'aaaaaaaa-0000-4000-8000-000000000004';

const SIN_PERMISO = 'No tienes permiso para ver esta página.';
const MAL_CONFIRMADA = 'Tu contraseña no es correcta. No se hizo ningún cambio.';

const cuentas = () => [
  { id: LUIS, correo: 'luis@prueba.test', contrasena: 'clave-luis-123', perfil: { nombre: 'LUIS PRUEBA', rol: 'administrador', activo: true } },
  { id: ANA, correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: EVA, correo: 'eva@prueba.test', contrasena: 'clave-eva-123', perfil: { nombre: 'EVA PRUEBA', rol: 'usuario', activo: false } },
  { id: BETO, correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
];

function preparar(lista = cuentas()) {
  const falso = crearSupabaseFalso(lista);
  const falsas = crearCuentasFalsas(falso);
  // Beto ya hizo algo en la base: no se puede borrar.
  falsas.actividad.add(BETO);
  const reloj = { ahora: Date.parse('2026-12-03T15:00:00Z') };
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeCuentas: falsas.fabrica, reloj: () => reloj.ahora });
  return { app, falso, falsas, reloj };
}

async function intentarEntrar(base, correo, contrasena) {
  const nav = crearNavegador(base);
  await nav.get('/login');
  return nav.post('/login', { correo, contrasena });
}

/** Entra y abre una página, para tener el token anti-falsificación de la sesión nueva. */
async function entrar(base, correo, contrasena, pagina = '/usuarios') {
  const nav = crearNavegador(base);
  await nav.get('/login');
  const entrada = await nav.post('/login', { correo, contrasena });
  assert.equal(entrada.ubicacion, '/entrevistas', `${correo} debería entrar`);
  await nav.get(pagina);
  return nav;
}
const comoLuis = (base) => entrar(base, 'luis@prueba.test', 'clave-luis-123');
const perfilDe = (falso, id) => falso.cuentas.find((c) => c.id === id)?.perfil ?? null;
const filaDe = (html, nombre) => {
  // Sin cerrar la celda: en la fila propia, después del nombre viene "(tú)".
  const inicio = html.indexOf(`<td class="usuarios__nombre">${nombre}`);
  assert.ok(inicio >= 0, `falta la fila de ${nombre}`);
  return html.slice(inicio, html.indexOf('</tr>', inicio));
};
const celda = (titulo, valor) => `<td class="usuarios__dato" data-titulo="${titulo}">${valor}</td>`;

test('enmienda 18 · mi cuenta va primero, con "(tú)", y las demás siguen por nombre', async () => {
  const TU = ' <span class="usuarios__tu">(tú)</span></td>';
  const nombres = (html) => [...html.matchAll(/<td class="usuarios__nombre">([^<]*)/g)].map((m) => m[1].trim());
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const lista = (await luis.get('/usuarios')).texto;
    assert.deepEqual(nombres(lista), ['LUIS PRUEBA', 'ANA PRUEBA', 'BETO PRUEBA', 'EVA PRUEBA']);
    assert.ok(lista.includes(`<td class="usuarios__nombre">LUIS PRUEBA${TU}`));
    assert.equal(lista.split('(tú)').length - 1, 1, '"(tú)" solo en la fila propia');
  });

  // Si entra otra cuenta de administrador, la primera es la de ella.
  const conAnaAdmin = cuentas().map((c) => (c.id === ANA ? { ...c, perfil: { ...c.perfil, rol: 'administrador' } } : c));
  const otra = preparar(conAnaAdmin);
  await conServidor(otra.app, async (base) => {
    const ana = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    const lista = (await ana.get('/usuarios')).texto;
    assert.deepEqual(nombres(lista), ['ANA PRUEBA', 'BETO PRUEBA', 'EVA PRUEBA', 'LUIS PRUEBA']);
    assert.ok(lista.includes(`<td class="usuarios__nombre">ANA PRUEBA${TU}`));
    assert.equal(lista.split('(tú)').length - 1, 1, '"(tú)" solo en la fila propia');
  });
});

test('HU-02.1 · el admin ve cada cuenta con nombre, correo, rol y estado', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const pagina = await luis.get('/usuarios');
    assert.equal(pagina.estado, 200);
    const eva = filaDe(pagina.texto, 'EVA PRUEBA');
    assert.ok(eva.includes('<td class="usuarios__correo">eva@prueba.test</td>'));
    assert.ok(eva.includes(celda('Rol', 'Usuario')) && eva.includes(celda('Estado', 'Desactivada')));
    const luisFila = filaDe(pagina.texto, 'LUIS PRUEBA');
    assert.ok(luisFila.includes(celda('Rol', 'Administrador')) && luisFila.includes(celda('Estado', 'Activa')));
    // Enmienda 17: una tabla con una columna por dato y por acción.
    for (const columna of ['Nombre', 'Correo', 'Rol', 'Estado', 'Editar', 'Contraseña', 'Activar o desactivar', 'Borrar']) {
      assert.ok(pagina.texto.includes(`<th scope="col">${columna}</th>`), `falta la columna ${columna}`);
    }
    // La propia no se desactiva ni se borra: esas dos casillas quedan vacías, pero están, para no correr las columnas.
    assert.equal(luisFila.split('<td class="usuarios__accion">').length - 1, 4);
    assert.equal(luisFila.split('<td class="usuarios__accion"></td>').length - 1, 2);
    assert.ok(pagina.texto.includes('<a class="boton" href="/usuarios/nueva" aria-label="Crear cuenta" data-modal'));
    assert.ok(pagina.texto.includes('data-etiqueta="Contraseña temporal" data-nombre="" data-rol="usuario">Crear cuenta</a>'));
    assert.equal(pagina.cabeceras.get('cache-control'), 'no-store', 'los correos no quedan en la caché');
  });
});

/** Los datos con que un botón de la fila abre el modal. */
function datosDelModal(fila, accion) {
  const enlace = new RegExp(`<a [^>]*href="/usuarios/[^/"]+/${accion}"[^>]*>`).exec(fila)?.[0];
  assert.ok(enlace, `falta el botón ${accion}`);
  return Object.fromEntries([...enlace.matchAll(/data-(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
}

test('HU-02.3 · HU-02.5 · HU-02.9 · enmienda 12: "Crear cuenta", "Editar" y "Restablecer contraseña" abren un modal con sus campos', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const lista = (await luis.get('/usuarios')).texto;
    const crear = /<a class="boton" href="\/usuarios\/nueva"[^>]*>/.exec(lista)[0];
    assert.ok(crear.includes('data-titulo="Crear cuenta"') && crear.includes('data-boton="Crear"'));
    assert.ok(crear.includes('data-campos="nombre correo rol contrasena"'));

    const ana = filaDe(lista, 'ANA PRUEBA');
    assert.deepEqual(datosDelModal(ana, 'editar'), {
      titulo: 'Editar · ANA PRUEBA', pregunta: '', boton: 'Guardar cambios', campos: 'nombre rol', etiqueta: '', nombre: 'ANA PRUEBA', rol: 'usuario',
    });
    assert.deepEqual(datosDelModal(ana, 'contrasena'), {
      titulo: 'Restablecer contraseña · ANA PRUEBA', pregunta: '', boton: 'Cambiar contraseña', campos: 'contrasena',
      etiqueta: 'Contraseña temporal nueva', nombre: 'ANA PRUEBA', rol: 'usuario',
    });
    assert.equal(datosDelModal(ana, 'desactivar').campos, '', 'desactivar solo pide la contraseña');
    assert.equal(datosDelModal(filaDe(lista, 'LUIS PRUEBA'), 'editar').rol, 'administrador');

    const modal = lista.slice(lista.indexOf('<dialog id="modal-cuenta"'), lista.indexOf('</dialog>'));
    for (const campo of ['nombre', 'correo', 'rol', 'contrasena']) assert.ok(modal.includes(`data-campo="${campo}"`), campo);
    assert.ok(lista.includes('<script src="/js/usuarios.js" defer></script>'));
  });
});

test('HU-02.3 · HU-02.9 · enmienda 13: la contraseña temporal trae "Generar"; sin JavaScript se escribe a mano', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const lista = (await luis.get('/usuarios')).texto;
    const modal = lista.slice(lista.indexOf('<dialog id="modal-cuenta"'), lista.indexOf('</dialog>'));
    const campo = modal.indexOf('data-campo="contrasena"');
    const generar = modal.indexOf(
      '<button type="button" id="modal-cuenta-generar" class="boton boton--secundario" aria-controls="modal-cuenta-contrasena">Generar</button>');
    assert.ok(campo >= 0 && generar > campo && generar < modal.indexOf('name="confirmar"'), '"Generar" va junto a la contraseña temporal');
    assert.ok(modal.includes('<label class="campo__nombre" id="modal-cuenta-etiqueta" for="modal-cuenta-contrasena">'));
    assert.ok(modal.includes('<input type="password" id="modal-cuenta-contrasena" name="contrasena"'), 'tapada hasta que se genera');

    const generador = lista.indexOf('<script src="/js/contrasena-al-azar.js" defer></script>');
    assert.ok(generador >= 0 && generador < lista.indexOf('<script src="/js/usuarios.js" defer></script>'), 'el generador carga antes que el modal');

    for (const pagina of ['/usuarios/nueva', `/usuarios/${ANA}/contrasena`]) {
      const sinJs = await luis.get(pagina);
      assert.equal(sinJs.estado, 200, pagina);
      assert.ok(sinJs.texto.includes('name="contrasena"'), pagina);
      assert.ok(!sinJs.texto.includes('Generar') && !sinJs.texto.includes('/js/contrasena-al-azar.js'), `${pagina} no trae "Generar"`);
    }
  });
});

test('HU-02.11 · el usuario no ve "Usuarios" y, si abre sus direcciones o envía sus formularios, no cambia nada', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const ana = await entrar(base, 'ana@prueba.test', 'clave-ana-123');
    for (const ruta of ['/usuarios', '/usuarios/nueva', `/usuarios/${BETO}/editar`, `/usuarios/${BETO}/desactivar`]) {
      const pagina = await ana.get(ruta);
      assert.equal(pagina.estado, 403, ruta);
      assert.ok(pagina.texto.includes(SIN_PERMISO), ruta);
      assert.ok(!pagina.texto.includes('href="/usuarios"'), `${ruta}: el menú no muestra Usuarios`);
    }
    const envios = [
      ['/usuarios/nueva', { nombre: 'X', correo: 'x@prueba.test', rol: 'administrador', contrasena: 'temporal1', confirmar: 'clave-ana-123' }],
      [`/usuarios/${BETO}/desactivar`, { confirmar: 'clave-ana-123' }],
      [`/usuarios/${LUIS}/editar`, { nombre: 'ANA JEFA', rol: 'usuario', confirmar: 'clave-ana-123' }],
      [`/usuarios/${BETO}/contrasena`, { contrasena: 'temporal1', confirmar: 'clave-ana-123' }],
      [`/usuarios/${EVA}/borrar`, { confirmar: 'clave-ana-123' }],
    ];
    for (const [ruta, campos] of envios) {
      const respuesta = await ana.post(ruta, campos);
      assert.equal(respuesta.estado, 403, ruta);
      assert.ok(respuesta.texto.includes(SIN_PERMISO), ruta);
    }
    assert.deepEqual(falsas.llamadas, [], 'no llegó nada a la base');
    assert.deepEqual(falso.registro.comprobaciones, [], 'ni se le preguntó su contraseña a Supabase');
    assert.equal(falso.cuentas.length, 4);
  });
});

test('HU-02.2 · toda acción pide "Escribe tu contraseña para confirmar": en el modal, y sin JavaScript en su página', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const lista = (await luis.get('/usuarios')).texto;
    const modal = lista.slice(lista.indexOf('<dialog id="modal-cuenta"'), lista.indexOf('</dialog>'));
    assert.ok(modal.includes('<span class="campo__nombre">Escribe tu contraseña para confirmar</span>\n          <input type="password" name="confirmar"'));
    const paginas = {
      nueva: 'Crear', [`${ANA}/editar`]: 'Guardar cambios', [`${ANA}/contrasena`]: 'Cambiar contraseña',
      [`${ANA}/desactivar`]: 'Confirmar', [`${EVA}/reactivar`]: 'Confirmar', [`${EVA}/borrar`]: 'Confirmar',
    };
    for (const [tipo, boton] of Object.entries(paginas)) {
      const t = (await luis.get(`/usuarios/${tipo}`)).texto;
      assert.ok(t.includes('<span class="campo__nombre">Escribe tu contraseña para confirmar</span>'), tipo);
      assert.ok(t.includes(`<button type="submit" class="boton">${boton}</button>`), tipo);
      // Sin el modal: solo el script que está en todas las páginas (un-envio.js, por "Cerrar sesión").
      assert.ok(!t.includes('/js/usuarios.js') && !t.includes('/js/contrasena-al-azar.js'), `${tipo}: la página sin JavaScript no lo necesita`);
    }
    assert.ok((await luis.get('/usuarios/nueva')).texto.includes('<h1 id="titulo-cuenta-accion">Crear cuenta</h1>'));
  });
});

test('HU-02.10 · enmienda 12 · el modal recibe JSON: los errores para mostrarlos dentro y, si sale bien, a dónde ir', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const json = { accept: 'application/json' };
    const nueva = { nombre: 'Nora Prueba', correo: 'nora@prueba.test', rol: 'usuario', contrasena: 'temporal1' };

    const corta = await luis.post('/usuarios/nueva', { ...nueva, contrasena: '1234567', confirmar: 'clave-luis-123' }, json);
    assert.equal(corta.estado, 400);
    assert.deepEqual(JSON.parse(corta.texto), { error: 'La contraseña debe tener al menos 8 caracteres.' });

    const mala = await luis.post('/usuarios/nueva', { ...nueva, confirmar: 'clave-equivocada' }, json);
    assert.equal(mala.estado, 403);
    assert.deepEqual(JSON.parse(mala.texto), { error: MAL_CONFIRMADA });

    const repetido = await luis.post('/usuarios/nueva', { ...nueva, correo: 'ana@prueba.test', confirmar: 'clave-luis-123' }, json);
    assert.deepEqual(JSON.parse(repetido.texto), { error: 'Ya existe una cuenta con ese correo.' });

    const creada = await luis.post('/usuarios/nueva', { ...nueva, confirmar: 'clave-luis-123' }, json);
    assert.equal(creada.estado, 200);
    assert.deepEqual(JSON.parse(creada.texto), { ir: '/usuarios?aviso=creada' });
    assert.equal(falso.cuentas.at(-1).correo, 'nora@prueba.test');

    const propia = await luis.post(`/usuarios/${LUIS}/desactivar`, { confirmar: 'clave-luis-123' }, json);
    assert.deepEqual(JSON.parse(propia.texto), { error: 'No puedes desactivar ni borrar tu propia cuenta.' });
    const restablecida = await luis.post(`/usuarios/${ANA}/contrasena`, { contrasena: 'temporal2', confirmar: 'clave-luis-123' }, json);
    assert.deepEqual(JSON.parse(restablecida.texto), { ir: `/usuarios?aviso=contrasena&id=${ANA}` });
  });
});

test('CB-25 · en el modal, la quinta equivocada cierra la sesión y lleva al login con el aviso', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const json = { accept: 'application/json' };
    for (let i = 1; i <= 4; i += 1) {
      const intento = await luis.post(`/usuarios/${ANA}/editar`, { nombre: 'ANA', rol: 'usuario', confirmar: `mala-${i}` }, json);
      assert.deepEqual(JSON.parse(intento.texto), { error: MAL_CONFIRMADA }, `intento ${i}`);
    }
    const quinto = await luis.post(`/usuarios/${ANA}/editar`, { nombre: 'ANA', rol: 'usuario', confirmar: 'mala-5' }, json);
    assert.equal(quinto.estado, 401);
    assert.deepEqual(JSON.parse(quinto.texto), { ir: '/login?motivo=intentos' });
    assert.ok(falso.registro.cierres.includes('local'));
    assert.equal(perfilDe(falso, ANA).nombre, 'ANA PRUEBA');
  });
});

test('HU-02.2 · HU-02.10 · sin la contraseña o con una equivocada no se hace nada', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const campos = { nombre: 'Nora Prueba', correo: 'nora@prueba.test', rol: 'usuario', contrasena: 'temporal1' };

    const vacia = await luis.post('/usuarios/nueva', campos);
    assert.equal(vacia.estado, 403);
    assert.ok(vacia.texto.includes(`<p class="aviso aviso--error" role="alert">${MAL_CONFIRMADA}</p>`));
    assert.deepEqual(falso.registro.comprobaciones, [], 'vacía: no se le pregunta a Supabase');

    const mala = await luis.post('/usuarios/nueva', { ...campos, confirmar: 'clave-equivocada' });
    assert.equal(mala.estado, 403);
    assert.ok(mala.texto.includes(MAL_CONFIRMADA));
    assert.ok(mala.texto.includes('value="Nora Prueba"') && mala.texto.includes('value="nora@prueba.test"'), 'lo escrito sigue ahí');
    assert.ok(!mala.texto.includes('temporal1') && !mala.texto.includes('clave-equivocada'), 'las contraseñas no vuelven a la página');
    assert.deepEqual(falso.registro.comprobaciones, ['luis@prueba.test'], 'se comprueba la contraseña de quien actúa');

    const desactivar = await luis.post(`/usuarios/${ANA}/desactivar`, { confirmar: 'clave-equivocada' });
    assert.ok(desactivar.texto.includes(MAL_CONFIRMADA));
    assert.deepEqual(falsas.llamadas, [], 'nada llegó a la base');
    assert.equal(perfilDe(falso, ANA).activo, true);
  });
});

test('HU-02.3 · "Cuenta creada." y la persona entra con su contraseña temporal; lo primero es «Mi cuenta»', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const creada = await luis.post('/usuarios/nueva', {
      nombre: '  Nora   Prueba ', correo: 'Nora@Prueba.test', rol: 'usuario', contrasena: 'temporal1', confirmar: 'clave-luis-123',
    });
    assert.equal(creada.estado, 303);
    assert.equal(creada.ubicacion, '/usuarios?aviso=creada');
    const lista = (await luis.get(creada.ubicacion)).texto;
    assert.ok(lista.includes('<p class="aviso aviso--exito" role="status" data-flotante>Cuenta creada.</p>'));
    const filaNora = filaDe(lista, 'Nora Prueba');
    assert.ok(filaNora.includes(celda('Rol', 'Usuario')) && filaNora.includes(celda('Estado', 'Activa')));
    assert.equal(falso.cuentas.at(-1).correo, 'nora@prueba.test');

    // RN-15: la contraseña la puso el administrador, así que es temporal.
    const nora = crearNavegador(base);
    await nora.get('/login');
    assert.equal((await nora.post('/login', { correo: 'nora@prueba.test', contrasena: 'temporal1' })).ubicacion, '/cuenta');
    assert.equal((await nora.get('/cuenta')).estado, 200);
  });
});

test('HU-02.3 · un dato mal escrito se avisa antes de pedir la contraseña', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const casos = [
      [{ nombre: '' }, 'Escribe el nombre.'],
      [{ correo: 'nora' }, 'Escribe un correo válido.'],
      [{ contrasena: '1234567' }, 'La contraseña debe tener al menos 8 caracteres.'],
      [{ contrasena: 'a'.repeat(73) }, 'La contraseña puede tener hasta 72 caracteres.'],
    ];
    for (const [cambio, mensaje] of casos) {
      const respuesta = await luis.post('/usuarios/nueva', {
        nombre: 'Nora', correo: 'nora@prueba.test', rol: 'usuario', contrasena: 'temporal1', confirmar: 'clave-luis-123', ...cambio,
      });
      assert.equal(respuesta.estado, 400, mensaje);
      assert.ok(respuesta.texto.includes(`role="alert">${mensaje}</p>`), mensaje);
    }
    assert.deepEqual(falso.registro.comprobaciones, []);
    assert.equal(falso.cuentas.length, 4);
  });
});

test('HU-02.4 · un correo que ya tiene cuenta: "Ya existe una cuenta con ese correo." y no se crea nada', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const respuesta = await luis.post('/usuarios/nueva', {
      nombre: 'Otra Ana', correo: 'ANA@prueba.test', rol: 'usuario', contrasena: 'temporal1', confirmar: 'clave-luis-123',
    });
    assert.equal(respuesta.estado, 409);
    assert.ok(respuesta.texto.includes('role="alert">Ya existe una cuenta con ese correo.</p>'));
    assert.equal(falso.cuentas.length, 4);
  });
});

test('HU-02.5 · cambiar nombre y rol: "Cambios guardados."', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const editar = (await luis.get(`/usuarios/${ANA}/editar`)).texto;
    assert.ok(editar.includes('value="ANA PRUEBA"'));
    assert.ok(editar.includes('<option value="usuario" selected>Usuario</option>'));
    const guardado = await luis.post(`/usuarios/${ANA}/editar`, { nombre: 'ANA MARÍA PRUEBA', rol: 'administrador', confirmar: 'clave-luis-123' });
    assert.equal(guardado.ubicacion, '/usuarios?aviso=guardada');
    assert.ok((await luis.get(guardado.ubicacion)).texto.includes('role="status" data-flotante>Cambios guardados.</p>'));
    assert.deepEqual(perfilDe(falso, ANA), { nombre: 'ANA MARÍA PRUEBA', rol: 'administrador', activo: true });
  });
});

test('HU-02.6 · desactivar pregunta con su texto, "Cuenta desactivada." y la persona sale en su siguiente acción', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const ana = await entrar(base, 'ana@prueba.test', 'clave-ana-123', '/');
    const luis = await comoLuis(base);
    const pregunta = '¿Desactivar la cuenta de ANA PRUEBA? No podrá entrar hasta que la reactives.';
    assert.ok(filaDe((await luis.get('/usuarios')).texto, 'ANA PRUEBA').includes(`data-pregunta="${pregunta}"`));
    assert.ok((await luis.get(`/usuarios/${ANA}/desactivar`)).texto.includes(`<p class="cuenta-accion__pregunta">${pregunta}</p>`));

    const hecho = await luis.post(`/usuarios/${ANA}/desactivar`, { confirmar: 'clave-luis-123' });
    assert.equal(hecho.ubicacion, '/usuarios?aviso=desactivada');
    assert.ok((await luis.get(hecho.ubicacion)).texto.includes('role="status" data-flotante>Cuenta desactivada.</p>'));
    assert.equal(perfilDe(falso, ANA).activo, false);

    const siguiente = await ana.get('/buscar');
    assert.equal(siguiente.ubicacion, '/login?motivo=desactivada');
    assert.ok((await ana.get(siguiente.ubicacion)).texto.includes('Tu cuenta está desactivada. Habla con el administrador.'));
    const otraVez = await intentarEntrar(base, 'ana@prueba.test', 'clave-ana-123');
    assert.ok(otraVez.texto.includes('Tu cuenta está desactivada. Habla con el administrador.'), 'HU-01.4');
  });
});

test('HU-02.7 · reactivar: "Cuenta reactivada." y entra con su contraseña de antes', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const fila = filaDe((await luis.get('/usuarios')).texto, 'EVA PRUEBA');
    assert.ok(fila.includes(`href="/usuarios/${EVA}/reactivar"`) && !fila.includes('/desactivar"'));
    const hecho = await luis.post(`/usuarios/${EVA}/reactivar`, { confirmar: 'clave-luis-123' });
    assert.equal(hecho.ubicacion, '/usuarios?aviso=reactivada');
    assert.ok((await luis.get(hecho.ubicacion)).texto.includes('role="status" data-flotante>Cuenta reactivada.</p>'));
    assert.equal(perfilDe(falso, EVA).activo, true);
    await entrar(base, 'eva@prueba.test', 'clave-eva-123', '/');
  });
});

test('HU-02.8 · borrar una cuenta sin actividad: pregunta, "Cuenta borrada." y ya no existe', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const pregunta = '¿Borrar la cuenta de EVA PRUEBA? Esto no se puede deshacer.';
    assert.ok(filaDe((await luis.get('/usuarios')).texto, 'EVA PRUEBA').includes(`data-pregunta="${pregunta}"`));
    const hecho = await luis.post(`/usuarios/${EVA}/borrar`, { confirmar: 'clave-luis-123' });
    assert.equal(hecho.ubicacion, '/usuarios?aviso=borrada');
    const lista = (await luis.get(hecho.ubicacion)).texto;
    assert.ok(lista.includes('role="status" data-flotante>Cuenta borrada.</p>'));
    assert.ok(!lista.includes('EVA PRUEBA'));
    assert.equal(perfilDe(falso, EVA), null);
  });
});

test('HU-02.8 · CB-26 · con actividad no aparece "Borrar", y el formulario enviado a mano se rechaza sin cambiar nada', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    assert.ok(!filaDe((await luis.get('/usuarios')).texto, 'BETO PRUEBA').includes('/borrar"'));
    const mensaje = 'Esta cuenta ya tiene revisiones o entrevistas: desactívala en vez de borrarla.';
    const pagina = await luis.get(`/usuarios/${BETO}/borrar`);
    assert.equal(pagina.estado, 409);
    assert.ok(pagina.texto.includes(mensaje) && !pagina.texto.includes('name="confirmar"'));
    const enviado = await luis.post(`/usuarios/${BETO}/borrar`, { confirmar: 'clave-luis-123' });
    assert.equal(enviado.estado, 409);
    assert.ok(enviado.texto.includes(`role="alert">${mensaje}</p>`));
    assert.ok(perfilDe(falso, BETO));
    assert.deepEqual(falsas.llamadas, []);
  });
});

test('HU-02.9 · restablecer: "Contraseña cambiada. Dásela a [nombre] en persona." y su sesión abierta se cierra', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const ana = await entrar(base, 'ana@prueba.test', 'clave-ana-123', '/');
    const luis = await comoLuis(base);
    assert.ok((await luis.get(`/usuarios/${ANA}/contrasena`)).texto.includes('<span class="campo__nombre">Contraseña temporal nueva</span>'));
    const hecho = await luis.post(`/usuarios/${ANA}/contrasena`, { contrasena: 'temporal-nueva', confirmar: 'clave-luis-123' });
    assert.equal(hecho.ubicacion, `/usuarios?aviso=contrasena&id=${ANA}`);
    assert.ok((await luis.get(hecho.ubicacion)).texto.includes('role="status" data-flotante>Contraseña cambiada. Dásela a ANA PRUEBA en persona.</p>'));
    assert.deepEqual(falsas.llamadas.at(-1), { accion: 'contrasena', id: ANA });

    assert.equal((await ana.get('/buscar')).ubicacion, '/login', 'en su siguiente acción le pide iniciar sesión');
    const vieja = await intentarEntrar(base, 'ana@prueba.test', 'clave-ana-123');
    assert.ok(vieja.texto.includes('Correo o contraseña incorrectos.'));
    // La de otra persona queda temporal (RN-15): al entrar, lo primero es «Mi cuenta».
    assert.equal((await intentarEntrar(base, 'ana@prueba.test', 'temporal-nueva')).ubicacion, '/cuenta');
  });
});

test('HU-02.9 · restablecer la propia: sigo dentro en este equipo y se cierran las demás', async () => {
  const { app, falsas } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    // La misma que ya tenía: Supabase no la acepta.
    const igual = await luis.post(`/usuarios/${LUIS}/contrasena`, { contrasena: 'clave-luis-123', confirmar: 'clave-luis-123' });
    assert.equal(igual.estado, 400);
    assert.ok(igual.texto.includes('role="alert">La contraseña nueva debe ser distinta de la actual.</p>'));

    const hecho = await luis.post(`/usuarios/${LUIS}/contrasena`, { contrasena: 'temporal-luis', confirmar: 'clave-luis-123' });
    assert.equal(hecho.ubicacion, `/usuarios?aviso=contrasena&id=${LUIS}`);
    // Con su propia sesión: con la llave del servidor, Supabase lo sacaría también de este equipo.
    assert.deepEqual(falsas.llamadas.at(-1), { accion: 'propia', id: LUIS, conservar: SESION_FALSA });
    assert.equal((await luis.get('/usuarios')).estado, 200, 'sigue dentro y la propia no queda temporal');
  });
});

test('CB-18 · no queda sin un administrador activo: "Debe quedar al menos un administrador activo."', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const respuesta = await luis.post(`/usuarios/${LUIS}/editar`, { nombre: 'LUIS PRUEBA', rol: 'usuario', confirmar: 'clave-luis-123' });
    assert.equal(respuesta.estado, 409);
    assert.ok(respuesta.texto.includes('role="alert">Debe quedar al menos un administrador activo.</p>'));
    assert.equal(perfilDe(falso, LUIS).rol, 'administrador');

    // Con otra administradora, Luis sí puede dejar de serlo (y Usuarios ya no es para él).
    perfilDe(falso, ANA).rol = 'administrador';
    const dejo = await luis.post(`/usuarios/${LUIS}/editar`, { nombre: 'LUIS PRUEBA', rol: 'usuario', confirmar: 'clave-luis-123' });
    assert.equal(dejo.ubicacion, '/entrevistas');
    assert.equal(perfilDe(falso, LUIS).rol, 'usuario');
  });
});

test('CB-19 · en su propia fila no aparecen Desactivar ni Borrar, y el servidor lo rechaza', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const fila = filaDe((await luis.get('/usuarios')).texto, 'LUIS PRUEBA');
    assert.ok(!fila.includes('/desactivar"') && !fila.includes('/borrar"'));
    assert.ok(fila.includes('/editar"') && fila.includes('/contrasena"'));
    for (const tipo of ['desactivar', 'borrar']) {
      const respuesta = await luis.post(`/usuarios/${LUIS}/${tipo}`, { confirmar: 'clave-luis-123' });
      assert.equal(respuesta.estado, 409, tipo);
      assert.ok(respuesta.texto.includes('role="alert">No puedes desactivar ni borrar tu propia cuenta.</p>'), tipo);
    }
    assert.equal(perfilDe(falso, LUIS).activo, true);
    assert.deepEqual(falsas.llamadas, []);
  });
});

test('CB-25 · 5 contraseñas equivocadas seguidas cierran la sesión: "Demasiados intentos. Vuelve a iniciar sesión."', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    for (let i = 1; i <= 4; i += 1) {
      const intento = await luis.post(`/usuarios/${ANA}/desactivar`, { confirmar: `mala-${i}` });
      assert.ok(intento.texto.includes(MAL_CONFIRMADA), `intento ${i}`);
    }
    const quinto = await luis.post(`/usuarios/${ANA}/desactivar`, { confirmar: 'mala-5' });
    assert.equal(quinto.ubicacion, '/login?motivo=intentos');
    assert.ok(falso.registro.cierres.includes('local'), 'se cerró su sesión');
    assert.ok((await luis.get(quinto.ubicacion)).texto.includes('Demasiados intentos. Vuelve a iniciar sesión.'));
    assert.equal((await luis.get('/usuarios')).ubicacion, '/login');
    assert.equal(perfilDe(falso, ANA).activo, true);
    assert.deepEqual(falsas.llamadas, []);
  });
});

test('CB-25 · con 4 equivocadas y luego la correcta, se hace y vuelve a cero', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    for (let i = 1; i <= 4; i += 1) await luis.post(`/usuarios/${ANA}/desactivar`, { confirmar: `mala-${i}` });
    assert.equal((await luis.post(`/usuarios/${ANA}/desactivar`, { confirmar: 'clave-luis-123' })).ubicacion, '/usuarios?aviso=desactivada');
    await luis.get('/usuarios');
    for (let i = 1; i <= 4; i += 1) await luis.post(`/usuarios/${ANA}/reactivar`, { confirmar: `mala-${i}` });
    const quinta = await luis.post(`/usuarios/${BETO}/desactivar`, { confirmar: 'mala-5' });
    assert.equal(quinta.ubicacion, '/login?motivo=intentos', 'después del acierto se cuentan 5 nuevas');
    assert.equal(perfilDe(falso, ANA).activo, false);
  });
});

test('base · una cuenta que no existe o una dirección rara dan "No encontramos esa página."', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    for (const ruta of ['/usuarios/aaaaaaaa-0000-4000-8000-000000000099/editar', '/usuarios/no-es-un-id/editar', `/usuarios/${ANA}/otra-cosa`]) {
      const pagina = await luis.get(ruta);
      assert.equal(pagina.estado, 404, ruta);
      assert.ok(pagina.texto.includes('No encontramos esa página.'), ruta);
    }
    const envio = await luis.post('/usuarios/aaaaaaaa-0000-4000-8000-000000000099/desactivar', { confirmar: 'clave-luis-123' });
    assert.equal(envio.estado, 404);
  });
});

test('base · un aviso inventado en la dirección no muestra nada; si Supabase falla al confirmar, no cambia nada', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    for (const ruta of ['/usuarios?aviso=hackeado', '/usuarios?aviso=contrasena&id=otra', '/usuarios?aviso=toString']) {
      assert.ok(!(await luis.get(ruta)).texto.includes('aviso--exito'), ruta);
    }
    falso.registro.caido = true;
    const caido = await luis.post(`/usuarios/${ANA}/desactivar`, { confirmar: 'clave-luis-123' });
    assert.equal(caido.estado, 503);
    assert.ok(caido.texto.includes('Algo salió mal. Inténtalo de nuevo en un momento.'));
    assert.equal(perfilDe(falso, ANA).activo, true);
  });
});

test('RNF-17 · Usuarios: el modal y cada página sin JavaScript marcan con «*» los campos que su acción exige', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base);
    const confirmar = { nombre: 'Escribe tu contraseña para confirmar', requerido: true };
    // El modal sirve a todas las acciones: el script muestra solo los campos de cada una; la contraseña de la cuenta
    // recibe su nombre según la acción, así que en la página todavía no lo tiene.
    assert.deepEqual(camposObligatorios((await luis.get('/usuarios')).texto), [
      { nombre: 'Nombre', requerido: true },
      { nombre: 'Correo', requerido: true },
      { nombre: 'Rol', requerido: true },
      { nombre: '', requerido: true },
      confirmar,
    ]);
    const paginas = {
      '/usuarios/nueva': ['Nombre', 'Correo', 'Rol', 'Contraseña temporal'],
      [`/usuarios/${ANA}/editar`]: ['Nombre', 'Rol'],
      [`/usuarios/${ANA}/contrasena`]: ['Contraseña temporal nueva'],
      [`/usuarios/${BETO}/desactivar`]: [],
    };
    for (const [ruta, campos] of Object.entries(paginas)) {
      const marcados = camposObligatorios((await luis.get(ruta)).texto);
      assert.deepEqual(marcados, [...campos.map((nombre) => ({ nombre, requerido: true })), confirmar], ruta);
    }
  });
});
