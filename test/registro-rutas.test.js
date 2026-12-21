'use strict';

// Enmienda 21: el rol Desarrollador, el registro de movimientos (RN-16) y su pantalla (HU-17).

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { crearApp } = require('../app');
const { crearDatos } = require('../lib/datos');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearCuentasFalsas } = require('./ayudantes/cuentas-falsas');

const LUIS = 'aaaaaaaa-0000-4000-8000-000000000001';
const ANA = 'aaaaaaaa-0000-4000-8000-000000000002';
const DANI = 'aaaaaaaa-0000-4000-8000-000000000005';
const SOFI = 'aaaaaaaa-0000-4000-8000-000000000006';

const SIN_PERMISO = 'No tienes permiso para ver esta página.';
const SIN_PERMISO_CUENTA = 'No tienes permiso para cambiar esta cuenta.';

const cuentas = () => [
  { id: LUIS, correo: 'luis@prueba.test', contrasena: 'clave-luis-123', perfil: { nombre: 'LUIS PRUEBA', rol: 'administrador', activo: true } },
  { id: ANA, correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: DANI, correo: 'dani@prueba.test', contrasena: 'clave-dani-123', perfil: { nombre: 'DANI PRUEBA', rol: 'desarrollador', activo: true } },
  { id: SOFI, correo: 'sofi@prueba.test', contrasena: 'clave-sofi-123', perfil: { nombre: 'SOFI PRUEBA', rol: 'desarrollador', activo: false } },
];

// Lo que devolvería la base: un movimiento, una entrevista guardada (con su paciente) y una decisión del historial.
const FILAS = [
  {
    en: '2026-12-03T14:05:00Z', origen: 'registro', accion: 'restablecer_contrasena', quien: 'LUIS PRUEBA', rol: 'administrador',
    cuenta: 'ANA PRUEBA', correo: null, cedula: null, paciente: null, ip: '10.0.0.7', detalle: null,
  },
  {
    en: '2026-12-03T13:30:00Z', origen: 'registro', accion: 'guardar_entrevista', quien: 'ANA PRUEBA', rol: 'usuario',
    cuenta: null, correo: null, cedula: '99123456', paciente: 'PEÑA PRUEBA', ip: '10.0.0.8', detalle: null,
  },
  {
    en: '2026-12-03T12:00:00Z', origen: 'historial', accion: 'rojo', quien: 'ANA PRUEBA', rol: 'usuario',
    cuenta: null, correo: null, cedula: '99777888', paciente: 'TST <b>ROJO</b>', ip: null, detalle: { antes: 'entrevistar' },
  },
  {
    en: '2026-12-03T11:00:00Z', origen: 'registro', accion: 'cambio_en_base', quien: null, rol: null,
    cuenta: 'SOFI PRUEBA', correo: 'sofi@prueba.test', cedula: null, paciente: null, ip: null,
    detalle: { operacion: 'update', antes: { rol: 'desarrollador', activo: true }, despues: { rol: 'desarrollador', activo: false } },
  },
];

function preparar({ filas = FILAS } = {}) {
  const falso = crearSupabaseFalso(cuentas());
  const falsas = crearCuentasFalsas(falso);
  const pedidos = { vistas: [], descargas: [] };
  const fabricaDeDatos = (cliente) => ({
    ...crearDatos(cliente),
    async registroEntre(desde, hasta) {
      pedidos.vistas.push([desde, hasta]);
      return { desde, hasta, hoy: '2026-12-03', meses: ['2026-12', '2026-10'], filas };
    },
    async descargarRegistro(desde, hasta) {
      pedidos.descargas.push([desde, hasta]);
      return { desde, hasta, filas };
    },
  });
  const reloj = { ahora: Date.parse('2026-12-03T15:00:00Z') };
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeCuentas: falsas.fabrica, fabricaDeDatos, reloj: () => reloj.ahora });
  return { app, falso, falsas, pedidos, reloj };
}

async function entrar(base, correo, contrasena, pagina = '/entrevistas') {
  const nav = crearNavegador(base);
  await nav.get('/login');
  const entrada = await nav.post('/login', { correo, contrasena });
  assert.equal(entrada.ubicacion, '/entrevistas', `${correo} debería entrar`);
  await nav.get(pagina);
  return nav;
}
const comoDani = (base, pagina) => entrar(base, 'dani@prueba.test', 'clave-dani-123', pagina);
const comoLuis = (base, pagina) => entrar(base, 'luis@prueba.test', 'clave-luis-123', pagina);
const comoAna = (base, pagina) => entrar(base, 'ana@prueba.test', 'clave-ana-123', pagina);

