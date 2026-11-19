'use strict';

// HU-06.6 y 06.7 · El pedido de rojo (enmienda 6), de punta a punta con el servidor de prueba:
// Ana (en Revisión) pide pasar a rojo una entrevista que Beto está haciendo; Beto (en su formulario)
// confirma o cancela; sin respuesta, a los 3 minutos pasa sola. La base de verdad (database/11) se
// prueba en vivo. Todo es inventado (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');

// 7 de noviembre de 2026 a las 10:00 en Colombia: el pedido vence a las 10:03.
const AHORA = Date.parse('2026-11-07T15:00:00Z');
const JSON_ACCEPT = { accept: 'application/json' };
const json = (respuesta) => JSON.parse(respuesta.texto);
const DIA = '2026-11-06';

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-beto', correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-ceci', correo: 'ceci@prueba.test', contrasena: 'clave-ceci-123', perfil: { nombre: 'CECI PRUEBA', rol: 'usuario', activo: true } },
];

async function preparar() {
  let ahora = AHORA;
  const reloj = () => ahora;
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj });
  await falsa.fabrica(null).guardarCenso(DIA, [{
    cedula: '995003', fecha_ingreso: '2026-11-05', nombre: 'PACIENTE 3 PRUEBA', nombre_busqueda: 'paciente 3 prueba',
    piso: 'UCI', cama: 'Cama 3', dias: 0, orden: 3,
  }]);
  const candidato = [...falsa.base.censos.get(DIA).candidatos.values()][0];
  falsa.decidirComo(candidato.id, 'entrevistar', 'id-ana');
  // Beto está haciendo la entrevista (la abrió hace un minuto).
  const entrevista = Object.assign(falsa.base.entrevistas.get(candidato.clave), {
    enCursoPor: 'id-beto', enCursoDesde: new Date(AHORA - 60 * 1000).toISOString(),
  });
  return { app, ...falsa, candidato, entrevista, adelantar: (ms) => { ahora += ms; } };
}

async function entrar(servidor, quien = 'ana') {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo: `${quien}@prueba.test`, contrasena: `clave-${quien}-123` });
  return nav;
}

/** "Cambiar decisión" a rojo, como el botón de Revisión. */
const pasarARojo = (nav, candidato, extra = {}, cabeceras = JSON_ACCEPT) => nav.post('/revision/decidir', {
  candidato: String(candidato.id), decision: 'no_entrevistar', desde: 'entrevistar', desde_en: candidato.decidido_en, dia: DIA, ...extra,
}, cabeceras);

test('HU-06.6 · en "Ya revisados" se ve "En curso · [nombre]"; al pasarla a rojo se pregunta antes y no cambia nada', async () => {
  const { app, candidato, entrevista, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    const revision = (await ana.get(`/revision?dia=${DIA}`)).texto;
    assert.ok(revision.includes('<p class="candidato__en-curso">En curso · BETO PRUEBA</p>'));
    assert.ok(revision.includes('data-mensaje-pedir-si="No entrevistar"'));
    const respuesta = await pasarARojo(ana, candidato);
    assert.equal(respuesta.estado, 409);
    assert.deepEqual(json(respuesta), { error: 'BETO PRUEBA está haciendo esta entrevista. ¿Pedirle que la pase a «No entrevistar»?', codigo: 'en_curso' });
    assert.equal(candidato.decision, 'entrevistar');
    assert.ok(base.entrevistas.has(candidato.clave));
    assert.equal(base.pedidos.size, 0, 'todavía no se pidió nada');
    assert.equal(entrevista.estado, 'pendiente');
  });
});

test('HU-06.6 · sin JavaScript, la misma pregunta con "No entrevistar" y "Cancelar" (enmienda 8); con el botón, se pide', async () => {
  const { app, candidato, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    const pagina = await pasarARojo(ana, candidato, {}, {});
    assert.equal(pagina.estado, 409);
    assert.ok(pagina.texto.includes('<p>BETO PRUEBA está haciendo esta entrevista. ¿Pedirle que la pase a «No entrevistar»?</p>'));
    assert.ok(pagina.texto.includes('<input type="hidden" name="pedir" value="1">'));
    assert.ok(pagina.texto.includes('<button type="submit" class="boton boton--rojo">No entrevistar</button>'));
    assert.ok(pagina.texto.includes(`<a class="boton boton--secundario" href="/revision?dia=${DIA}">Cancelar</a>`));
    const pedir = await pasarARojo(ana, candidato, { pedir: '1' }, {});
    assert.deepEqual([pedir.estado, pedir.ubicacion], [303, `/revision?dia=${DIA}`]);
    assert.equal(base.pedidos.size, 1);
  });
});

