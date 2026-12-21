'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');
const { camposObligatorios } = require('./ayudantes/obligatorios');

// 7 de noviembre de 2026 a las 10:00 en Colombia: "hoy" es 2026-11-07.
const AHORA = Date.parse('2026-11-07T15:00:00Z');
const JSON_ACCEPT = { accept: 'application/json' };
const json = (respuesta) => JSON.parse(respuesta.texto);
const NUEVA = '/entrevistas/nueva';
const VOLVER = '/entrevistas?pestana=entrevistados&guardada=1';
const PREGUNTA = 'Entrevista nueva: confirma que todos los datos están correctos.';

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
];

const paciente = (orden, piso) => ({
  cedula: `99300${orden}`, fecha_ingreso: '2026-11-05', nombre: `PACIENTE ${orden} PRUEBA`, nombre_busqueda: `paciente ${orden} prueba`,
  piso, cama: `Cama ${orden}`, dias: 0, orden,
});

// Un paciente que no salió en el censo, escrito a mano (con puntos y minúsculas, como se escribe de afán).
const aMano = (extra = {}) => ({
  piso: ' Urgencias ', cama: 'Camilla 4', nombre: 'luis  prueba nuevo', cedula: '99.555.001',
  edad: '41', fecha_accidente: '2026-11-07', hora_accidente: '07:15', lugar: 'Avenida Prueba', direccion: 'Barrio Prueba',
  telefono: '3001234567', tipo_declaracion: 'C/M', relato: 'Llegó después del censo.\r\nVenía en moto.', placa: 'xyz 98a',
  ...extra,
});

async function preparar() {
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj: () => AHORA });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj: () => AHORA });
  await falsa.fabrica(null).guardarCenso('2026-11-06', [paciente(3, 'UCI')]);
  const verde = (cedula) => {
    const c = [...falsa.base.censos.get('2026-11-06').candidatos.values()].find((x) => x.cedula === cedula);
    falsa.decidirComo(c.id, 'entrevistar', 'id-ana');
    return falsa.base.entrevistas.get(c.clave);
  };
  return { app, ...falsa, verde };
}

async function entrar(servidor) {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'clave-ana-123' });
  // Para tener el token anti-falsificación de la sesión nueva.
  await nav.get(NUEVA);
  return nav;
}

/** Con JavaScript: primero la revisión, y con la respuesta "confirmar", otra vez con confirmado=si. */
async function guardarConJs(nav, campos) {
  const primera = await nav.post(NUEVA, campos, JSON_ACCEPT);
  assert.equal(primera.estado, 200);
  assert.deepEqual(json(primera), { confirmar: true });
  return nav.post(NUEVA, { ...campos, confirmado: 'si' }, JSON_ACCEPT);
}

test('HU-16.1 · "Nueva entrevista" en Entrevistas abre el formulario: primero Servicio, Cama, Nombre y Cédula, y debajo los de HU-09.2', async () => {
  const { app } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const lista = (await nav.get('/entrevistas')).texto;
    assert.ok(lista.includes('<a class="boton boton--secundario" href="/entrevistas/nueva">Nueva entrevista</a>'));

    const { estado, texto } = await nav.get(NUEVA);
    assert.equal(estado, 200);
    assert.ok(texto.includes('<h1 id="titulo-entrevista">Nueva entrevista</h1>'));
    assert.ok(texto.includes('action="/entrevistas/nueva"') && texto.includes('data-modo="nueva"'));
    const orden = ['for="piso">Servicio<', 'for="cama">Cama<', 'for="nombre">Nombre<', 'for="cedula">Cédula<', 'for="edad">Edad<', 'for="placa">Placa<']
      .map((rotulo) => texto.indexOf(rotulo));
    assert.ok(orden.every((posicion) => posicion > 0), 'están todos');
    assert.deepEqual([...orden].sort((a, b) => a - b), orden, 'en ese orden');
    assert.ok(!texto.includes('<dl class="paciente">'), 'sin la ficha fija de un paciente del censo');
    assert.ok(!texto.includes('id="pedido-rojo"'), 'una nueva no tiene pedido de rojo');
    assert.ok(!texto.includes('id="salio"'), 'ni "Salió"');
    assert.ok(texto.includes(`data-mensaje-nueva="${PREGUNTA}"`));
    assert.ok(texto.includes('<script src="/js/dialogo.js" defer></script>') && texto.includes('<script src="/js/entrevista.js" defer></script>'));
  });
});

