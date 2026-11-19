'use strict';

// HU-11 · Corregir una entrevista guardada (enmienda 9), de punta a punta con el servidor de prueba
// (Supabase y base falsos). La función de verdad (database/13) se prueba en vivo.
// Todo es inventado (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');
const { validarEntrevista } = require('../lib/reglas');

// 7 de noviembre de 2026 a las 10:00 en Colombia. La entrevista se hizo a las 09:00.
const AHORA = Date.parse('2026-11-07T15:00:00Z');
const HECHA = '2026-11-07T14:00:00Z';
const HORA = 60 * 60 * 1000;
const JSON_ACCEPT = { accept: 'application/json' };
const json = (respuesta) => JSON.parse(respuesta.texto);

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-beto', correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
];

/** Lo que escribió Beto al hacerla. */
const escrito = (extra = {}) => ({
  edad: '34', fecha_accidente: '2026-11-06', hora_accidente: '18:40', lugar: 'Calle 10 con carrera 5',
  direccion: 'Barrio Prueba', telefono: '3001234567', tipo_declaracion: 'C/M', relato: 'Venía en la moto.', placa: 'ABC12D', ...extra,
});

async function preparar({ hecha = HECHA } = {}) {
  let ahora = AHORA;
  const reloj = () => ahora;
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj });
  await falsa.fabrica(null).guardarCenso('2026-11-06', [3, 4].map((orden) => ({
    cedula: `99500${orden}`, fecha_ingreso: '2026-11-05', nombre: `PACIENTE ${orden} PRUEBA`, nombre_busqueda: `paciente ${orden} prueba`,
    piso: 'UCI', cama: `Cama ${orden}`, dias: 0, orden,
  })));
  const verde = (cedula) => {
    const c = [...falsa.base.censos.get('2026-11-06').candidatos.values()].find((x) => x.cedula === cedula);
    falsa.decidirComo(c.id, 'entrevistar', 'id-ana');
    return falsa.base.entrevistas.get(c.clave);
  };
  // Beto la hizo a las 09:00 (como la deja guardar_entrevista: versión 2).
  const hechaPorBeto = Object.assign(verde('995003'), {
    estado: 'entrevistado', entrevistadoPor: 'id-beto', entrevistadoEn: hecha, version: 2,
    datos: validarEntrevista(escrito(), '2026-11-07').datos,
  });
  const pendiente = verde('995004');
  return { app, ...falsa, hecha: hechaPorBeto, pendiente, adelantar: (ms) => { ahora += ms; } };
}

async function entrar(servidor, quien = 'ana') {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo: `${quien}@prueba.test`, contrasena: `clave-${quien}-123` });
  return nav;
}

const corregir = (nav, e, cambios = {}, version = '2', cabeceras = JSON_ACCEPT) => nav.post(`/entrevistas/${e.id}/corregir`, { ...escrito(cambios), version }, cabeceras);

test('HU-11.1 · en Entrevistados, "Corregir" abre el formulario con sus datos, "Hecha por …" y la versión', async () => {
  const { app, hecha } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const lista = (await nav.get('/entrevistas?pestana=entrevistados')).texto;
    assert.ok(lista.includes(`<a class="boton boton--secundario fila-entrevista__accion" href="/entrevistas/${hecha.id}/corregir">Corregir</a>`));

    const pagina = await nav.get(`/entrevistas/${hecha.id}/corregir`);
    assert.equal(pagina.estado, 200);
    const t = pagina.texto;
    assert.ok(t.includes('<title>Corregir entrevista · Entrevistas</title>'));
    assert.ok(t.includes('<h1 id="titulo-entrevista">Corregir entrevista</h1>'));
    // HU-11.2 · quién la hizo y cuándo (todavía nadie la corrigió).
    assert.ok(t.includes('<p class="entrevista__hecha">Hecha por BETO PRUEBA el 07/11/2026 09:00</p>'));
    assert.ok(t.includes(`<form id="entrevista" class="formulario entrevista__formulario" method="post" action="/entrevistas/${hecha.id}/corregir" novalidate`));
    assert.ok(t.includes('data-modo="corregir"'));
    assert.ok(t.includes('<input type="hidden" name="version" value="2">'), 'CB-17');
    assert.ok(t.includes('value="Calle 10 con carrera 5"'), 'con sus datos');
    assert.ok(t.includes('<button id="guardar" type="submit" class="boton">Guardar cambios</button>'));
    assert.ok(t.includes('<a id="volver" class="boton boton--secundario" href="/entrevistas?pestana=entrevistados&amp;dia=2026-11-07">Volver</a>'));
    assert.ok(!t.includes('id="salio"'), 'una hecha no "sale"');
    assert.ok(!t.includes('id="pedido-rojo"'), 'ni tiene pedido de rojo');
    // Abrirla como para llenarla dice que ya no está pendiente, con el enlace para corregirla.
    const comoLlenar = (await nav.get(`/entrevistas/${hecha.id}`)).texto;
    assert.ok(comoLlenar.includes('Esta entrevista ya no está pendiente.'));
    assert.ok(comoLlenar.includes(`<a class="boton" href="/entrevistas/${hecha.id}/corregir">Corregir</a>`));
  });
});