test('HU-06.7 · al pedir: Ana ve "Le avisamos a…" con "Retirar pedido"; Beto lo ve en su formulario', async () => {
  const { app, candidato, entrevista } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    const respuesta = await pasarARojo(ana, candidato, { pedir: '1' });
    assert.equal(respuesta.estado, 200);
    const { pedido } = json(respuesta);
    assert.deepEqual(pedido, {
      id: 501, estadoHref: '/pedidos/501',
      texto: 'Le avisamos a BETO PRUEBA. Si no responde a las 10:03, pasa a «No entrevistar».',
    });
    assert.equal(candidato.decision, 'entrevistar', 'todavía no pasó a rojo');
    // CB-24 · El mismo pedido otra vez: el mismo.
    assert.equal(json(await pasarARojo(ana, candidato, { pedir: '1' })).pedido.id, 501);

    const revision = (await ana.get(`/revision?dia=${DIA}`)).texto;
    assert.ok(revision.includes('<div class="candidato__pedido" data-pedido="/pedidos/501">'));
    assert.ok(revision.includes('<form method="post" action="/pedidos/501/retirar" data-retirar>'));
    assert.ok(revision.includes('>Retirar pedido</button>'));
    assert.deepEqual(json(await ana.get('/pedidos/501', JSON_ACCEPT)), { estado: 'pendiente', texto: null });

    const beto = await entrar(servidor, 'beto');
    const estado = json(await beto.get(`/entrevistas/${entrevista.id}/estado`, JSON_ACCEPT));
    assert.deepEqual(estado, {
      estado: 'pendiente', ir: null,
      pedido: { id: 501, texto: 'ANA PRUEBA quiere pasar a PACIENTE 3 PRUEBA a «No entrevistar». Si no respondes a las 10:03, pasa sola.', responder: '/pedidos/501/responder' },
    });
    const formulario = (await beto.get(`/entrevistas/${entrevista.id}`)).texto;
    assert.ok(formulario.includes('<div id="pedido-rojo" class="aviso entrevista__pedido" role="alert" data-pedido="501">'));
    assert.ok(formulario.includes('<button type="submit" class="boton boton--rojo">Confirmar</button>'));
    assert.ok(formulario.includes('<button type="submit" class="boton boton--secundario">Cancelar, sigo entrevistando</button>'));
    // A Ana (que no la está haciendo) el estado no le muestra el pedido.
    assert.equal(json(await ana.get(`/entrevistas/${entrevista.id}/estado`, JSON_ACCEPT)).pedido, null);
  });
});

test('HU-06.7 · Beto confirma: sale del formulario con "[NOMBRE] pasó a «No entrevistar»." y queda a nombre de Ana', async () => {
  const { app, candidato, entrevista, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    await pasarARojo(ana, candidato, { pedir: '1' });
    const beto = await entrar(servidor, 'beto');
    await beto.get(`/entrevistas/${entrevista.id}`);
    const respuesta = await beto.post('/pedidos/501/responder', { confirmar: 'si', volver: String(entrevista.id) }, JSON_ACCEPT);
    assert.deepEqual(json(respuesta), { ok: true, ir: '/entrevistas?rojo=501' });
    assert.deepEqual([candidato.decision, candidato.decidido_por], ['no_entrevistar', 'id-ana']);
    assert.ok(!base.entrevistas.has(candidato.clave), 'RN-07: la Pendiente se borró');
    assert.ok((await beto.get('/entrevistas?rojo=501')).texto.includes('<p class="aviso aviso--exito" role="status">PACIENTE 3 PRUEBA pasó a «No entrevistar».</p>'));
    assert.deepEqual(json(await ana.get('/pedidos/501', JSON_ACCEPT)), { estado: 'confirmado', texto: '🔴 PACIENTE 3 PRUEBA pasó a «No entrevistar».' });
    assert.equal(json(await beto.get(`/entrevistas/${entrevista.id}/estado`, JSON_ACCEPT)).ir, '/entrevistas?rojo=501');
  });
});

