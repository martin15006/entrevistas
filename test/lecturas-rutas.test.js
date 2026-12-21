'use strict';

// Enmienda 31 (HU-14.6 y RN-16): lo que se abre por su número queda anotado y se frena si es a la carrera.

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');
const { validarEntrevista } = require('../lib/reglas');

// 21 de diciembre de 2026 a las 10:00 en Colombia.
const AHORA = Date.parse('2026-12-21T15:00:00Z');
const MINUTO = 60 * 1000;
const MUCHAS = 'Abriste muchas entrevistas muy rápido. Espera 5 minutos y vuelve a intentar.';

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-beto', correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-carla', correo: 'carla@prueba.test', contrasena: 'clave-carla-123', perfil: { nombre: 'CARLA PRUEBA', rol: 'administrador', activo: true } },
  { id: 'id-dani', correo: 'dani@prueba.test', contrasena: 'clave-dani-123', perfil: { nombre: 'DANI PRUEBA', rol: 'desarrollador', activo: true } },
];

/** 45 pacientes en verde: la primera ya hecha (Beto, hoy) y las otras 44 pendientes. */
async function preparar() {
  let ahora = AHORA;
  const reloj = () => ahora;
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj });
  const orden = Array.from({ length: 45 }, (_, i) => i + 1);
  await falsa.fabrica(null).guardarCenso('2026-12-20', orden.map((n) => ({
    cedula: `98${String(n).padStart(4, '0')}`, fecha_ingreso: '2026-12-19', nombre: `PACIENTE ${n} PRUEBA`, nombre_busqueda: `paciente ${n} prueba`,
    piso: 'UCI', cama: `Cama ${n}`, dias: 0, orden: n,
  })));
  for (const c of falsa.base.censos.get('2026-12-20').candidatos.values()) falsa.decidirComo(c.id, 'entrevistar', 'id-ana');
  const todas = [...falsa.base.entrevistas.values()];
  const hecha = Object.assign(todas[0], {
    estado: 'entrevistado', entrevistadoPor: 'id-beto', entrevistadoEn: '2026-12-21T14:00:00Z', version: 2,
    datos: validarEntrevista({
      edad: '34', fecha_accidente: '2026-12-20', lugar: 'Calle 10 con carrera 5', tipo_declaracion: 'C/M', relato: 'Venía en la moto.', placa: 'ABC12D',
    }, '2026-12-21').datos,
  });
  const ids = todas.map((e) => e.id);
  return { app, falso, hecha, pendientes: todas.slice(1), ids, adelantar: (ms) => { ahora += ms; } };
}

async function entrar(servidor, quien = 'ana') {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo: `${quien}@prueba.test`, contrasena: `clave-${quien}-123` });
  return nav;
}

const anotaciones = (falso, accion) => falso.registro.llamadasDeAdmin
  .filter((l) => l.nombre === 'anotar_movimiento' && l.argumentos.p_accion === accion)
  .map((l) => l.argumentos);

const ver = (nav, id) => nav.get(`/entrevistas/${id}/ver`);
const corregir = (nav, id) => nav.get(`/entrevistas/${id}/corregir`);
const formulario = (nav, id) => nav.get(`/entrevistas/${id}`);

test('RN-16 · «Ver» anota «Abrió una entrevista»: quién, cuál entrevista y la pantalla; y cada vez que se abre', async () => {
  const { app, falso, hecha } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    assert.equal((await ver(nav, hecha.id)).estado, 200);
    assert.equal((await ver(nav, hecha.id)).estado, 200);
    const filas = anotaciones(falso, 'ver_entrevista');
    assert.equal(filas.length, 2, 'abrir otra vez la misma también queda anotado');
    for (const fila of filas) {
      assert.equal(fila.p_por, 'id-ana');
      assert.equal(fila.p_entrevista, hecha.id);
      assert.deepEqual(fila.p_detalle, { pantalla: 'ver' });
    }
  });
});

test('RN-16 · «Corregir» de una ya hecha anota la apertura; la de una pendiente (que vuelve al formulario) no', async () => {
  const { app, falso, hecha, pendientes } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    assert.equal((await corregir(nav, hecha.id)).estado, 200);
    const filas = anotaciones(falso, 'ver_entrevista');
    assert.equal(filas.length, 1);
    assert.equal(filas[0].p_entrevista, hecha.id);
    assert.deepEqual(filas[0].p_detalle, { pantalla: 'corregir' });

    const rebote = await corregir(nav, pendientes[0].id);
    assert.deepEqual([rebote.estado, rebote.ubicacion], [303, `/entrevistas/${pendientes[0].id}`]);
    assert.equal(anotaciones(falso, 'ver_entrevista').length, 1, 'una pendiente no tiene nada que corregir: no se anota');
  });
});

test('RN-16 · el formulario de llenar y lo que no es una entrevista abierta no anotan «Abrió una entrevista»', async () => {
  const { app, falso, hecha, pendientes } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    assert.equal((await formulario(nav, pendientes[0].id)).estado, 200);
    await formulario(nav, hecha.id);
    for (const ruta of ['/entrevistas', '/entrevistas?pestana=entrevistados', '/buscar', '/censo', '/revision']) await nav.get(ruta);
    await nav.enviarJson('/buscar', { texto: 'paciente' });
    assert.equal(anotaciones(falso, 'ver_entrevista').length, 0);
  });
});

test('RN-16 · un número que no existe da 404 y no se anota nada', async () => {
  const { app, falso } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (const ruta of ['/entrevistas/987654/ver', '/entrevistas/987654/corregir', '/entrevistas/987654']) {
      assert.equal((await nav.get(ruta)).estado, 404, ruta);
    }
    assert.equal(anotaciones(falso, 'ver_entrevista').length, 0);
  });
});