test('HU-11.1 · al guardar: "Cambios guardados." en Entrevistados de ese día, y queda "Corregida por"', async () => {
  const { app, hecha, pendiente, adelantar } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get(`/entrevistas/${hecha.id}/corregir`);
    adelantar(HORA); // Ana la corrige a las 11:00
    const respuesta = await corregir(nav, hecha, { telefono: '3109998877' });
    const ir = `/entrevistas?pestana=entrevistados&dia=2026-11-07&corregida=${hecha.id}`;
    assert.deepEqual(json(respuesta), { ok: true, ir });
    assert.equal(hecha.datos.telefono, '3109998877');
    assert.deepEqual([hecha.estado, hecha.entrevistadoPor, hecha.entrevistadoEn], ['entrevistado', 'id-beto', HECHA], 'no cambia quién la hizo ni cuándo');
    assert.equal(hecha.version, 3);

    const vuelta = (await nav.get(ir)).texto;
    assert.ok(vuelta.includes('<p class="aviso aviso--exito" role="status">Cambios guardados.</p>'));
    // PYA tanda 11 · El aviso solo sale si esa entrevista de verdad está hecha (no con cualquier enlace).
    for (const otro of [String(pendiente.id), '999999', 'abc', '1']) {
      assert.ok(!(await nav.get(`/entrevistas?pestana=entrevistados&corregida=${otro}`)).texto.includes('Cambios guardados.'), otro);
    }
    // HU-11.2 · Ahora dice quién la corrigió.
    const otraVez = (await nav.get(`/entrevistas/${hecha.id}/corregir`)).texto;
    assert.ok(otraVez.includes('<p class="entrevista__hecha">Hecha por BETO PRUEBA el 07/11/2026 09:00 · Corregida por ANA PRUEBA el 07/11/2026 11:00</p>'));
    assert.ok(otraVez.includes('<input type="hidden" name="version" value="3">'));

    // Sin JavaScript, lo mismo con una redirección.
    const sinJs = await corregir(nav, hecha, { telefono: '3200000000' }, '3', {});
    assert.deepEqual([sinJs.estado, sinJs.ubicacion], [303, ir]);
  });
});

test('HU-11.1 · las mismas validaciones de HU-09: no se guarda nada y cada campo dice qué falta', async () => {
  const { app, hecha, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get(`/entrevistas/${hecha.id}/corregir`);
    const faltan = await corregir(nav, hecha, { edad: '', relato: '   ' });
    assert.equal(faltan.estado, 422);
    assert.deepEqual(json(faltan), { errores: { edad: 'Falta este dato.', relato: 'Falta este dato.' }, primero: 'edad' });
    const fuera = json(await corregir(nav, hecha, { telefono: '123', fecha_accidente: '2026-11-08' }));
    assert.deepEqual(fuera.errores, { fecha_accidente: 'La fecha del accidente no puede ser posterior a hoy.', telefono: 'El teléfono debe tener entre 7 y 10 números.' });
    assert.equal(base.correcciones.length, 0, 'ni llegó a la base');
    assert.equal(hecha.datos.edad, 34);

    // Sin JavaScript: la página vuelve con lo escrito, el error bajo el campo y la MISMA versión.
    const pagina = await corregir(nav, hecha, { edad: '' }, '2', {});
    assert.equal(pagina.estado, 422);
    assert.ok(pagina.texto.includes('<p id="error-edad" class="campo__error">Falta este dato.</p>'));
    assert.ok(pagina.texto.includes('<input type="hidden" name="version" value="2">'));
    assert.ok(pagina.texto.includes('<h1 id="titulo-entrevista">Corregir entrevista</h1>'));
  });
});