test('HU-06.7 · Beto cancela: sigue entrevistando y Ana ve "[Nombre] canceló: sigue haciendo la entrevista."', async () => {
  const { app, candidato, entrevista, base, adelantar } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    await pasarARojo(ana, candidato, { pedir: '1' });
    const beto = await entrar(servidor, 'beto');
    await beto.get(`/entrevistas/${entrevista.id}`);
    assert.deepEqual(json(await beto.post('/pedidos/501/responder', { confirmar: 'no' }, JSON_ACCEPT)), { ok: true, resultado: 'cancelado' });
    assert.equal(candidato.decision, 'entrevistar');
    assert.equal(base.entrevistas.get(candidato.clave).estado, 'pendiente');
    assert.deepEqual(json(await ana.get('/pedidos/501', JSON_ACCEPT)), { estado: 'cancelado', texto: 'BETO PRUEBA canceló: sigue haciendo la entrevista.' });
    assert.equal(json(await beto.get(`/entrevistas/${entrevista.id}/estado`, JSON_ACCEPT)).pedido, null);

    // Martín, 2026-11-17 · Beto ya dijo que no: Ana no se lo vuelve a pedir en los 15 minutos siguientes.
    for (const pedir of ['', '1']) {
      const otraVez = await pasarARojo(ana, candidato, { pedir });
      assert.deepEqual([otraVez.estado, json(otraVez)], [409, { error: 'BETO PRUEBA canceló: sigue haciendo la entrevista.', codigo: 'pedido_cancelado' }]);
    }
    assert.equal(base.pedidos.size, 1, 'no se creó otro pedido');
    adelantar(15 * 60 * 1000);
    // Pasados los 15 minutos (Beto vuelve a abrirla, así sigue "En curso"), sí se puede pedir otra vez.
    await beto.get(`/entrevistas/${entrevista.id}`);
    assert.equal(json(await beto.post(`/entrevistas/${entrevista.id}/abrir`, {}, JSON_ACCEPT)).ok, true);
    assert.equal(json(await pasarARojo(ana, candidato, { pedir: '1' })).pedido.id, 502);
    // Sin JavaScript, cancelar vuelve al formulario.
    const sinJs = await beto.post('/pedidos/502/responder', { confirmar: 'no', volver: String(entrevista.id) });
    assert.deepEqual([sinJs.estado, sinJs.ubicacion], [303, `/entrevistas/${entrevista.id}`]);
  });
});

test('HU-06.7 · si nadie responde en 3 minutos, pasa sola a rojo a nombre de Ana (a las 2:59, todavía no)', async () => {
  const { app, candidato, entrevista, adelantar } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    await pasarARojo(ana, candidato, { pedir: '1' });
    adelantar(3 * 60 * 1000 - 1000);
    assert.equal(json(await ana.get('/pedidos/501', JSON_ACCEPT)).estado, 'pendiente');
    adelantar(1000);
    assert.deepEqual(json(await ana.get('/pedidos/501', JSON_ACCEPT)), { estado: 'vencido', texto: '🔴 PACIENTE 3 PRUEBA pasó a «No entrevistar».' });
    assert.deepEqual([candidato.decision, candidato.decidido_por], ['no_entrevistar', 'id-ana']);
    const beto = await entrar(servidor, 'beto');
    assert.equal(json(await beto.get(`/entrevistas/${entrevista.id}/estado`, JSON_ACCEPT)).ir, '/entrevistas?rojo=501', 'Beto sale del formulario con el aviso');
    // Responder tarde: ya pasó.
    await beto.get('/entrevistas'); // la página trae el token (cambió al entrar)
    assert.deepEqual(json(await beto.post('/pedidos/501/responder', { confirmar: 'no' }, JSON_ACCEPT)), { ok: true, ir: '/entrevistas?rojo=501' });
  });
});