test('HU-16.2 · con JavaScript: primero la pregunta y, al confirmar, queda Entrevistado y sale en Entrevistados de hoy con "Sin censo"', async () => {
  const { app, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const guardada = await guardarConJs(nav, aMano());
    assert.equal(guardada.estado, 200);
    assert.deepEqual(json(guardada), { ok: true, ir: VOLVER });

    assert.equal(base.nuevas.length, 1, 'se guardó una sola vez: la primera vuelta solo pregunta');
    assert.deepEqual(base.nuevas[0].paciente, {
      piso: 'Urgencias', cama: 'Camilla 4', nombre: 'LUIS PRUEBA NUEVO', cedula: '99555001', nombre_busqueda: 'luis prueba nuevo',
    }, 'limpio como el censo: sin espacios de más, el nombre en mayúsculas y la cédula sin puntos');
    assert.equal(base.nuevas[0].datos.placa, 'XYZ98A');

    const lista = (await nav.get(VOLVER)).texto;
    assert.ok(lista.includes('role="status" data-flotante>Entrevista guardada.</p>'));
    assert.ok(lista.includes('<span class="fila-entrevista__cama">Camilla 4 · Urgencias</span>'));
    assert.ok(lista.includes('<span class="fila-entrevista__quien">Sin censo · ANA PRUEBA · 10:00</span>'));
  });
});

test('HU-16.2 · sin JavaScript: la pregunta en una página aparte; "Revisar" vuelve con todo y "Guardar" la guarda', async () => {
  const { app, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const pregunta = await nav.post(NUEVA, aMano());
    assert.equal(pregunta.estado, 200);
    assert.ok(pregunta.texto.includes(`<h1 id="titulo-confirmar" class="confirmar__pregunta">${PREGUNTA}</h1>`));
    assert.ok(pregunta.texto.includes('<div><dt>Cédula</dt><dd>99555001</dd></div>'), 'el resumen de lo que se va a guardar');
    assert.ok(pregunta.texto.includes('<div><dt>Fecha del accidente</dt><dd>2026/11/07</dd></div>'), 'enmienda 32: la fecha del resumen, año primero');
    assert.ok(pregunta.texto.includes('<input type="hidden" name="cedula" value="99.555.001">'), 'lo escrito viaja escondido');
    assert.ok(pregunta.texto.includes('<textarea name="relato" hidden>Llegó después del censo.\r\nVenía en moto.</textarea>'), 'el relato con sus saltos de línea');
    assert.ok(pregunta.texto.includes('<button type="submit" class="boton" name="confirmado" value="si">Guardar</button>'));
    assert.ok(pregunta.texto.includes('<button type="submit" class="boton boton--secundario" name="revisar" value="si">Revisar</button>'));
    assert.equal(base.nuevas.length, 0, 'todavía no se guarda nada');

    const revisar = await nav.post(NUEVA, { ...aMano(), revisar: 'si' });
    assert.equal(revisar.estado, 200);
    assert.ok(revisar.texto.includes('<h1 id="titulo-entrevista">Nueva entrevista</h1>'));
    assert.ok(revisar.texto.includes('value="99.555.001"') && revisar.texto.includes('value="Camilla 4"'), 'con todo lo escrito');
    assert.equal(base.nuevas.length, 0);

    const guardar = await nav.post(NUEVA, { ...aMano(), confirmado: 'si' });
    assert.deepEqual([guardar.estado, guardar.ubicacion], [303, VOLVER]);
    assert.equal(base.nuevas.length, 1);
  });
});

