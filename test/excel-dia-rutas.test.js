'use strict';

// Enmienda 23 (HU-15), paso 4: «Descargar Excel» en Entrevistados y Salieron, su ruta y su anotación en el registro.
// Lo escribe Martín; esta prueba es su "examen". Todos los datos son inventados (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');
const { QUE, detalleDe } = require('../lib/vista-registro');

// 7 de noviembre de 2026 a las 10:00 en Colombia: "hoy" es 2026-11-07.
const AHORA = Date.parse('2026-11-07T15:00:00Z');
const ANA = 'id-ana';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const cuentas = () => [
  { id: ANA, correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
];

const FILA = {
  servicio: 'OBSERVACION', cama: '101', cedula: '1000000001', nombre: 'PACIENTE INVENTADO UNO', edad: 34,
  fecha_accidente: '2026-11-05', hora_accidente: '22:15:00', lugar: 'CALLE FALSA CON CARRERA 1',
  direccion: 'CARRERA 2 # 3-4', telefono: '3000000001', tipo_declaracion: 'C/M', relato: 'Iba en la moto y se cayó',
  placa: 'ABC12D', placa_no_sabe: false, salio_en: '2026-11-06T13:05:00+00:00', salio_por: 'CUENTA INVENTADA',
};

function preparar({ filas = [FILA], falla = null } = {}) {
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj: () => AHORA });
  const pedidos = [];
  const fabricaDeDatos = (cliente) => ({
    ...falsa.fabrica(cliente),
    async hojaDelDia(fecha, hoja) {
      pedidos.push([fecha, hoja]);
      if (falla) throw falla;
      return filas;
    },
  });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos, reloj: () => AHORA });
  return { app, falso, pedidos };
}

async function entrar(base) {
  const nav = crearNavegador(base);
  await nav.get('/login');
  const entrada = await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'clave-ana-123' });
  assert.equal(entrada.ubicacion, '/entrevistas');
  await nav.get('/entrevistas');
  nav.base = base;
  return nav;
}

// El Excel viene en bytes: se pide con fetch para leerlo entero.
const descargar = (nav, campos) => fetch(`${nav.base}/entrevistas/excel`, {
  method: 'POST',
  headers: {
    cookie: [...nav.cookies].map(([n, v]) => `${n}=${v}`).join('; '),
    'content-type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({ _csrf: nav.token, ...campos }),
  redirect: 'manual',
});

async function hojaDe(respuesta) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(Buffer.from(await respuesta.arrayBuffer()));
  return libro.worksheets[0];
}

const formularioDeDescarga = (html) => /<form id="descargar-excel"[^>]*>[\s\S]*?<\/form>/.exec(html)?.[0] ?? '';

const anotaciones = (falso) => falso.registro.llamadasDeAdmin
  .filter((l) => l.nombre === 'anotar_movimiento' && l.argumentos.p_accion === 'descargar_excel')
  .map((l) => l.argumentos);

test('HU-15.1 · en «Entrevistados» y «Salieron», al lado de «Ver» está «Descargar Excel» con el día que se está viendo (al abrir, hoy); en «Pendientes» no', async () => {
  const { app } = preparar();
  await conServidor(app, async (base) => {
    const nav = await entrar(base);
    for (const pestana of ['entrevistados', 'salieron']) {
      const hoy = await nav.get(`/entrevistas?pestana=${pestana}`);
      assert.match(hoy.texto, />Ver<\/button>\s*<button type="submit" class="boton" form="descargar-excel">Descargar Excel<\/button>/, `${pestana}: «Descargar Excel» al lado de «Ver»`);
      const formulario = formularioDeDescarga(hoy.texto);
      assert.ok(formulario, `${pestana}: el formulario de la descarga, aparte del de «Ver»`);
      assert.match(formulario, /<form id="descargar-excel" method="post" action="\/entrevistas\/excel">/);
      assert.ok(formulario.includes(`<input type="hidden" name="_csrf" value="${nav.token}">`), `${pestana}: con su código de seguridad`);
      assert.ok(formulario.includes(`<input type="hidden" name="pestana" value="${pestana}">`));
      assert.ok(formulario.includes('<input type="hidden" name="dia" value="2026-11-07">'), `${pestana}: al abrir, hoy`);

      const otroDia = await nav.get(`/entrevistas?pestana=${pestana}&dia=2026-11-05`);
      assert.ok(formularioDeDescarga(otroDia.texto).includes('<input type="hidden" name="dia" value="2026-11-05">'), `${pestana}: el día que se está viendo`);
    }
    const pendientes = await nav.get('/entrevistas');
    assert.ok(!pendientes.texto.includes('Descargar Excel'), 'en «Pendientes» no hay descarga');
    assert.equal(formularioDeDescarga(pendientes.texto), '');
  });
});

