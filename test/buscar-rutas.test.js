'use strict';

// HU-13 · Buscar por cédula o nombre (enmienda 10), de punta a punta con el servidor de prueba (Supabase y
// base falsos). La búsqueda de verdad (database/15) y RNF-02 se prueban en vivo. Todo es inventado (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');
const { normalizar } = require('../lib/reglas');
const { cerrarSobre, abrirSobre } = require('../lib/sobre');

// 19 de noviembre de 2026 a las 10:00 en Colombia.
const AHORA = Date.parse('2026-11-19T15:00:00Z');
const OCHO_HORAS = 8 * 60 * 60 * 1000;

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-beto', correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
];

/**
 * Dos censos: el del 10/11 (PEÑA ÁLVAREZ, hecha; CIEN 100%_X; <B>NEGRITA</B>) y el del 11/11 (PEÑA BRAVO,
 * pendiente). Y, si se pide, `muchos` pacientes "MUCHOS n" en el del 12/11, para el tope de 50.
 */
async function preparar({ muchos = 0 } = {}) {
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj: () => AHORA });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj: () => AHORA });
  const datos = falsa.fabrica(null);
  const fila = (fecha, orden, nombre, cedula) => ({
    cedula, fecha_ingreso: fecha, nombre, nombre_busqueda: normalizar(nombre), piso: 'UCI', cama: `Cama ${orden}`, dias: 0, orden,
  });
  await datos.guardarCenso('2026-11-10', [
    fila('2026-11-10', 1, 'PEÑA ÁLVAREZ PRUEBA', '9910203040'), fila('2026-11-10', 2, 'CIEN 100%_X PRUEBA', '9911111111'),
    fila('2026-11-10', 3, '<B>NEGRITA</B> PRUEBA', '9912121212'),
  ]);
  await datos.guardarCenso('2026-11-11', [fila('2026-11-11', 1, 'PEÑA BRAVO PRUEBA', '9920304050')]);
  if (muchos) {
    await datos.guardarCenso('2026-11-12', Array.from({ length: muchos }, (_, i) => fila('2026-11-12', i + 1, `MUCHOS ${i + 1} PRUEBA`, `99300${1000 + i}`)));
  }
  const verde = (fecha, cedula) => {
    const c = [...falsa.base.censos.get(fecha).candidatos.values()].find((x) => x.cedula === cedula);
    falsa.decidirComo(c.id, 'entrevistar', 'id-ana');
    return falsa.base.entrevistas.get(c.clave);
  };
  const alvarez = Object.assign(verde('2026-11-10', '9910203040'), { estado: 'entrevistado', entrevistadoPor: 'id-beto', entrevistadoEn: '2026-11-19T14:00:00Z' });
  const cien = verde('2026-11-10', '9911111111');
  const negrita = verde('2026-11-10', '9912121212');
  const bravo = verde('2026-11-11', '9920304050');
  for (let i = 0; i < muchos; i += 1) verde('2026-11-12', `99300${1000 + i}`);
  return { app, falsa, alvarez, cien, negrita, bravo };
}

async function entrar(servidor, correo = 'ana@prueba.test', contrasena = 'clave-ana-123') {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo, contrasena });
  return nav;
}

// Todos los sobres miden 720 (lib/sobre.js rellena hasta 512 bytes antes de cifrar, PYA tanda 13).
const SOBRE_EN_LA_DIRECCION = /^\/buscar\?b=[A-Za-z0-9_-]{720}$/;
/** Los enlaces "Ver" de la página, en su orden (sin el molde <template> que usa public/js/buscar.js). */
const enlacesVer = (html) => [...html.replace(/<template[\s\S]*?<\/template>/g, '').matchAll(/<a class="boton boton--secundario buscar__ver" href="([^"]+)">Ver<\/a>/g)].map((m) => m[1].replaceAll('&amp;', '&'));

test('HU-13 · "Buscar" pide sesión; la página vacía tiene su campo, que el navegador no guarda, y su script', async () => {
  const { app } = await preparar();
  await conServidor(app, async (servidor) => {
    const visitante = crearNavegador(servidor);
    const sinSesion = await visitante.get('/buscar');
    assert.equal(sinSesion.estado, 303);
    assert.equal(sinSesion.ubicacion, '/login');

    const nav = await entrar(servidor);
    const pagina = await nav.get('/buscar');
    assert.equal(pagina.estado, 200);
    assert.match(pagina.texto, /<form class="buscar__formulario" id="buscar-formulario" method="post" action="\/buscar" role="search"/);
    assert.match(pagina.texto, /<label class="campo__nombre" for="texto">Cédula o nombre<\/label>/);
    assert.match(pagina.texto, /<input class="buscar__campo" id="texto" name="texto" type="search" value="" maxlength="100"\s+autocomplete="off"/);
    assert.match(pagina.texto, /<button type="submit" class="boton">Buscar<\/button>/);
    assert.match(pagina.texto, /<script src="\/js\/buscar\.js"/);
    assert.match(pagina.texto, /data-corto="Escribe al menos 3 letras o números\."/);
    assert.deepEqual(enlacesVer(pagina.texto), []);
    assert.match(pagina.texto, /<a href="\/buscar" aria-current="page">Buscar<\/a>/, 'el menú marca "Buscar"');
  });
});