test('HU-16.3 · si falta un dato del paciente o uno obligatorio, no se guarda y cada campo dice qué falta', async () => {
  const { app, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const faltan = await nav.post(NUEVA, aMano({ piso: '', nombre: '   ', cedula: '', relato: '', placa: '' }), JSON_ACCEPT);
    assert.equal(faltan.estado, 422);
    assert.deepEqual(json(faltan), {
      errores: { piso: 'Falta este dato.', nombre: 'Falta este dato.', cedula: 'Falta este dato.', relato: 'Falta este dato.', placa: 'Falta este dato.' },
      primero: 'piso',
    });
    const mala = await nav.post(NUEVA, aMano({ cedula: 'CC-12345' }), JSON_ACCEPT);
    assert.deepEqual(json(mala), { errores: { cedula: 'La cédula tiene hasta 20 letras o números.' }, primero: 'cedula' });
    // Aunque llegue "confirmado", con un error no se guarda.
    await nav.post(NUEVA, { ...aMano({ cama: '' }), confirmado: 'si' }, JSON_ACCEPT);
    assert.equal(base.nuevas.length, 0);

    const pagina = await nav.post(NUEVA, aMano({ cama: '' }));
    assert.equal(pagina.estado, 422);
    assert.ok(pagina.texto.includes('<p id="error-cama" class="campo__error">Falta este dato.</p>'));
    assert.ok(pagina.texto.includes('value="99.555.001"') && pagina.texto.includes('value=" Urgencias "'), 'lo escrito sigue ahí, tal cual');
  });
});

test('HU-16.4 · si esa cédula ya tiene una entrevista pendiente, no se crea otra y sale el enlace para abrirla', async () => {
  const { app, base, verde } = await preparar();
  const pendiente = verde('993003');
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const repetida = await guardarConJs(nav, aMano({ cedula: '993003' }));
    assert.equal(repetida.estado, 409);
    assert.deepEqual(json(repetida), {
      error: 'Este paciente ya tiene una entrevista pendiente.',
      enlace: { href: `/entrevistas/${pendiente.id}`, texto: 'Abrir la entrevista pendiente' },
      codigo: 'pendiente',
    });
    assert.equal(base.sinCenso.candidatos.size, 0, 'no se creó nada');

    const sinJs = await nav.post(NUEVA, { ...aMano({ cedula: '993003' }), confirmado: 'si' });
    assert.equal(sinJs.estado, 409);
    assert.ok(sinJs.texto.includes('Este paciente ya tiene una entrevista pendiente.'));
    assert.ok(sinJs.texto.includes(`<a class="boton boton--secundario" href="/entrevistas/${pendiente.id}">Abrir la entrevista pendiente</a>`));
  });
});

test('HU-16.4 · la misma cédula dos veces el mismo día: la segunda no se crea y lleva a ver la primera', async () => {
  const { app } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await guardarConJs(nav, aMano());
    const otra = await guardarConJs(nav, aMano({ relato: 'Otra vez.' }));
    assert.equal(otra.estado, 409);
    const { error, enlace } = json(otra);
    assert.equal(error, 'Este paciente ya tiene una entrevista de hoy.');
    assert.match(enlace.href, /^\/entrevistas\/\d+\/ver$/);
    assert.equal(enlace.texto, 'Ver la entrevista');
  });
});

test('HU-16.5 · se busca y se ve como las demás, con "Sin censo"; y no aparece en Revisión', async () => {
  const { app } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await guardarConJs(nav, aMano());
    const { resultados } = JSON.parse((await nav.enviarJson('/buscar', { texto: '99555' })).texto);
    assert.equal(resultados.length, 1);
    assert.equal(resultados[0].linea, 'Entrevistado · Urgencias · Camilla 4 · Sin censo');

    const ver = (await nav.get(`/entrevistas/${resultados[0].id}/ver`)).texto;
    assert.ok(ver.includes('<span class="ver__valor" id="valor-censo">Sin censo</span>'));
    assert.ok(!ver.includes('data-copiar="Sin censo"'), '"Sin censo" no se copia');

    const revision = (await nav.get('/revision?dia=2026-11-06')).texto;
    assert.ok(!revision.includes('LUIS PRUEBA NUEVO'), 'no es un candidato de ningún censo');
  });
});