const anotaciones = (falso, accion) => falso.registro.llamadasDeAdmin
  .filter((l) => l.nombre === 'anotar_movimiento' && (!accion || l.argumentos.p_accion === accion))
  .map((l) => l.argumentos);

async function leerExcel(nav, campos) {
  const respuesta = await fetch(`${nav.base}/registro/descargar`, {
    method: 'POST',
    headers: {
      cookie: [...nav.cookies].map(([n, v]) => `${n}=${v}`).join('; '),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ _csrf: nav.token, ...campos }),
    redirect: 'manual',
  });
  return respuesta;
}

test('HU-17.3 · el usuario y el administrador no ven «Registro» y, si abren su dirección, no tienen permiso', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    for (const entrarComo of [comoAna, comoLuis]) {
      const nav = await entrarComo(base);
      const pagina = await nav.get('/entrevistas');
      assert.ok(!pagina.texto.includes('href="/registro"'), 'el menú no tiene «Registro»');
      const registro = await nav.get('/registro');
      assert.equal(registro.estado, 403);
      assert.ok(registro.texto.includes(SIN_PERMISO));
      const descarga = await nav.post('/registro/descargar', { periodo: 'viendo' });
      assert.equal(descarga.estado, 403);
      assert.ok(descarga.texto.includes(SIN_PERMISO));
    }
  });
});

test('HU-17.1 · el Desarrollador ve «Registro» en el menú y, al abrirlo, los movimientos de hoy, del más reciente al más antiguo', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    const pagina = await nav.get('/registro');
    assert.equal(pagina.estado, 200);
    assert.ok(pagina.texto.includes('<a href="/registro" aria-current="page">Registro</a>'), 'el menú tiene «Registro»');
    assert.ok(pagina.texto.includes('<a href="/usuarios">Usuarios</a>'), 'y también «Usuarios»: hace todo lo del administrador');
    assert.deepEqual(pedidos.vistas, [['2026-12-03', '2026-12-03']], 'al abrir, hoy (hora de Colombia)');
    assert.ok(pagina.texto.includes('<h2 class="registro__periodo">Día 2026/12/03</h2>'), 'arriba dice qué estoy viendo');
    assert.ok(pagina.texto.includes('<th scope="col">Hora</th>'));

    // Hora de Colombia, quién (con su rol), qué hizo y sobre qué cuenta o paciente.
    const filas = [...pagina.texto.matchAll(/<tr class="registro__fila">([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
    assert.equal(filas.length, 4);
    assert.match(filas[0], /<td class="registro__hora">09:05<\/td>/);
    assert.match(filas[0], /LUIS PRUEBA <span class="registro__suave">· Administrador<\/span>/);
    assert.match(filas[0], /<td class="registro__que">Restableció una contraseña<\/td>/);
    assert.match(filas[0], /data-titulo="Paciente o cuenta">ANA PRUEBA<\/td>/);
    assert.match(filas[0], /data-titulo="IP">10\.0\.0\.7<\/td>/);
    assert.match(filas[1], /<td class="registro__que">Guardó una entrevista<\/td>/);
    assert.match(filas[1], /data-titulo="Paciente o cuenta">99123456 · PEÑA PRUEBA<\/td>/);
    assert.match(filas[2], /<td class="registro__que">Rojo \(no entrevistar\)<\/td>/);
    assert.match(filas[2], /data-titulo="Detalle">Antes: verde<\/td>/);
    assert.ok(filas[2].includes('TST &lt;b&gt;ROJO&lt;/b&gt;'), 'CL-05: el nombre sale escapado');
    assert.match(filas[3], /<td class="registro__quien">Desde la base de datos<\/td>/);
    assert.match(filas[3], /data-titulo="Detalle">Operación: update · Rol: Desarrollador → Desarrollador · Activa: sí → no<\/td>/);
  });
});

const CAMPO_VACIO = '<input type="text" id="dia" name="dia" placeholder="2026/12/03" inputmode="numeric" autocomplete="off" maxlength="12" aria-describedby="error-dia">';
const ERROR_ESCONDIDO = '<p class="fecha-escrita__error" id="error-dia" data-fecha-error role="alert" hidden></p>';
const VIENDO = (dia) => `<span class="selector-dia__viendo">${dia}</span>`;
const avisosDe = (html) => JSON.parse(
  /data-fecha-avisos="([^"]*)"/.exec(html)[1].replaceAll('&#34;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&'),
);