test('HU-06.7 · Ana retira el pedido; otra persona ve que ya hay uno; si Beto guarda antes, el pedido no sigue', async () => {
  const { app, candidato, entrevista } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    await pasarARojo(ana, candidato, { pedir: '1' });

    const ceci = await entrar(servidor, 'ceci');
    await ceci.get(`/revision?dia=${DIA}`);
    const deCeci = await pasarARojo(ceci, candidato, { pedir: '1' });
    assert.deepEqual([deCeci.estado, json(deCeci).error], [409, 'ANA PRUEBA pidió pasarlo a «No entrevistar». Si no responden a las 10:03, pasa solo.']);
    assert.ok((await ceci.get(`/revision?dia=${DIA}`)).texto.includes('<div class="candidato__pedido">'), 'sin "Retirar": no es suyo');

    assert.deepEqual(json(await ana.post('/pedidos/501/retirar', { dia: DIA }, JSON_ACCEPT)), { ok: true, resultado: 'retirado', texto: null });
    assert.deepEqual(json(await ana.get('/pedidos/501', JSON_ACCEPT)), { estado: 'retirado', texto: null });
    assert.equal(candidato.decision, 'entrevistar');

    // Otro pedido, y Beto guarda la entrevista antes de responder.
    await pasarARojo(ana, candidato, { pedir: '1' });
    const beto = await entrar(servidor, 'beto');
    await beto.get(`/entrevistas/${entrevista.id}`);
    const guardada = await beto.post(`/entrevistas/${entrevista.id}`, {
      edad: '34', fecha_accidente: '2026-11-06', lugar: 'Calle 10', tipo_declaracion: 'C/M', relato: 'Lo de Beto.',
    }, JSON_ACCEPT);
    assert.equal(guardada.estado, 200);
    assert.deepEqual(json(await ana.get('/pedidos/502', JSON_ACCEPT)), { estado: 'sin_efecto', texto: 'El pedido no siguió: la entrevista cambió mientras esperabas.' });
    assert.equal(candidato.decision, 'entrevistar', 'la entrevista quedó hecha');
  });
});

test('PYA tanda 10 · retirar tarde dice qué pasó; si Beto la pasa a rojo él mismo, Ana ve que pasó', async () => {
  const { app, candidato, entrevista, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    await pasarARojo(ana, candidato, { pedir: '1' });
    const beto = await entrar(servidor, 'beto');
    await beto.get(`/entrevistas/${entrevista.id}`);
    await beto.post('/pedidos/501/responder', { confirmar: 'si' }, JSON_ACCEPT);
    assert.deepEqual(json(await ana.post('/pedidos/501/retirar', { dia: DIA }, JSON_ACCEPT)),
      { ok: true, resultado: 'confirmado', texto: '🔴 PACIENTE 3 PRUEBA pasó a «No entrevistar».' });
  });

  // Otro paciente: Ana lo pide y Beto, que lo está haciendo, lo pasa a rojo directo en Revisión.
  const otro = await preparar();
  await conServidor(otro.app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    await pasarARojo(ana, otro.candidato, { pedir: '1' });
    const beto = await entrar(servidor, 'beto');
    await beto.get(`/revision?dia=${DIA}`);
    assert.deepEqual(json(await pasarARojo(beto, otro.candidato)), { ok: true });
    assert.equal(otro.base.pedidos.get(501).motivo, 'rojo');
    assert.deepEqual(json(await ana.get('/pedidos/501', JSON_ACCEPT)), { estado: 'sin_efecto', texto: '🔴 PACIENTE 3 PRUEBA pasó a «No entrevistar».' });
  });
  assert.equal(base.pedidos.get(501).estado, 'confirmado');
});

