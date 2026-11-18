'use strict';

// HU-10 · Marcar que el paciente salió y deshacerlo (enmienda 6), de punta a punta con el servidor de
// prueba (Supabase y base falsos). Las funciones de verdad (database/11) se prueban en vivo.
// Todo es inventado (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');

// 7 de noviembre de 2026 a las 10:00 en Colombia.
const AHORA = Date.parse('2026-11-07T15:00:00Z');
const JSON_ACCEPT = { accept: 'application/json' };
const json = (respuesta) => JSON.parse(respuesta.texto);
const HORA = 60 * 60 * 1000;

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-beto', correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
];

const paciente = (orden) => ({
  cedula: `99400${orden}`, fecha_ingreso: '2026-11-05', nombre: `PACIENTE ${orden} PRUEBA`, nombre_busqueda: `paciente ${orden} prueba`,
  piso: 'UCI', cama: `Cama ${orden}`, dias: 0, orden,
});

async function preparar() {
  let ahora = AHORA;
  const reloj = () => ahora;
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj });
  await falsa.fabrica(null).guardarCenso('2026-11-06', [paciente(3), paciente(4)]);
  const verde = (cedula) => {
    const c = [...falsa.base.censos.get('2026-11-06').candidatos.values()].find((x) => x.cedula === cedula);
    falsa.decidirComo(c.id, 'entrevistar', 'id-ana');
    return falsa.base.entrevistas.get(c.clave);
  };
  return { app, ...falsa, verde, adelantar: (ms) => { ahora += ms; } };
}

async function entrar(servidor) {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'clave-ana-123' });
  return nav;
}

test('HU-10.1 · cada pendiente y el formulario tienen "Salió", que pregunta antes, dentro de la página', async () => {
  const { app, verde } = await preparar();
  const e = verde('994003');
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const lista = (await nav.get('/entrevistas')).texto;
    assert.ok(lista.includes(`href="/entrevistas/${e.id}/salio" data-confirmar`));
    assert.ok(lista.includes('data-pregunta="¿Marcar que PACIENTE 3 PRUEBA salió sin entrevista?" data-si="Sí, salió"'));
    assert.ok(lista.includes('data-no="Cancelar"'));
    assert.ok(lista.includes('<dialog id="dialogo" class="dialogo"'), 'RNF-11: la pregunta es de la página');
    assert.ok(lista.includes('<script src="/js/dialogo.js" defer></script>'));
    const formulario = (await nav.get(`/entrevistas/${e.id}`)).texto;
    assert.match(formulario, new RegExp(`<a id="salio" class="boton boton--secundario" href="/entrevistas/${e.id}/salio" data-confirmar`));
    // HU-06.7 · El lugar de la pregunta del pedido está siempre, escondido mientras no hay pedido (PYA tanda 10).
    assert.ok(formulario.includes('<div id="pedido-rojo" class="aviso entrevista__pedido" role="alert" hidden>'));
    assert.ok(formulario.includes(`<input type="hidden" name="volver" value="${e.id}">`));
  });
});

test('HU-10.1 · sin JavaScript, "Salió" lleva a una página que pregunta; GET no cambia nada', async () => {
  const { app, verde } = await preparar();
  const e = verde('994003');
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const pagina = await nav.get(`/entrevistas/${e.id}/salio`);
    assert.equal(pagina.estado, 200);
    assert.ok(pagina.texto.includes('<h1 id="titulo-confirmar" class="confirmar__pregunta">¿Marcar que PACIENTE 3 PRUEBA salió sin entrevista?</h1>'));
    assert.ok(pagina.texto.includes(`<form class="acciones" method="post" action="/entrevistas/${e.id}/salio">`));
    assert.ok(pagina.texto.includes('<button type="submit" class="boton">Sí, salió</button>'));
    assert.ok(pagina.texto.includes('<a class="boton boton--secundario" href="/entrevistas">Cancelar</a>'));
    assert.ok(pagina.texto.includes('<link rel="stylesheet" href="/css/paginas/confirmar.css">'), 'CL-12');
    assert.equal(e.estado, 'pendiente', 'solo preguntó');

    const marcar = await nav.post(`/entrevistas/${e.id}/salio`);
    assert.deepEqual([marcar.estado, marcar.ubicacion], [303, `/entrevistas?salio=${e.id}`]);
    assert.deepEqual([e.estado, e.salioPor], ['salio', 'id-ana']);
    const vuelta = (await nav.get(marcar.ubicacion)).texto;
    assert.ok(vuelta.includes('<p class="aviso aviso--exito" role="status">PACIENTE 3 PRUEBA pasó a «Salieron».</p>'));
    assert.ok(vuelta.includes('Pendientes (0)'));
  });
});