test('HU-17.1 · enmiendas 26 y 27 · el día abre vacío, con la fecha de hoy de ejemplo; se escribe como 2026/12/03 o se elige con el ícono de calendario (sin pasar de hoy)', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    const hoy = await nav.get('/registro');
    assert.ok(hoy.texto.includes(CAMPO_VACIO), 'el campo vacío, con hoy de ejemplo');
    assert.ok(!hoy.texto.includes('id="dia" name="dia" value='), 'no se autocompleta');
    assert.ok(hoy.texto.includes(ERROR_ESCONDIDO), 'con su texto rojo escondido');
    assert.ok(hoy.texto.includes('<input type="hidden" name="actual" value="2026-12-03">'));
    assert.ok(hoy.texto.includes('<button type="button" class="fecha-escrita__calendario" data-fecha-boton hidden aria-label="Elegir el día en el calendario">'));
    assert.ok(hoy.texto.includes('<input type="date" class="fecha-escrita__nativo" data-fecha-nativo tabindex="-1" aria-hidden="true" hidden max="2026-12-03">'), 'el calendario no deja pasar de hoy');
    assert.ok(hoy.texto.includes('<script src="/js/fecha-escrita.js" defer></script>'));
    assert.ok(!hoy.texto.includes('type="date" id="dia"'), 'el campo de antes (type="date") ya no está');
    assert.ok(!hoy.texto.includes('selector-dia__viendo'), 'al abrir sin elegir un día, no se dice ninguno junto a «Día»');
    assert.equal(avisosDe(hoy.texto).separador, 'La fecha debe tener «/» o «-» después del año y del mes: 2026/12/03.', 'los textos, con el ejemplo de hoy');
    assert.equal(Object.keys(avisosDe(hoy.texto)).length, 7);

    const otro = await nav.get('/registro?dia=2026-11-20');
    assert.ok(otro.texto.includes('<h2 class="registro__periodo">Día 2026/11/20</h2>'));
    assert.ok(otro.texto.includes(VIENDO('2026/11/20')), 'el día elegido, junto a «Día»');
    assert.ok(otro.texto.includes(CAMPO_VACIO), 'y el campo sigue vacío');
    assert.ok(otro.texto.includes('<input type="hidden" name="actual" value="2026-11-20">'));
    assert.deepEqual(pedidos.vistas.slice(1), [['2026-11-20', '2026-11-20']]);

    // «Ver» con el campo vacío: lo de hoy, sin decir ningún día.
    for (const vacio of ['', '%20%20']) {
      const pagina = await nav.get(`/registro?dia=${vacio}&actual=2026-11-20`);
      assert.equal(pagina.estado, 200, JSON.stringify(vacio));
      assert.deepEqual(pedidos.vistas.at(-1), ['2026-12-03', '2026-12-03'], `${JSON.stringify(vacio)}: hoy`);
      assert.ok(!pagina.texto.includes('selector-dia__viendo'), `${JSON.stringify(vacio)}: ningún día junto a «Día»`);
    }
  });
});

test('HU-17.1 · enmienda 26 · escribir el día lo filtra: «2026/11/20» (también sin ceros) lleva a ?dia=2026-11-20', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    for (const [escrito, esperado] of [['2026/11/20', '2026-11-20'], ['2026/2/5', '2026-02-05'], [' 2026/11/20 ', '2026-11-20']]) {
      const respuesta = await nav.get(`/registro?dia=${encodeURIComponent(escrito)}&actual=2026-12-03`);
      assert.equal(respuesta.estado, 303, JSON.stringify(escrito));
      assert.equal(respuesta.ubicacion, `/registro?dia=${esperado}`, JSON.stringify(escrito));
    }
    assert.deepEqual(pedidos.vistas, [], 'un día escrito a mano solo se endereza; la lista se pide con la dirección ya limpia');
    const limpio = await nav.get('/registro?dia=2026-11-20');
    assert.equal(limpio.estado, 200);
    assert.deepEqual(pedidos.vistas, [['2026-11-20', '2026-11-20']]);
  });
});