test('HU-16.5 · al corregirla también se arreglan sus 4 datos del paciente, y el historial dice cuáles', async () => {
  const { app, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const { ir } = json(await guardarConJs(nav, aMano()));
    assert.equal(ir, VOLVER);
    const id = [...base.entrevistas.values()].find((e) => base.sinCenso.candidatos.get('99555001|2026-11-07')?.id === e.candidatoId).id;

    const formulario = (await nav.get(`/entrevistas/${id}/corregir`)).texto;
    assert.ok(formulario.includes('<legend class="campo__nombre">Paciente</legend>'));
    assert.ok(formulario.includes('value="LUIS PRUEBA NUEVO"') && formulario.includes('value="99555001"'));

    const corregida = await nav.post(`/entrevistas/${id}/corregir`, {
      ...aMano({ cama: 'Camilla 6', cedula: '99555002' }), version: '2',
    }, JSON_ACCEPT);
    assert.equal(corregida.estado, 200);
    assert.equal(json(corregida).ok, true);
    const c = base.sinCenso.candidatos.get('99555002|2026-11-07');
    assert.equal(c?.cama, 'Camilla 6');
    assert.deepEqual(base.historial.at(-1).campos, ['cama', 'cedula'], 'solo los nombres de los campos (CL-02)');

    const faltaCama = await nav.post(`/entrevistas/${id}/corregir`, { ...aMano({ cama: '' }), version: '3' }, JSON_ACCEPT);
    assert.deepEqual(json(faltaCama), { errores: { cama: 'Falta este dato.' }, primero: 'cama' });
  });
});

test('HU-16.5 · una entrevista de un censo se corrige sin los datos del paciente: no se pueden cambiar', async () => {
  const { app, verde } = await preparar();
  const e = verde('993003');
  Object.assign(e, {
    estado: 'entrevistado', entrevistadoPor: 'id-ana', entrevistadoEn: '2026-11-07T14:00:00Z', version: 2,
    datos: { edad: 41, fecha_accidente: '2026-11-07', hora_accidente: null, lugar: 'Avenida Prueba', direccion: null, telefono: null,
      tipo_declaracion: 'C/M', relato: 'Del censo.', placa: null, placa_no_sabe: true },
  });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const formulario = (await nav.get(`/entrevistas/${e.id}/corregir`)).texto;
    assert.ok(!formulario.includes('<legend class="campo__nombre">Paciente</legend>'));
    assert.ok(formulario.includes('<dl class="paciente">'));
  });
});

test('HU-16.7 · el historial dice quién la creó y cuándo; la puede hacer una cuenta de rol Usuario', async () => {
  const { app, base } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await guardarConJs(nav, aMano());
    const creada = base.historial.find((h) => h.accion === 'sin_censo');
    assert.equal(creada.por, 'id-ana', 'Ana es de rol Usuario');
    assert.equal(creada.en, new Date(AHORA).toISOString());
  });
});

test('RNF-17 · HU-16 · Nueva entrevista: el paciente a mano (Servicio, Cama, Nombre y Cédula) y los de RN-10 llevan «*»', async () => {
  const { app } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const { texto } = await nav.get(NUEVA);
    assert.deepEqual(camposObligatorios(texto), [
      { nombre: 'Servicio', requerido: true },
      { nombre: 'Cama', requerido: true },
      { nombre: 'Nombre', requerido: true },
      { nombre: 'Cédula', requerido: true },
      { nombre: 'Edad', requerido: true },
      { nombre: 'Fecha del accidente', requerido: true },
      { nombre: 'Lugar del accidente', requerido: true },
      { nombre: 'Declaración', requerido: true },
      { nombre: 'Relato', requerido: true },
      { nombre: 'Placa', requerido: true },
    ]);
  });
});