test('HU-10.1 · con JavaScript: Salió responde adónde ir; el aviso solo sale si de verdad salió', async () => {
  const { app, verde } = await preparar();
  const e = verde('994003');
  const otra = verde('994004');
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/entrevistas');
    const respuesta = await nav.post(`/entrevistas/${e.id}/salio`, {}, JSON_ACCEPT);
    assert.deepEqual(json(respuesta), { ok: true, ir: `/entrevistas?salio=${e.id}` });
    // CB-24 · el mismo toque otra vez: ok.
    assert.equal((await nav.post(`/entrevistas/${e.id}/salio`, {}, JSON_ACCEPT)).estado, 200);
    // El aviso no se arma con un id que no salió.
    assert.ok(!(await nav.get(`/entrevistas?salio=${otra.id}`)).texto.includes('pasó a «Salieron»'));
    assert.ok(!(await nav.get('/entrevistas?salio=abc')).texto.includes('pasó a'));
  });
});

test('HU-10.1 · no se marca Salió en una ya hecha, ya salida por otra persona o que ya no existe', async () => {
  const { app, verde, decidirComo } = await preparar();
  const hecha = Object.assign(verde('994003'), { estado: 'entrevistado', entrevistadoPor: 'id-beto' });
  const salida = Object.assign(verde('994004'), { estado: 'salio', salioPor: 'id-beto', salioEn: new Date(AHORA).toISOString() });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/entrevistas');
    const r1 = await nav.post(`/entrevistas/${hecha.id}/salio`, {}, JSON_ACCEPT);
    assert.deepEqual([r1.estado, json(r1).error], [409, 'BETO PRUEBA guardó esta entrevista hace un momento. Recarga para ver sus datos.']);
    const r2 = await nav.post(`/entrevistas/${salida.id}/salio`, {}, JSON_ACCEPT);
    assert.deepEqual([r2.estado, json(r2).error], [409, 'BETO PRUEBA ya marcó que este paciente salió.']);
    decidirComo(salida.candidatoId, 'no_entrevistar', 'id-beto');
    const r3 = await nav.post(`/entrevistas/${salida.id}/salio`, {}, JSON_ACCEPT);
    assert.deepEqual([r3.estado, json(r3).error], [409, 'Esta entrevista ya no existe: alguien la marcó como «No entrevistar».']);
    assert.equal((await nav.get(`/entrevistas/${hecha.id}/salio`)).estado, 409, 'ni la página que pregunta');
    assert.equal((await nav.get('/entrevistas/999999/salio')).estado, 404);
  });
});

test('HU-10.2 · en Salieron, "Deshacer" pregunta y la devuelve a Pendientes con su aviso', async () => {
  const { app, verde } = await preparar();
  const e = Object.assign(verde('994003'), { estado: 'salio', salioPor: 'id-beto', salioEn: new Date(AHORA - HORA).toISOString() });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const salieron = (await nav.get('/entrevistas?pestana=salieron')).texto;
    assert.ok(salieron.includes(`href="/entrevistas/${e.id}/deshacer" data-confirmar`));
    assert.ok(salieron.includes('data-pregunta="¿Devolver a PACIENTE 3 PRUEBA a «Pendientes»?" data-si="Sí, devolver"'));
    assert.ok(!salieron.includes('Ya no se puede deshacer.'));

    const pagina = (await nav.get(`/entrevistas/${e.id}/deshacer`)).texto;
    assert.ok(pagina.includes('¿Devolver a PACIENTE 3 PRUEBA a «Pendientes»?'));
    assert.ok(pagina.includes('<a class="boton boton--secundario" href="/entrevistas?pestana=salieron">Cancelar</a>'));
    assert.equal(e.estado, 'salio', 'GET solo pregunta');

    const respuesta = await nav.post(`/entrevistas/${e.id}/deshacer`, {}, JSON_ACCEPT);
    assert.deepEqual(json(respuesta), { ok: true, ir: `/entrevistas?deshecho=${e.id}` });
    assert.deepEqual([e.estado, e.salioPor], ['pendiente', null]);
    const vuelta = (await nav.get(`/entrevistas?deshecho=${e.id}`)).texto;
    assert.ok(vuelta.includes('PACIENTE 3 PRUEBA volvió a «Pendientes».'));
    assert.ok(vuelta.includes('Pendientes (1)'));
  });
});