test('PYA tanda 10 · con "Abrir igual" el rojo se le sigue pidiendo a Beto, y solo Beto marca Salió', async () => {
  const { app, candidato, entrevista, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const ceci = await entrar(servidor, 'ceci');
    await ceci.get(`/entrevistas/${entrevista.id}?igual=1`);
    const { desde } = json(await ceci.post(`/entrevistas/${entrevista.id}/abrir`, { igual: '1' }, JSON_ACCEPT));
    assert.deepEqual([entrevista.enCursoPor, entrevista.previoPor], ['id-ceci', 'id-beto'], 'queda anotado a quién se le quitó');

    // Ceci no la pasa a rojo directo: se le pide a Beto.
    assert.ok((await ceci.get(`/revision?dia=${DIA}`)).texto.includes('<p class="candidato__en-curso">En curso · BETO PRUEBA</p>'));
    assert.deepEqual(json(await pasarARojo(ceci, candidato)), {
      error: 'BETO PRUEBA está haciendo esta entrevista. ¿Pedirle que la pase a «No entrevistar»?', codigo: 'en_curso',
    });
    const pedido = json(await pasarARojo(ceci, candidato, { pedir: '1' })).pedido;
    assert.equal(pedido.texto, 'Le avisamos a BETO PRUEBA. Si no responde a las 10:03, pasa a «No entrevistar».');
    assert.equal(base.pedidos.get(pedido.id).para, 'id-beto');
    assert.equal(candidato.decision, 'entrevistar');

    // Martín, 2026-11-17 · Ni Ceci ni Ana marcan Salió mientras Beto la está haciendo.
    const salio = await ceci.post(`/entrevistas/${entrevista.id}/salio`, {}, JSON_ACCEPT);
    assert.deepEqual([salio.estado, json(salio).error], [409, 'BETO PRUEBA está haciendo esta entrevista. Solo esa persona puede marcar «Salió».']);
    const ana = await entrar(servidor);
    const pagina = await ana.get(`/entrevistas/${entrevista.id}/salio`);
    assert.equal(pagina.estado, 409, 'sin JavaScript, tampoco: ni siquiera pregunta');
    assert.ok(pagina.texto.includes('CECI PRUEBA está haciendo esta entrevista. Solo esa persona puede marcar «Salió».'));
    assert.equal(entrevista.estado, 'pendiente');

    // Mientras Ceci también la tiene abierta, Beto tampoco. Cuando Ceci sale del formulario, Beto sí
    // (y con eso el pedido no sigue).
    const beto = await entrar(servidor, 'beto');
    await beto.get(`/entrevistas/${entrevista.id}`);
    assert.equal((await beto.post(`/entrevistas/${entrevista.id}/salio`, {}, JSON_ACCEPT)).estado, 409);
    await ceci.get(`/entrevistas/${entrevista.id}?igual=1`);
    assert.equal((await ceci.post(`/entrevistas/${entrevista.id}/soltar`, { desde })).estado, 204);
    assert.equal(json(await beto.post(`/entrevistas/${entrevista.id}/salio`, {}, JSON_ACCEPT)).ok, true);
    assert.deepEqual([entrevista.estado, entrevista.enCursoPor, entrevista.previoPor], ['salio', null, null]);
    assert.equal(base.pedidos.get(pedido.id).motivo, 'salio');
  });
});

test('base · solo responde quien la está haciendo y solo retira quien pidió; todo pide el token', async () => {
  const { app, candidato } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get(`/revision?dia=${DIA}`);
    await pasarARojo(ana, candidato, { pedir: '1' });
    assert.equal((await ana.post('/pedidos/501/responder', { confirmar: 'si' }, JSON_ACCEPT)).estado, 404, 'Ana no responde su propio pedido');
    const beto = await entrar(servidor, 'beto');
    await beto.get('/entrevistas');
    assert.equal((await beto.post('/pedidos/501/retirar', {}, JSON_ACCEPT)).estado, 404, 'Beto no retira el de Ana');
    assert.equal((await beto.post('/pedidos/501/responder', { confirmar: 'tal vez' }, JSON_ACCEPT)).estado, 400);
    assert.equal((await beto.post('/pedidos/501/responder', { confirmar: 'si', _csrf: 'otro' }, JSON_ACCEPT)).estado, 403);
    assert.equal(candidato.decision, 'entrevistar', 'nada de eso cambió algo');
    assert.equal((await beto.get('/pedidos/999', JSON_ACCEPT)).estado, 404);
    assert.equal((await pasarARojo(ana, candidato, { pedir: 'si' })).estado, 400, 'pedir solo es "1"');
  });
});