test('CB-17 · si otra persona la corrigió mientras tanto, gana la primera; CB-24 · el mismo guardado es un ok', async () => {
  const { app, hecha } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/entrevistas/${hecha.id}/corregir`); // Ana la abre con la versión 2
    const beto = await entrar(servidor, 'beto');
    await beto.get(`/entrevistas/${hecha.id}/corregir`);
    assert.equal(json(await corregir(beto, hecha, { lugar: 'Calle 11' })).ok, true, 'Beto guarda primero');

    const deAna = await corregir(ana, hecha, { lugar: 'Calle 12' });
    assert.deepEqual([deAna.estado, json(deAna)], [409, { error: 'BETO PRUEBA guardó esta entrevista hace un momento. Recarga para ver sus datos.', codigo: 'ya_corregida' }]);
    assert.equal(hecha.datos.lugar, 'Calle 11', 'no se pisó lo de Beto');
    // Sin JavaScript: la página vuelve con lo que Ana escribió y el aviso.
    const pagina = await corregir(ana, hecha, { lugar: 'Calle 12' }, '2', {});
    assert.equal(pagina.estado, 409);
    assert.ok(pagina.texto.includes('BETO PRUEBA guardó esta entrevista hace un momento. Recarga para ver sus datos.'));
    assert.ok(pagina.texto.includes('value="Calle 12"'), 'lo escrito sigue ahí');

    // CB-24 · El mismo guardado de Beto otra vez (con su versión vieja): ok, sin cambiar nada.
    assert.equal(json(await corregir(beto, hecha, { lugar: 'Calle 11' })).ok, true);
    assert.equal(hecha.version, 3);
  });
});

test('Enmienda 9 · pasados 3 días ya no se corrige: la fila lo dice, la página lo dice y el servidor no lo deja', async () => {
  // Se hizo hace 71:59 (todavía se puede); después, hace 72:00 (ya no). El reloj no se adelanta:
  // adelantarlo 3 días cerraría la sesión por inactividad (HU-01.6).
  const { app, hecha } = await preparar({ hecha: new Date(AHORA - 72 * HORA + 60 * 1000).toISOString() });
  const dia = '2026-11-04'; // en Colombia, el día en que se hizo
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    assert.ok((await nav.get(`/entrevistas?pestana=entrevistados&dia=${dia}`)).texto.includes(`/entrevistas/${hecha.id}/corregir`));
    hecha.entrevistadoEn = new Date(AHORA - 72 * HORA).toISOString();
    const lista = (await nav.get(`/entrevistas?pestana=entrevistados&dia=${dia}`)).texto;
    assert.ok(lista.includes('<span class="fila-entrevista__bloqueado">Ya no se puede corregir.</span>'));
    assert.ok(!lista.includes(`/entrevistas/${hecha.id}/corregir`), 'sin el botón');

    const pagina = (await nav.get(`/entrevistas/${hecha.id}/corregir`)).texto;
    assert.ok(pagina.includes('<p class="aviso">Ya no se puede corregir.</p>'));
    assert.ok(!pagina.includes('<form id="entrevista"'), 'sin el formulario');
    const respuesta = await corregir(nav, hecha, { lugar: 'Otra' });
    assert.deepEqual([respuesta.estado, json(respuesta).error], [409, 'Ya no se puede corregir.']);
    assert.equal(hecha.datos.lugar, 'Calle 10 con carrera 5');
  });
});

test('base · una pendiente no se corrige (lleva a llenarla); corregir pide sesión, token y una versión', async () => {
  const { app, hecha, pendiente } = await preparar();
  await conServidor(app, async (servidor) => {
    const sinSesion = await crearNavegador(servidor).get(`/entrevistas/${hecha.id}/corregir`);
    assert.deepEqual([sinSesion.estado, sinSesion.ubicacion], [303, '/login']);
    const nav = await entrar(servidor);
    const aLlenar = await nav.get(`/entrevistas/${pendiente.id}/corregir`);
    assert.deepEqual([aLlenar.estado, aLlenar.ubicacion], [303, `/entrevistas/${pendiente.id}`]);
    assert.equal((await nav.get('/entrevistas/999999/corregir')).estado, 404);

    await nav.get(`/entrevistas/${hecha.id}/corregir`);
    assert.equal((await corregir(nav, pendiente)).estado, 400, 'una pendiente no se corrige ni a mano');
    for (const version of ['', 'abc', '-1', '1.5', '1234567890']) {
      assert.equal((await corregir(nav, hecha, {}, version)).estado, 400, `versión "${version}"`);
    }
    assert.equal((await nav.post(`/entrevistas/${hecha.id}/corregir`, { ...escrito(), version: '2', _csrf: 'otro' }, JSON_ACCEPT)).estado, 403);
    assert.equal(hecha.version, 2, 'nada de eso cambió algo');
  });
});