test('HU-17.1 · enmienda 27 · si algo mal llega al servidor (sin JavaScript), no hay aviso pegado: se queda en el día (o el mes) que estaba, o hoy', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    for (const malo of ['20/11/2026', '2026/13/45', '2026/02/30', 'ayer', '<b>']) {
      const pagina = await nav.get(`/registro?dia=${encodeURIComponent(malo)}&actual=2026-11-20`);
      assert.equal(pagina.estado, 200, JSON.stringify(malo));
      assert.ok(pagina.texto.includes('<h2 class="registro__periodo">Día 2026/11/20</h2>'), `${JSON.stringify(malo)}: sigue en ese día`);
      assert.ok(pagina.texto.includes(ERROR_ESCONDIDO), `${JSON.stringify(malo)}: ningún aviso del servidor`);
      assert.ok(!pagina.texto.includes('Escribe la fecha así'), 'el aviso de la enmienda 26 ya no existe');
      assert.ok(!pagina.texto.includes('<b>'), 'CL-05');
    }
    assert.deepEqual(pedidos.vistas, Array(5).fill(['2026-11-20', '2026-11-20']));

    // Estaba viendo un mes: se queda en ese mes.
    const mes = await nav.get('/registro?dia=nada&actual=2026-02');
    assert.ok(mes.texto.includes('<h2 class="registro__periodo">Febrero de 2026</h2>'));
    assert.deepEqual(pedidos.vistas.at(-1), ['2026-02-01', '2026-02-28']);

    // Sin saber qué estaba viendo: hoy.
    for (const ruta of ['/registro?dia=2026-13-45', '/registro?dia=<b>', '/registro?dia=nada&actual=raro', '/registro?dia=nada&actual=2026-02-30']) {
      await nav.get(ruta);
      assert.deepEqual(pedidos.vistas.at(-1), ['2026-12-03', '2026-12-03'], ruta);
    }
    // Pedir un mes manda sobre el día.
    await nav.get('/registro?mes=2026-10&dia=nada');
    assert.deepEqual(pedidos.vistas.at(-1), ['2026-10-01', '2026-10-31']);
  });
});

test('HU-17.1 · el mes se elige de la lista de meses con movimientos; en un mes, cada fila dice también el día', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    const hoy = await nav.get('/registro');
    // Los meses con movimientos y el de hoy, del más reciente al más antiguo; mirando un día, ninguno elegido.
    const opciones = [...hoy.texto.matchAll(/<option value="(\d{4}-\d{2})"( selected)?>([^<]+)<\/option>/g)].map((m) => [m[1], Boolean(m[2]), m[3]]);
    assert.deepEqual(opciones, [['2026-12', false, 'Diciembre de 2026'], ['2026-10', false, 'Octubre de 2026']]);

    const mes = await nav.get('/registro?mes=2026-02');
    assert.deepEqual(pedidos.vistas.at(-1), ['2026-02-01', '2026-02-28'], 'del primero al último día del mes');
    assert.ok(mes.texto.includes('<h2 class="registro__periodo">Febrero de 2026</h2>'));
    assert.ok(mes.texto.includes('<option value="2026-02" selected>Febrero de 2026</option>'), 'el mes elegido queda en la lista');
    assert.ok(mes.texto.includes('<input type="text" id="dia" name="dia" placeholder="2026/12/03"'), 'el campo del día queda vacío');
    assert.ok(!mes.texto.includes('selector-dia__viendo'), 'en un mes no se dice ningún día junto a «Día»');
    assert.ok(mes.texto.includes('<input type="hidden" name="actual" value="2026-02">'), 'por si lo escrito está mal, vuelve a este mes');
    assert.ok(mes.texto.includes('<th scope="col">Fecha y hora</th>'));
    assert.match(mes.texto, /<td class="registro__hora">2026\/12\/03 09:05<\/td>/);

    await nav.get('/registro?mes=2026-13');
    assert.deepEqual(pedidos.vistas.at(-1), ['2026-12-03', '2026-12-03'], 'un mes que no existe es hoy');
  });
});