test('HU-15.2 · HU-15.4 · «Descargar Excel» baja el Excel de esa pestaña y ese día, con su nombre', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await entrar(base);
    for (const [pestana, hojaDelExcel] of [['entrevistados', 'ENTREVISTAS'], ['salieron', 'SALIERON']]) {
      const respuesta = await descargar(nav, { pestana, dia: '2026-11-06' });
      assert.equal(respuesta.status, 200, pestana);
      assert.ok(respuesta.headers.get('content-type').startsWith(XLSX), `${pestana}: es un Excel`);
      assert.equal(respuesta.headers.get('content-disposition'), `attachment; filename="${pestana}-2026-11-06.xlsx"`);
      const hoja = await hojaDe(respuesta);
      assert.equal(hoja.name, hojaDelExcel);
      assert.equal(hoja.getCell('A2').text, 'VIERNES 6 DE NOVIEMBRE DEL 2026', `${pestana}: el día pedido, en letras`);
      assert.equal(hoja.getCell('A4').text, '101', `${pestana}: las filas que manda la base`);
    }
    assert.deepEqual(pedidos, [['2026-11-06', 'entrevistados'], ['2026-11-06', 'salieron']], 'a la base se le pide ese día y esa hoja');
  });
});

test('HU-15.5 · CB-21 · un día sin entrevistas o sin salidas baja el Excel con solo los títulos', async () => {
  const { app } = preparar({ filas: [] });
  await conServidor(app, async (base) => {
    const nav = await entrar(base);
    for (const pestana of ['entrevistados', 'salieron']) {
      const respuesta = await descargar(nav, { pestana, dia: '2026-11-06' });
      assert.equal(respuesta.status, 200, pestana);
      assert.equal((await hojaDe(respuesta)).rowCount, 3, `${pestana}: título, día y encabezados`);
    }
  });
});

test('RN-16 · cada descarga queda en el registro con quién, la pestaña y el día, y el Registro la muestra en palabras', async () => {
  const { app, falso } = preparar();
  await conServidor(app, async (base) => {
    const nav = await entrar(base);
    await descargar(nav, { pestana: 'entrevistados', dia: '2026-11-06' });
    await descargar(nav, { pestana: 'salieron', dia: '2026-11-05' });
    const [primera, segunda] = anotaciones(falso);
    assert.equal(anotaciones(falso).length, 2);
    assert.equal(primera.p_por, ANA);
    assert.deepEqual(primera.p_detalle, { pestana: 'entrevistados', dia: '2026-11-06' });
    assert.deepEqual(segunda.p_detalle, { pestana: 'salieron', dia: '2026-11-05' });
    assert.match(primera.p_ip, /127\.0\.0\.1/);
  });
  assert.equal(QUE.registro.descargar_excel, 'Descargó el Excel del día');
  assert.equal(detalleDe({ accion: 'descargar_excel', detalle: { pestana: 'entrevistados', dia: '2026-11-06' } }), 'Entrevistados del 06/11/2026');
  assert.equal(detalleDe({ accion: 'descargar_excel', detalle: { pestana: 'salieron', dia: '2026-11-05' } }), 'Salieron del 05/11/2026');
});

test('HU-15.1 · un pedido raro no baja nada ni se anota: «pendientes», otra pestaña, sin día o un día mal escrito', async () => {
  const { app, falso, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = await entrar(base);
    for (const campos of [
      { pestana: 'pendientes', dia: '2026-11-06' },
      { pestana: 'todas', dia: '2026-11-06' },
      { dia: '2026-11-06' },
      { pestana: 'entrevistados' },
      { pestana: 'entrevistados', dia: '06/11/2026' },
      { pestana: 'salieron', dia: '2026-02-30' },
    ]) {
      const respuesta = await nav.post('/entrevistas/excel', campos);
      assert.equal(respuesta.estado, 400, JSON.stringify(campos));
    }
    assert.deepEqual(pedidos, [], 'no se le pidió nada a la base');
    assert.deepEqual(anotaciones(falso), [], 'no se anotó nada');
  });
});

test('HU-15 · si la base falla, no baja un Excel vacío ni se anota una descarga que no pasó', async () => {
  const { app, falso } = preparar({ falla: Object.assign(new Error('falla de prueba'), { code: 'PGRST000' }) });
  await conServidor(app, async (base) => {
    const nav = await entrar(base);
    const respuesta = await descargar(nav, { pestana: 'entrevistados', dia: '2026-11-06' });
    assert.equal(respuesta.status, 500);
    assert.ok(!respuesta.headers.get('content-type').startsWith(XLSX));
    assert.deepEqual(anotaciones(falso), []);
  });
});

test('RNF-03 · sin sesión, la descarga lleva al login y no pide nada a la base', async () => {
  const { app, pedidos } = preparar();
  await conServidor(app, async (base) => {
    const nav = crearNavegador(base);
    await nav.get('/login');
    const respuesta = await nav.post('/entrevistas/excel', { pestana: 'entrevistados', dia: '2026-11-06' });
    assert.equal(respuesta.estado, 303);
    assert.equal(respuesta.ubicacion, '/login');
    assert.deepEqual(pedidos, []);
  });
});