test('HU-13.1 · HU-13.5 · sin JavaScript: "Buscar" lleva a /buscar?b=… y lo escrito no aparece en ninguna dirección', async () => {
  const { app, falsa, alvarez, bravo } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/buscar');
    const envio = await nav.post('/buscar', { texto: '  Peña  ' });
    assert.equal(envio.estado, 303);
    assert.match(envio.ubicacion, SOBRE_EN_LA_DIRECCION);
    // Ni lo escrito, ni normalizado, ni codificado para una dirección (PYA tanda 13: la prueba anterior era débil).
    const direccion = decodeURIComponent(envio.ubicacion).toLowerCase();
    for (const pedazo of ['peña', 'pena', encodeURIComponent('Peña').toLowerCase(), 'pe%c3%b1a']) {
      assert.ok(!direccion.includes(pedazo) && !envio.ubicacion.toLowerCase().includes(pedazo), pedazo);
    }
    assert.equal(falsa.base.busquedas.length, 0, 'sin JavaScript, el POST solo cierra el sobre: busca la página');

    const pagina = await nav.get(envio.ubicacion);
    assert.deepEqual(falsa.base.busquedas.at(-1), { nombre: 'pena', cedula: 'PEÑA' }, 'lo que llega a la base');
    assert.equal(pagina.estado, 200);
    assert.match(pagina.texto, /name="texto" type="search" value="Peña"/, 'lo escrito vuelve al campo (dentro de la página, no en la dirección)');
    const sobre = envio.ubicacion.slice('/buscar?b='.length);
    // HU-13.2 · Del censo más reciente al más antiguo, cada uno con "Ver" que lleva el sobre (nunca el texto).
    assert.deepEqual(enlacesVer(pagina.texto), [
      `/entrevistas/${bravo.id}/ver?desde=buscar&b=${sobre}`,
      `/entrevistas/${alvarez.id}/ver?desde=buscar&b=${sobre}`,
    ]);
    assert.match(pagina.texto, /<span class="buscar__titulo">PEÑA BRAVO PRUEBA · 9920304050<\/span>\s*<span class="buscar__linea">Pendiente · UCI · Cama 1 · Censo del 11\/11\/2026<\/span>/);
    assert.match(pagina.texto, /<span class="buscar__titulo">PEÑA ÁLVAREZ PRUEBA · 9910203040<\/span>\s*<span class="buscar__linea">Entrevistado · UCI · Cama 1 · Censo del 10\/11\/2026<\/span>/);
    assert.match(pagina.texto, /id="buscar-mensaje" hidden>/, 'sin aviso');

    // Una búsqueda por GET con el texto en la dirección no se usa (HU-13.5): nadie se acostumbra a eso.
    const antes = falsa.base.busquedas.length;
    const porGet = await nav.get('/buscar?texto=pe%C3%B1a&q=pena');
    assert.deepEqual([porGet.estado, enlacesVer(porGet.texto), falsa.base.busquedas.length], [200, [], antes]);
  });
});