test('HU-17.1 · un día o un mes sin movimientos lo dice', async () => {
  const { app } = preparar({ filas: [] });
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    const dia = await nav.get('/registro');
    assert.ok(dia.texto.includes('<p class="aviso">No hay movimientos este día.</p>'));
    assert.ok(!dia.texto.includes('registro__tabla'));
    const mes = await nav.get('/registro?mes=2026-10');
    assert.ok(mes.texto.includes('<p class="aviso">No hay movimientos este mes.</p>'));
  });
});

test('HU-17.6 · un día de hace más de 365 días ya no tiene movimientos (RN-17): se ve como cualquier día sin movimientos', async () => {
  const { app } = preparar({ filas: [] });
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    const viejo = await nav.get('/registro?dia=2025-11-01');
    assert.equal(viejo.estado, 200);
    assert.ok(viejo.texto.includes('<p class="aviso">No hay movimientos este día.</p>'));
    assert.ok(!viejo.texto.includes('registro__tabla'));
  });
});

test('HU-17.5 · no se actualiza solo: «Actualizar» vuelve a pedir el día o el mes que estoy viendo', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    const dia = await nav.get('/registro?dia=2026-11-20');
    assert.ok(dia.texto.includes('<a class="boton boton--secundario" href="/registro?dia=2026-11-20">Actualizar</a>'));
    const mes = await nav.get('/registro?mes=2026-10');
    assert.ok(mes.texto.includes('<a class="boton boton--secundario" href="/registro?mes=2026-10">Actualizar</a>'));
    assert.ok(!/http-equiv="refresh"|setInterval/.test(dia.texto), 'nada la recarga sola');
  });
});

test('HU-17.2 · «Descargar» abre un modal (sin JavaScript) con «Lo que estoy viendo» ya marcada, «Último mes» y «Último año»', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base);
    const dia = await nav.get('/registro?dia=2026-11-20');
    assert.ok(dia.texto.includes('<button type="button" class="boton" popovertarget="modal-descargar">Descargar</button>'));
    assert.ok(dia.texto.includes('<div id="modal-descargar" class="dialogo registro__modal" popover'));
    assert.ok(dia.texto.includes('<input type="hidden" name="dia" value="2026-11-20">'));
    assert.ok(dia.texto.includes('<input type="radio" name="periodo" value="viendo" checked> Lo que estoy viendo (Día 2026/11/20)'));
    assert.ok(dia.texto.includes('<input type="radio" name="periodo" value="mes"> Último mes (30 días hasta hoy)'));
    assert.ok(dia.texto.includes('<input type="radio" name="periodo" value="anio"> Último año (365 días)'));
    const mes = await nav.get('/registro?mes=2026-10');
    assert.ok(mes.texto.includes('<input type="hidden" name="mes" value="2026-10">'));
    assert.ok(mes.texto.includes('Lo que estoy viendo (Octubre de 2026)'));
  });
});

test('HU-17.2 · HU-17.4 · cada opción baja su periodo en Excel, con su nombre de archivo y las 7 columnas', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base, '/registro');
    nav.base = base;

    const dia = await leerExcel(nav, { periodo: 'viendo', dia: '2026-11-20' });
    assert.equal(dia.status, 200);
    assert.equal(dia.headers.get('content-disposition'), 'attachment; filename="registro-2026-11-20.xlsx"');
    assert.equal(dia.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(Buffer.from(await dia.arrayBuffer()));
    const hoja = libro.getWorksheet('Registro');
    assert.deepEqual(hoja.getRow(1).values.slice(1), ['Fecha y hora', 'Quién', 'Rol', 'Qué', 'Paciente o cuenta', 'Detalle', 'IP']);
    assert.equal(hoja.rowCount, 5, 'los encabezados y una fila por movimiento');
    assert.deepEqual(hoja.getRow(2).values.slice(1), ['2026/12/03 09:05', 'LUIS PRUEBA', 'Administrador', 'Restableció una contraseña', 'ANA PRUEBA', '', '10.0.0.7']);
    assert.deepEqual(hoja.getRow(3).values.slice(1, 6), ['2026/12/03 08:30', 'ANA PRUEBA', 'Usuario', 'Guardó una entrevista', '99123456 · PEÑA PRUEBA']);

    const mes = await leerExcel(nav, { periodo: 'viendo', mes: '2026-02' });
    assert.equal(mes.headers.get('content-disposition'), 'attachment; filename="registro-2026-02.xlsx"');
    const ultimoMes = await leerExcel(nav, { periodo: 'mes' });
    assert.equal(ultimoMes.headers.get('content-disposition'), 'attachment; filename="registro-2026-11-04-a-2026-12-03.xlsx"');
    const ultimoAnio = await leerExcel(nav, { periodo: 'anio' });
    assert.equal(ultimoAnio.headers.get('content-disposition'), 'attachment; filename="registro-2025-12-04-a-2026-12-03.xlsx"');
    // HU-17.4: la base anota cada descarga dentro de descargar_registro (ver registro-sql.test.js).
    assert.deepEqual(pedidos.descargas, [
      ['2026-11-20', '2026-11-20'], ['2026-02-01', '2026-02-28'], ['2026-11-04', '2026-12-03'], ['2025-12-04', '2026-12-03'],
    ]);

    const raro = await nav.post('/registro/descargar', { periodo: 'semana' });
    assert.equal(raro.estado, 400);
    assert.equal(pedidos.descargas.length, 4, 'una opción que no existe no se pide');
  });
});