test('HU-14.6 · son 40 entrevistas distintas: las 40 se abren, la 41 da 429 con su aviso y el freno se anota una sola vez', async () => {
  const { app, falso, ids } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (const id of ids.slice(0, 40)) assert.equal((await ver(nav, id)).estado, 200, `entrevista ${id}`);
    assert.equal(anotaciones(falso, 'ver_frenado').length, 0, 'todavía no hubo freno');

    const frenada = await ver(nav, ids[40]);
    assert.equal(frenada.estado, 429);
    assert.ok(frenada.texto.includes(MUCHAS), 'el texto exacto del aviso');
    assert.ok(!frenada.texto.includes('PACIENTE'), 'no se abre la entrevista');
    const siguiente = await ver(nav, ids[41]);
    assert.equal(siguiente.estado, 429);

    const freno = anotaciones(falso, 'ver_frenado');
    assert.equal(freno.length, 1, 'una sola vez, aunque se siga intentando');
    assert.equal(freno[0].p_por, 'id-ana');
    assert.deepEqual(freno[0].p_detalle, { limite: 40, minutos: 5 });
    assert.equal(anotaciones(falso, 'ver_entrevista').length, 40, 'la frenada no se anota como abierta');
  });
});

test('HU-14.6 · «Ver», «Corregir» y el formulario de llenar suman en el mismo contador', async () => {
  const { app, falso, hecha, ids } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const otras = ids.filter((id) => id !== hecha.id);
    for (const id of otras.slice(0, 15)) assert.equal((await ver(nav, id)).estado, 200);
    for (const id of otras.slice(15, 30)) assert.equal((await formulario(nav, id)).estado, 200);
    for (const id of otras.slice(30, 39)) assert.equal((await corregir(nav, id)).estado, 303);
    assert.equal((await corregir(nav, hecha.id)).estado, 200, 'la 40 distinta');
    for (const abrir of [ver, formulario, corregir]) {
      assert.equal((await abrir(nav, otras[39])).estado, 429, 'la 41 distinta se frena por cualquiera de las tres');
    }
    assert.equal(anotaciones(falso, 'ver_frenado').length, 1);
  });
});

test('HU-14.6 · un número que no existe también cuenta', async () => {
  const { app, falso, ids } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (let n = 900001; n <= 900040; n += 1) assert.equal((await ver(nav, n)).estado, 404, `número ${n}`);
    assert.equal((await ver(nav, ids[0])).estado, 429, 'ya gastó las 40, aunque ninguna existiera');
    assert.equal(anotaciones(falso, 'ver_frenado').length, 1);
  });
});

test('HU-14.6 · abrir otra vez la misma no cuenta: 60 veces la misma no frena', async () => {
  const { app, falso, ids } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (let vez = 0; vez < 60; vez += 1) assert.equal((await ver(nav, ids[0])).estado, 200, `vez ${vez + 1}`);
    assert.equal(anotaciones(falso, 'ver_frenado').length, 0);
  });
});

test('HU-14.6 · frenada, no se le abre ninguna durante 5 minutos (tampoco una que ya había abierto) y a los 5 minutos sí', async () => {
  const { app, falso, ids, adelantar } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (const id of ids.slice(0, 40)) await ver(nav, id);
    assert.equal((await ver(nav, ids[40])).estado, 429);

    adelantar(5 * MINUTO - 1000);
    assert.equal((await ver(nav, ids[0])).estado, 429, 'una ya abierta, a 4:59 de la espera');
    assert.equal((await ver(nav, ids[41])).estado, 429);

    adelantar(1000);
    assert.equal((await ver(nav, ids[40])).estado, 200, 'a los 5:00 se abre otra vez');
    assert.equal(anotaciones(falso, 'ver_frenado').length, 1);
  });
});

test('HU-14.6 · el freno es por cuenta: Ana frenada no frena a Beto, y Beto tiene sus propias 40', async () => {
  const { app, falso, ids } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor, 'ana');
    const beto = await entrar(servidor, 'beto');
    for (const id of ids.slice(0, 40)) await ver(ana, id);
    assert.equal((await ver(ana, ids[40])).estado, 429);
    for (const id of ids.slice(0, 40)) assert.equal((await ver(beto, id)).estado, 200, `Beto, ${id}`);
    assert.equal((await ver(beto, ids[40])).estado, 429);
    const freno = anotaciones(falso, 'ver_frenado');
    assert.deepEqual(freno.map((f) => f.p_por), ['id-ana', 'id-beto']);
  });
});

test('HU-14.6 · también frenan al administrador y al Desarrollador', async () => {
  const { app, falso, ids } = await preparar();
  await conServidor(app, async (servidor) => {
    for (const quien of ['carla', 'dani']) {
      const nav = await entrar(servidor, quien);
      for (const id of ids.slice(0, 40)) assert.equal((await ver(nav, id)).estado, 200, `${quien}, ${id}`);
      assert.equal((await ver(nav, ids[40])).estado, 429, quien);
    }
    assert.deepEqual(anotaciones(falso, 'ver_frenado').map((f) => f.p_por), ['id-carla', 'id-dani']);
  });
});

test('HU-14.6 · lo que no abre una entrevista por su número no cuenta: las listas y «Buscar» no frenan', async () => {
  const { app, ids } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (let vez = 0; vez < 50; vez += 1) {
      await nav.get('/entrevistas?pestana=entrevistados');
      await nav.enviarJson('/buscar', { texto: 'paciente' });
    }
    for (const id of ids.slice(0, 40)) assert.equal((await ver(nav, id)).estado, 200, `entrevista ${id}`);
  });
});