test('HU-13.1 · mientras se escribe (JSON): cédula por inicio sin puntos ni espacios, y nombre sin mayúsculas, tildes ni ñ', async () => {
  const { app, alvarez, bravo, cien, negrita } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/buscar');
    const buscar = async (texto) => {
      const r = await nav.enviarJson('/buscar', { texto });
      assert.equal(r.estado, 200, texto);
      return JSON.parse(r.texto);
    };
    const ids = (datos) => datos.resultados.map((x) => x.id);
    assert.deepEqual(ids(await buscar('99.102 030')), [alvarez.id], 'la cédula con puntos y espacios');
    assert.deepEqual(ids(await buscar('9910')), [alvarez.id], 'el inicio de la cédula');
    assert.deepEqual(ids(await buscar('10203040')), [], 'el medio de la cédula no');
    // "9 9" son 3 escritos: la cédula "99" se busca (PYA tanda 13). Del censo más reciente, y después por id.
    // Las 4 empiezan por 99: la del censo del 11/11 primero, y las del 10/11 de la más nueva a la más vieja.
    assert.deepEqual(ids(await buscar('9 9')), [bravo.id, negrita.id, cien.id, alvarez.id]);
    for (const texto of ['peña', 'PENA', 'Pena', 'pEñA']) assert.deepEqual(ids(await buscar(texto)), [bravo.id, alvarez.id], texto);
    assert.deepEqual(ids(await buscar('alvarez')), [alvarez.id], 'ÁLVAREZ con "alvarez"');
    assert.deepEqual(ids(await buscar('ña ál')), [alvarez.id], 'por el medio del nombre');

    // Lo que responde: los resultados ya armados y el sobre para la dirección (nunca el texto).
    const datos = await buscar('peña');
    assert.deepEqual(Object.keys(datos).sort(), ['anuncio', 'b', 'hayMas', 'mensaje', 'resultados', 'texto']);
    assert.match(`/buscar?b=${datos.b}`, SOBRE_EN_LA_DIRECCION);
    assert.equal(datos.anuncio, '2 entrevistas encontradas.');
    assert.deepEqual(datos.resultados[0], {
      id: bravo.id, titulo: 'PEÑA BRAVO PRUEBA · 9920304050', linea: 'Pendiente · UCI · Cama 1 · Censo del 11/11/2026',
      ver: `/entrevistas/${bravo.id}/ver?desde=buscar&b=${datos.b}`,
    });
    // El sobre guarda lo escrito, de esta cuenta, por 8 horas (HU-13.5).
    const abrir = (ahora) => abrirSobre(datos.b, { clave: CONFIG.claveFirma, proposito: 'buscar', ahora });
    assert.deepEqual(abrir(AHORA + OCHO_HORAS - 1), { t: 'peña', c: 'id-ana' });
    assert.equal(abrir(AHORA + OCHO_HORAS), null);
  });
});

test('HU-13.3 · sin coincidencias: "No hay entrevistas con «[texto]».", escapado en la página (CL-05)', async () => {
  const { app } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/buscar');
    const datos = JSON.parse((await nav.enviarJson('/buscar', { texto: '<i>zzz' })).texto);
    assert.deepEqual([datos.mensaje, datos.resultados], ['No hay entrevistas con «<i>zzz».', []]);
    const envio = await nav.post('/buscar', { texto: '<i>zzz' });
    const pagina = await nav.get(envio.ubicacion);
    assert.match(pagina.texto, /id="buscar-mensaje">No hay entrevistas con «&lt;i&gt;zzz»\.<\/p>/);
    assert.ok(!pagina.texto.includes('<i>zzz'), 'nunca sin escapar');
    assert.match(pagina.texto, /value="&lt;i&gt;zzz"/);
  });
});

test('HU-13.4 · con 2 caracteres, "Escribe al menos 3 letras o números." sin preguntar a la base; con 3, busca', async () => {
  const { app, falsa } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/buscar');
    const antes = falsa.base.busquedas.length;
    const tres = await nav.post('/buscar', { texto: ' p  ñ ' }); // "p ñ" son 3: busca (al abrir la página)
    assert.equal(tres.estado, 303);
    await nav.get(tres.ubicacion);
    const dos = await nav.post('/buscar', { texto: 'pe' });
    assert.equal(dos.estado, 200, 'sin JavaScript, el aviso en la misma página');
    assert.match(dos.texto, /id="buscar-mensaje">Escribe al menos 3 letras o números\.<\/p>/);
    assert.match(dos.texto, /value="pe"/);
    const json = JSON.parse((await nav.enviarJson('/buscar', { texto: 'pe' })).texto);
    assert.deepEqual([json.mensaje, json.resultados, json.b], ['Escribe al menos 3 letras o números.', [], null]);
    assert.equal(falsa.base.busquedas.length, antes + 1, 'solo la de 3 llegó a la base');
    // Vacío o solo espacios: a la página vacía, sin aviso.
    const vacio = await nav.post('/buscar', { texto: '    ' });
    assert.deepEqual([vacio.estado, vacio.ubicacion], [303, '/buscar']);
    const sinCampo = await nav.post('/buscar', {});
    assert.deepEqual([sinCampo.estado, sinCampo.ubicacion], [303, '/buscar']);
  });
});

test('CB-15 · "%", "_" y las comillas se buscan como texto normal, sin errores', async () => {
  const { app, falsa, cien } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/buscar');
    const buscar = async (texto) => JSON.parse((await nav.enviarJson('/buscar', { texto })).texto).resultados.map((x) => x.id);
    assert.deepEqual(await buscar('0%_x'), [cien.id]);
    assert.deepEqual(falsa.base.busquedas.at(-1), { nombre: '0%_x', cedula: '0%_X' }, 'llegan tal cual a la base');
    assert.deepEqual(await buscar('%%%'), []);
    assert.deepEqual(await buscar('___'), []);
    for (const raro of [`'; drop table x; --`, '"""', '\\\\\\', 'ñ%\'"_']) {
      const r = await nav.enviarJson('/buscar', { texto: raro });
      assert.equal(r.estado, 200, raro);
    }
  });
});