test('HU-17.2 · sin movimientos, el Excel trae solo los encabezados', async () => {
  const { app } = preparar({ filas: [] });
  await conServidor(app, async (base) => {
    const nav = await comoDani(base, '/registro');
    nav.base = base;
    const respuesta = await leerExcel(nav, { periodo: 'mes' });
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(Buffer.from(await respuesta.arrayBuffer()));
    assert.equal(libro.getWorksheet('Registro').rowCount, 1);
  });
});

test('HU-02.1 · enmienda 21 · el administrador no ve las cuentas Desarrollador; un Desarrollador sí, sin botones', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const luis = await comoLuis(base, '/usuarios');
    const paraLuis = await luis.get('/usuarios');
    assert.ok(!paraLuis.texto.includes('DANI PRUEBA') && !paraLuis.texto.includes('SOFI PRUEBA'), 'ni la activa ni la desactivada');
    assert.ok(!paraLuis.texto.includes('Desarrollador'));
    assert.ok(paraLuis.texto.includes('ANA PRUEBA'));

    const dani = await comoDani(base, '/usuarios');
    const paraDani = await dani.get('/usuarios');
    assert.equal(paraDani.estado, 200);
    for (const nombre of ['DANI PRUEBA', 'SOFI PRUEBA']) {
      const inicio = paraDani.texto.indexOf(`<td class="usuarios__nombre">${nombre}`);
      assert.ok(inicio >= 0, `falta ${nombre}`);
      const fila = paraDani.texto.slice(inicio, paraDani.texto.indexOf('</tr>', inicio));
      assert.ok(fila.includes('<td class="usuarios__dato" data-titulo="Rol">Desarrollador</td>'));
      assert.ok(!fila.includes('data-modal'), `la fila de ${nombre} no tiene botones`);
    }
    // El Desarrollador sí tiene los botones sobre las demás cuentas, y el de crear.
    const deAna = paraDani.texto.slice(paraDani.texto.indexOf('<td class="usuarios__nombre">ANA PRUEBA'));
    assert.ok(deAna.slice(0, deAna.indexOf('</tr>')).includes('data-modal'));
    assert.ok(paraDani.texto.includes('Crear cuenta'));
    // Ni al crear ni al editar se ofrece el rol Desarrollador.
    assert.ok(!paraDani.texto.includes('value="desarrollador"'));
  });
});