test('HU-10.2 · pasados 3 días ya no se puede deshacer: la fila lo dice y el servidor tampoco lo deja', async () => {
  const { app, verde } = await preparar();
  // Se marcó hace 71:59 (todavía se puede); después, hace 72:00 (ya no). El reloj no se adelanta:
  // adelantarlo 3 días cerraría la sesión por inactividad (HU-01.6).
  const e = Object.assign(verde('994003'), { estado: 'salio', salioPor: 'id-beto', salioEn: new Date(AHORA - 72 * HORA + 60 * 1000).toISOString() });
  const dia = '2026-11-04'; // en Colombia, el día en que se marcó
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    assert.ok((await nav.get(`/entrevistas?pestana=salieron&dia=${dia}`)).texto.includes(`/entrevistas/${e.id}/deshacer`));
    e.salioEn = new Date(AHORA - 72 * HORA).toISOString();
    const salieron = (await nav.get(`/entrevistas?pestana=salieron&dia=${dia}`)).texto;
    assert.ok(salieron.includes('<span class="fila-entrevista__bloqueado">Ya no se puede deshacer.</span>'));
    assert.ok(!salieron.includes(`/entrevistas/${e.id}/deshacer`));
    assert.equal((await nav.get(`/entrevistas/${e.id}/deshacer`)).estado, 409);
    const respuesta = await nav.post(`/entrevistas/${e.id}/deshacer`, {}, JSON_ACCEPT);
    assert.deepEqual([respuesta.estado, json(respuesta).error], [409, 'Ya no se puede deshacer.']);
    assert.equal(e.estado, 'salio');
  });
});

test('Martín 2026-11-17 · un Salió de más de 3 días tampoco se cambia en Revisión (rojo y después verde lo devolvían)', async () => {
  const { app, verde, buscar } = await preparar();
  const e = Object.assign(verde('994003'), { estado: 'salio', salioPor: 'id-beto', salioEn: new Date(AHORA - 72 * HORA).toISOString() });
  const { candidato } = buscar(e.candidatoId);
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const revision = (await nav.get('/revision?dia=2026-11-06')).texto;
    assert.ok(revision.includes('<p class="aviso">Salió hace más de 3 días: ya no se puede cambiar.</p>'));
    assert.ok(!revision.includes(`name="candidato" value="${candidato.id}"`), 'sin el botón para cambiarla');
    const rojo = await nav.post('/revision/decidir', {
      candidato: String(candidato.id), decision: 'no_entrevistar', desde: 'entrevistar', desde_en: candidato.decidido_en, dia: '2026-11-06',
    }, JSON_ACCEPT);
    assert.deepEqual([rojo.estado, json(rojo)], [409, { error: 'Salió hace más de 3 días: ya no se puede cambiar.', codigo: 'salio_bloqueado' }]);
    assert.deepEqual([candidato.decision, e.estado], ['entrevistar', 'salio'], 'no cambió nada');

    // A las 71:59 todavía se puede (como Deshacer).
    e.salioEn = new Date(AHORA - 72 * HORA + 60 * 1000).toISOString();
    assert.ok(!(await nav.get('/revision?dia=2026-11-06')).texto.includes('Salió hace más de 3 días'));
  });
});

test('RNF-06 · Salió y Deshacer piden el token; sin sesión, al login', async () => {
  const { app, verde } = await preparar();
  const e = verde('994003');
  await conServidor(app, async (servidor) => {
    const sinSesion = await crearNavegador(servidor).get(`/entrevistas/${e.id}/salio`);
    assert.deepEqual([sinSesion.estado, sinSesion.ubicacion], [303, '/login']);
    const nav = await entrar(servidor);
    await nav.get('/entrevistas');
    assert.equal((await nav.post(`/entrevistas/${e.id}/salio`, { _csrf: 'otro' }, JSON_ACCEPT)).estado, 403);
    assert.equal(e.estado, 'pendiente');
    assert.equal((await nav.post(`/entrevistas/${e.id}/deshacer`, { _csrf: 'otro' }, JSON_ACCEPT)).estado, 403);
  });
});