test('Enmienda 10 · con 51 o más: las 50 más recientes y "Hay más de 50…"; con exactamente 50, sin aviso', async () => {
  for (const [muchos, aviso] of [[51, 'Hay más de 50: escribe más letras o la cédula para afinar.'], [50, null]]) {
    const { app } = await preparar({ muchos });
    await conServidor(app, async (servidor) => {
      const nav = await entrar(servidor);
      await nav.get('/buscar');
      const datos = JSON.parse((await nav.enviarJson('/buscar', { texto: 'muchos' })).texto);
      assert.deepEqual([datos.resultados.length, datos.hayMas], [50, aviso], `${muchos}`);
      const pagina = await nav.get((await nav.post('/buscar', { texto: 'muchos' })).ubicacion);
      assert.equal(enlacesVer(pagina.texto).length, 50);
      if (aviso) assert.match(pagina.texto, /id="buscar-mas">Hay más de 50: escribe más letras o la cédula para afinar\.<\/p>/);
      else assert.match(pagina.texto, /id="buscar-mas" hidden>/);
    });
  }
});

test('HU-13.5 · un sobre de otra cuenta, cambiado o vencido: la página vacía, sin buscar', async () => {
  const { app, falsa } = await preparar();
  await conServidor(app, async (servidor) => {
    const ana = await entrar(servidor);
    await ana.get('/buscar');
    const deAna = (await ana.post('/buscar', { texto: 'peña' })).ubicacion;
    const beto = await entrar(servidor, 'beto@prueba.test', 'clave-beto-123');
    const antes = falsa.base.busquedas.length;
    const vacia = async (nav, ruta) => {
      const r = await nav.get(ruta);
      assert.equal(r.estado, 200, ruta);
      assert.deepEqual(enlacesVer(r.texto), [], ruta);
      assert.match(r.texto, /name="texto" type="search" value=""/, ruta);
    };
    await vacia(beto, deAna); // el sobre de Ana no le sirve a Beto
    const sobre = deAna.slice('/buscar?b='.length);
    await vacia(ana, `/buscar?b=${sobre.slice(0, 30)}${sobre[30] === 'A' ? 'B' : 'A'}${sobre.slice(31)}`);
    const vencido = cerrarSobre({ t: 'peña', c: 'id-ana' }, { clave: CONFIG.claveFirma, proposito: 'buscar', ahora: AHORA - OCHO_HORAS, duracion: OCHO_HORAS });
    await vacia(ana, `/buscar?b=${vencido}`);
    await vacia(ana, '/buscar?b=no-es-un-sobre');
    await vacia(ana, `/buscar?b=${sobre}&b=${sobre}`); // dos: no es un texto
    assert.equal(falsa.base.busquedas.length, antes, 'ninguno llegó a la base');
    // 1 ms antes de vencer, sí.
    const casi = cerrarSobre({ t: 'peña', c: 'id-ana' }, { clave: CONFIG.claveFirma, proposito: 'buscar', ahora: AHORA - OCHO_HORAS + 1, duracion: OCHO_HORAS });
    assert.equal(enlacesVer((await ana.get(`/buscar?b=${casi}`)).texto).length, 2);
  });
});

test('HU-13.2 · HU-14 · "Ver" abre la entrevista, y su "Volver" regresa a la búsqueda', async () => {
  const { app, alvarez } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/buscar');
    const ubicacion = (await nav.post('/buscar', { texto: 'alvarez' })).ubicacion;
    const [ver] = enlacesVer((await nav.get(ubicacion)).texto);
    const pagina = await nav.get(ver);
    assert.equal(pagina.estado, 200);
    assert.match(pagina.texto, /PEÑA ÁLVAREZ PRUEBA/);
    assert.match(pagina.texto, new RegExp(`<a class="boton boton--secundario" href="${ubicacion.replace(/[?]/g, '\\?')}">Volver</a>`));
    // Un "b" raro no se usa: "Volver" va a la búsqueda vacía.
    const raro = await nav.get(`/entrevistas/${alvarez.id}/ver?desde=buscar&b=%3Cscript%3E`);
    assert.match(raro.texto, /<a class="boton boton--secundario" href="\/buscar">Volver<\/a>/);
  });
});

test('CL-04 · buscar sin el token anti-falsificación no se hace (403)', async () => {
  const { app, falsa } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    await nav.get('/buscar');
    const antes = falsa.base.busquedas.length;
    const sinToken = await nav.enviarJson('/buscar', { texto: 'peña' }, { 'x-csrf-token': 'otro' });
    assert.equal(sinToken.estado, 403);
    assert.equal(falsa.base.busquedas.length, antes);
  });
});