test('CB-31 · nadie cambia una cuenta Desarrollador desde «Usuarios», y el intento queda en el registro', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    for (const entrarComo of [comoLuis, comoDani]) {
      const nav = await entrarComo(base, '/usuarios');
      const por = entrarComo === comoLuis ? LUIS : DANI;
      const pruebas = [
        ['get', `/usuarios/${SOFI}/editar`, {}],
        ['post', `/usuarios/${SOFI}/editar`, { nombre: 'OTRA', rol: 'usuario', confirmar: 'x' }],
        ['post', `/usuarios/${SOFI}/contrasena`, { contrasena: 'nueva-123456', confirmar: 'x' }],
        ['post', `/usuarios/${SOFI}/reactivar`, { confirmar: 'x' }],
        ['post', `/usuarios/${DANI}/desactivar`, { confirmar: 'x' }],
        ['post', `/usuarios/${DANI}/borrar`, { confirmar: 'x' }],
      ];
      for (const [metodo, ruta, campos] of pruebas) {
        const antes = anotaciones(falso, 'sin_permiso').length;
        const r = metodo === 'get' ? await nav.get(ruta) : await nav.post(ruta, campos);
        assert.equal(r.estado, 403, ruta);
        assert.ok(r.texto.includes(SIN_PERMISO_CUENTA), ruta);
        const [nueva] = anotaciones(falso, 'sin_permiso').slice(antes);
        assert.ok(nueva, `${ruta}: el intento queda en el registro`);
        assert.equal(nueva.p_por, por);
        assert.ok([SOFI, DANI].includes(nueva.p_cuenta));
      }
    }
    // No se le preguntó nada a la base y nada cambió.
    assert.deepEqual(falsas.llamadas, []);
    assert.equal(falso.cuentas.find((c) => c.id === SOFI).perfil.activo, false);
    assert.equal(falso.cuentas.find((c) => c.id === DANI).perfil.activo, true);
  });
});

test('CB-31 · nadie da el rol Desarrollador desde «Usuarios», ni al crear ni al editar', async () => {
  const { app, falso, falsas } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoDani(base, '/usuarios');
    const crear = await nav.post('/usuarios/nueva', {
      nombre: 'NUEVA PRUEBA', correo: 'nueva@prueba.test', rol: 'desarrollador', contrasena: 'temporal-123', confirmar: 'clave-dani-123',
    });
    assert.equal(crear.estado, 403);
    assert.ok(crear.texto.includes(SIN_PERMISO_CUENTA));
    assert.ok(!falso.cuentas.some((c) => c.correo === 'nueva@prueba.test'));

    const editar = await nav.post(`/usuarios/${ANA}/editar`, { nombre: 'ANA PRUEBA', rol: 'desarrollador', confirmar: 'clave-dani-123' });
    assert.equal(editar.estado, 403);
    assert.equal(falso.cuentas.find((c) => c.id === ANA).perfil.rol, 'usuario');
    assert.deepEqual(falsas.llamadas, []);
    assert.deepEqual(anotaciones(falso, 'sin_permiso').map((a) => a.p_detalle.rol), ['desarrollador', 'desarrollador']);
  });
});

test('CB-31 · la base también lo rechaza: las cuentas falsas imitan crear_perfil, cambiar_cuenta y borrar_cuenta del SQL 20', async () => {
  const falso = crearSupabaseFalso(cuentas());
  const datos = crearCuentasFalsas(falso).fabrica();
  assert.equal(await datos.cambiarCuenta(LUIS, DANI, { activo: false }), 'sin_permiso');
  assert.equal(await datos.cambiarCuenta(LUIS, ANA, { rol: 'desarrollador' }), 'sin_permiso');
  assert.equal(await datos.borrarCuenta(LUIS, SOFI), 'sin_permiso');
  assert.equal(await datos.crearCuenta(LUIS, { nombre: 'X', correo: 'x@prueba.test', rol: 'desarrollador', contrasena: 'temporal-123' }), 'sin_permiso');
  // Un Desarrollador activo sí actúa sobre las demás; uno desactivado, no.
  assert.equal(await datos.cambiarCuenta(DANI, ANA, { nombre: 'ANA MARÍA PRUEBA' }), 'ok');
  assert.equal(await datos.cambiarCuenta(SOFI, ANA, { nombre: 'OTRA' }), 'sin_permiso');
});

test('RN-16 · entrar, la contraseña equivocada, el bloqueo y salir quedan anotados con la IP', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const nav = crearNavegador(base);
    await nav.get('/login');
    await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'mala-xyz-987' });
    const [mala] = anotaciones(falso, 'contrasena_equivocada');
    assert.equal(mala.p_correo, 'ana@prueba.test');
    assert.equal(mala.p_por, null, 'todavía no se sabe quién es');
    assert.match(mala.p_ip, /127\.0\.0\.1/);
    assert.equal(JSON.stringify(mala).includes('mala-xyz-987'), false, 'la contraseña nunca se anota');

    for (let i = 0; i < 4; i += 1) await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'mala-xyz-987' });
    const frenada = await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'clave-ana-123' });
    assert.equal(frenada.estado, 429);
    assert.equal(anotaciones(falso, 'bloqueo')[0].p_correo, 'ana@prueba.test');

    const luis = await comoLuis(base);
    assert.deepEqual(anotaciones(falso, 'entrar').map((a) => a.p_por), [LUIS]);
    await luis.post('/salir');
    assert.deepEqual(anotaciones(falso, 'salir').map((a) => a.p_por), [LUIS]);
  });
});

test('RN-16 · la sesión vencida por inactividad queda anotada', async () => {
  const { app, falso, reloj } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoAna(base);
    reloj.ahora += 8 * 60 * 60 * 1000 + 1000;
    const vencida = await nav.get('/entrevistas');
    assert.equal(vencida.ubicacion, '/login?motivo=inactividad');
    assert.deepEqual(anotaciones(falso, 'sesion_vencida').map((a) => a.p_por), [ANA]);
  });
});

test('RN-16 · cada acción de «Usuarios» y de «Mi cuenta» queda anotada con quién y sobre qué cuenta', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const nav = await comoLuis(base, '/usuarios');
    const ok = 'clave-luis-123';
    await nav.post('/usuarios/nueva', { nombre: 'NORA PRUEBA', correo: 'nora@prueba.test', rol: 'usuario', contrasena: 'temporal-123', confirmar: ok });
    const nora = falso.cuentas.find((c) => c.correo === 'nora@prueba.test').id;
    await nav.post(`/usuarios/${ANA}/editar`, { nombre: 'ANA MARÍA PRUEBA', rol: 'usuario', confirmar: ok });
    await nav.post(`/usuarios/${nora}/contrasena`, { contrasena: 'otra-temporal-1', confirmar: ok });
    await nav.post(`/usuarios/${ANA}/desactivar`, { confirmar: ok });
    await nav.post(`/usuarios/${ANA}/reactivar`, { confirmar: ok });
    await nav.post(`/usuarios/${nora}/borrar`, { confirmar: ok });
    await nav.post(`/usuarios/${ANA}/desactivar`, { confirmar: 'equivocada' });

    const vistas = anotaciones(falso).filter((a) => a.p_accion !== 'entrar').map((a) => [a.p_accion, a.p_por, a.p_cuenta, a.p_cuenta_nombre]);
    assert.deepEqual(vistas, [
      ['crear_cuenta', LUIS, null, 'NORA PRUEBA'],
      ['editar_cuenta', LUIS, ANA, 'ANA MARÍA PRUEBA'],
      ['restablecer_contrasena', LUIS, nora, 'NORA PRUEBA'],
      ['desactivar_cuenta', LUIS, ANA, 'ANA MARÍA PRUEBA'],
      ['reactivar_cuenta', LUIS, ANA, 'ANA MARÍA PRUEBA'],
      ['borrar_cuenta', LUIS, nora, 'NORA PRUEBA'],
      ['contrasena_equivocada', LUIS, null, null],
    ]);
    assert.equal(anotaciones(falso, 'crear_cuenta')[0].p_correo, 'nora@prueba.test');
    assert.deepEqual(anotaciones(falso, 'editar_cuenta')[0].p_detalle, {
      antes: { nombre: 'ANA PRUEBA', rol: 'usuario' }, despues: { nombre: 'ANA MARÍA PRUEBA', rol: 'usuario' },
    });
    assert.equal(JSON.stringify(anotaciones(falso)).includes('temporal-123'), false, 'ninguna contraseña se anota');

    const ana = await comoAna(base, '/cuenta');
    await ana.post('/cuenta', { actual: 'clave-ana-123', nueva: 'nueva-clave-ana', repetida: 'nueva-clave-ana' });
    assert.deepEqual(anotaciones(falso, 'cambiar_mi_contrasena').map((a) => [a.p_por, a.p_cuenta]), [[ANA, ANA]]);
  });
});

test('RN-16 · si anotar falla, la persona sigue y el error queda en el registro del servidor', async (t) => {
  const errores = [];
  t.mock.method(console, 'error', (linea) => errores.push(linea));
  const { app, falso } = preparar();
  falso.registro.anotarFalla = true;
  await conServidor(app, async (base) => {
    await comoAna(base);
  });
  assert.ok(errores.some((linea) => linea.includes('anotar entrar: PGRST000')));
});
