'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');

// 7 de noviembre de 2026 a las 10:00 en Colombia: "hoy" es 2026-11-07.
const AHORA = Date.parse('2026-11-07T15:00:00Z');

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-beto', correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-raro', correo: 'raro@prueba.test', contrasena: 'clave-raro-123', perfil: { nombre: '<img src=x onerror=alert(1)>', rol: 'usuario', activo: true } },
];

const paciente = (orden, piso, { ingreso = '2026-11-05' } = {}) => ({
  cedula: `99200${orden}`, fecha_ingreso: ingreso, nombre: `PACIENTE ${orden} PRUEBA`, nombre_busqueda: `paciente ${orden} prueba`,
  piso, cama: `Cama ${orden}`, dias: 0, orden,
});

function preparar({ reloj = () => AHORA } = {}) {
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj });
  const sembrar = (fecha, filas) => falsa.fabrica(null).guardarCenso(fecha, filas);
  const candidato = (fecha, cedula) => [...falsa.base.censos.get(fecha).candidatos.values()].find((c) => c.cedula === cedula);
  const verde = (fecha, cedula, por = 'id-ana') => {
    const c = candidato(fecha, cedula);
    falsa.decidirComo(c.id, 'entrevistar', por);
    return falsa.base.entrevistas.get(c.clave);
  };
  return { app, ...falsa, sembrar, candidato, verde };
}

async function entrar(servidor) {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'clave-ana-123' });
  return nav;
}

const cuantos = (html, patron) => (html.match(patron) ?? []).length;

test('RNF-03 · sin sesión, Entrevistas lleva al login', async () => {
  const { app } = preparar();
  await conServidor(app, async (servidor) => {
    const respuesta = await crearNavegador(servidor).get('/entrevistas?pestana=salieron');
    assert.equal(respuesta.estado, 303);
    assert.equal(respuesta.ubicacion, '/login');
  });
});

test('HU-08.1 · HU-01.2 · al entrar se ve "Entrevistas" con sus pestañas y "Pendientes" abierta', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-06', [paciente(3, 'UCI'), paciente(4, 'UCI')]);
  verde('2026-11-06', '992003');
  verde('2026-11-06', '992004');
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const raiz = await nav.get('/');
    assert.deepEqual([raiz.estado, raiz.ubicacion], [303, '/entrevistas'], '"/" lleva a Entrevistas');
    const pagina = await nav.get('/entrevistas');
    assert.equal(pagina.estado, 200);
    assert.ok(pagina.texto.includes('<a class="pestanas__enlace" href="/entrevistas" aria-current="page">Pendientes (2)</a>'));
    assert.ok(pagina.texto.includes('<a class="pestanas__enlace" href="/entrevistas?pestana=entrevistados">Entrevistados</a>'));
    assert.ok(pagina.texto.includes('<a class="pestanas__enlace" href="/entrevistas?pestana=salieron">Salieron</a>'));
    assert.ok(pagina.texto.includes('<link rel="stylesheet" href="/css/paginas/entrevistas.css">'), 'CL-12');
  });
});

test('HU-08.2 · HU-08.5 · las pendientes por servicio, con cama, nombre, cédula y "Desde el"; cada una lleva a su formulario', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-05', [paciente(1, 'UCI')]);
  await sembrar('2026-11-06', [paciente(3, 'Observacion'), paciente(4, 'UCI')]);
  const vieja = verde('2026-11-05', '992001');
  const hoy = verde('2026-11-06', '992003');
  verde('2026-11-06', '992004');
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const { texto } = await nav.get('/entrevistas');
    assert.ok(texto.includes('<h2 class="grupo__titulo">UCI · 2</h2>'));
    assert.ok(texto.includes('<h2 class="grupo__titulo">Observacion · 1</h2>'));
    assert.ok(texto.indexOf('UCI · 2') < texto.indexOf('Observacion · 1'), 'las más viejas primero (la de UCI del 05/11)');
    // El enlace lleva el id de la ENTREVISTA, nunca el del candidato (en la base son distintos).
    assert.ok(texto.includes(`<a class="fila-entrevista" href="/entrevistas/${vieja.id}">`));
    assert.ok(!texto.includes(`href="/entrevistas/${vieja.candidatoId}"`));
    assert.ok(texto.includes('<span class="fila-entrevista__cama">Cama 1</span>'));
    assert.ok(texto.includes('<span class="fila-entrevista__nombre">PACIENTE 1 PRUEBA</span>'));
    assert.ok(texto.includes('<span class="fila-entrevista__detalle">992001</span>'));
    assert.equal(cuantos(texto, /<span class="fila-entrevista__desde">Desde el 2026\/11\/05<\/span>/g), 1, 'solo la del censo anterior');
    assert.ok(texto.includes(`href="/entrevistas/${hoy.id}"`));
  });
});

test('HU-08.3 · enmienda 5 · Entrevistados y Salieron: las hechas HOY, cada una con su censo, y el selector de días', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-05', [paciente(1, 'UCI')]);
  await sembrar('2026-11-06', [paciente(3, 'UCI'), paciente(4, 'UCI'), paciente(5, 'UCI')]);
  const deHoy = Object.assign(verde('2026-11-05', '992001'), { estado: 'entrevistado', entrevistadoPor: 'id-beto', entrevistadoEn: '2026-11-07T13:00:00Z' });
  Object.assign(verde('2026-11-06', '992003'), { estado: 'entrevistado', entrevistadoPor: 'id-ana', entrevistadoEn: '2026-11-06T15:30:00Z' });
  Object.assign(verde('2026-11-06', '992004'), { estado: 'salio', salioPor: 'id-beto', salioEn: '2026-11-07T14:05:00Z' });
  verde('2026-11-06', '992005');
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const hechas = (await nav.get('/entrevistas?pestana=entrevistados')).texto;
    assert.ok(hechas.includes('<a class="pestanas__enlace" href="/entrevistas?pestana=entrevistados" aria-current="page">Entrevistados</a>'));
    assert.ok(hechas.includes('Pendientes (1)'));
    assert.ok(hechas.includes('<label class="campo__nombre" for="dia">Día</label>'));
    assert.ok(hechas.includes('id="dia" name="dia" placeholder="2026/11/07"'), 'al abrir: el campo vacío, con hoy de ejemplo');
    assert.ok(!hechas.includes('<select id="dia"') && !hechas.includes('<option value="2026-11-06">'), 'enmienda 26: ya no hay lista de días');
    assert.ok(hechas.includes('<input type="hidden" name="pestana" value="entrevistados">'));
    assert.ok(hechas.includes('<span class="fila-entrevista__quien">Censo del 2026/11/05 · BETO PRUEBA · 08:00</span>'), 'hecha hoy, con su censo');
    assert.ok(!hechas.includes('PACIENTE 3 PRUEBA'), 'la del 06/11 se hizo otro día');
    assert.ok(!hechas.includes('<a class="fila-entrevista"'), 'la fila de una hecha no abre el formulario de llenar');
    // Enmienda 19: una sola lista, sin títulos de servicio; el servicio va en la fila.
    assert.ok(!hechas.includes('class="grupo__titulo"'), 'sin títulos de servicio');
    assert.ok(hechas.includes('<span class="fila-entrevista__cama">Cama 1 · UCI</span>'));
    assert.ok(hechas.includes(`<a class="boton boton--secundario fila-entrevista__accion" href="/entrevistas/${deHoy.id}/corregir">Corregir</a>`));

    const delSeis = (await nav.get('/entrevistas?pestana=entrevistados&dia=2026-11-06')).texto;
    assert.ok(delSeis.includes('<span class="fila-entrevista__quien">Censo del 2026/11/06 · ANA PRUEBA · 10:30</span>'));
    assert.ok(!delSeis.includes('PACIENTE 1 PRUEBA'));
    assert.ok(delSeis.includes('<span class="selector-dia__viendo">2026/11/06</span>'), 'el día que se ve, junto a «Día»');

    const salieron = (await nav.get('/entrevistas?pestana=salieron')).texto;
    assert.ok(salieron.includes('<span class="fila-entrevista__quien">Censo del 2026/11/06 · BETO PRUEBA · 09:05</span>'));
    assert.ok(!salieron.includes('PACIENTE 3 PRUEBA'));
  });
});

const CAMPO_VACIO = '<input type="text" id="dia" name="dia" placeholder="2026/11/07" inputmode="numeric" autocomplete="off" maxlength="12" aria-describedby="error-dia">';
const ERROR_ESCONDIDO = '<p class="fecha-escrita__error" id="error-dia" data-fecha-error role="alert" hidden></p>';
const VIENDO = (dia) => `<span class="selector-dia__viendo">${dia}</span>`;

/** Los 7 textos que la página le deja al script (van en un atributo, con las comillas escapadas). */
const avisosDe = (html) => JSON.parse(
  /data-fecha-avisos="([^"]*)"/.exec(html)[1].replaceAll('&#34;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&'),
);

test('HU-08.3 · enmiendas 26 y 27 · el campo del día abre vacío, con la fecha de hoy de ejemplo, el ícono de calendario y su texto rojo escondido', async () => {
  const { app } = preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (const pestana of ['entrevistados', 'salieron']) {
      const pagina = (await nav.get(`/entrevistas?pestana=${pestana}`)).texto;
      assert.ok(pagina.includes(CAMPO_VACIO), `${pestana}: el campo de texto, vacío y con hoy de ejemplo`);
      assert.ok(!pagina.includes('id="dia" name="dia" value='), `${pestana}: no se autocompleta`);
      assert.ok(pagina.includes('<label class="campo__nombre" for="dia">Día</label>'));
      assert.ok(!pagina.includes('selector-dia__viendo'), `${pestana}: al abrir sin elegir un día, no se dice ninguno junto a «Día»`);
      assert.ok(pagina.includes(ERROR_ESCONDIDO), `${pestana}: el texto rojo de abajo, escondido hasta que haga falta`);
      assert.ok(pagina.includes('<input type="hidden" name="actual" value="2026-11-07">'), `${pestana}: manda el día que se ve, por si falla el script`);
      assert.ok(pagina.includes('<button type="button" class="fecha-escrita__calendario" data-fecha-boton hidden aria-label="Elegir el día en el calendario">'),
        `${pestana}: el ícono de calendario, oculto hasta que cargue el script`);
      assert.ok(pagina.includes('<input type="date" class="fecha-escrita__nativo" data-fecha-nativo tabindex="-1" aria-hidden="true" hidden>'));
      assert.ok(pagina.includes('<script src="/js/fecha-escrita.js" defer></script>'), `${pestana}: carga su script (CSP: del mismo sitio)`);
      assert.match(pagina, />Ver<\/button>\s*<button type="submit" class="boton" form="descargar-excel">Descargar Excel<\/button>/, `${pestana}: «Ver» y «Descargar Excel» siguen al lado`);
      assert.ok(!pagina.includes('<select'), `${pestana}: sin lista de días`);
      assert.deepEqual(avisosDe(pagina), {
        separador: 'La fecha debe tener «/» o «-» después del año y del mes: 2026/11/07.',
        soloNumeros: 'Escribe solo números y «/»: 2026/11/07.',
        anio: 'El año va primero y tiene 4 números: 2026/11/07.',
        mes: 'El mes va de 1 a 12.',
        dia: 'Ese día no existe en ese mes.',
        demasiadas: 'La fecha lleva solo dos «/»: 2026/11/07.',
        incompleta: 'Falta completar la fecha: 2026/11/07.',
      }, `${pestana}: los textos, con el ejemplo de hoy`);
    }
    const pendientes = (await nav.get('/entrevistas')).texto;
    assert.ok(!pendientes.includes('id="dia"') && !pendientes.includes('fecha-escrita'), 'Pendientes no tiene día');
  });
});

test('HU-08.3 · enmienda 27 · el ejemplo es la fecha de hoy, cualquiera que sea: cambia con el día', async () => {
  // 23:30 del 07/11 en Colombia; dos horas después ya es el 08/11 (la sesión aguanta 8 horas sin uso).
  let ahora = Date.parse('2026-11-08T04:30:00Z');
  const { app } = preparar({ reloj: () => ahora });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const hoy = (await nav.get('/entrevistas?pestana=salieron')).texto;
    assert.ok(hoy.includes('placeholder="2026/11/07"'));
    ahora += 2 * 60 * 60 * 1000;
    const otro = (await nav.get('/entrevistas?pestana=salieron')).texto;
    assert.ok(otro.includes('placeholder="2026/11/08"'), 'el ejemplo del día siguiente');
    assert.equal(avisosDe(otro).separador, 'La fecha debe tener «/» o «-» después del año y del mes: 2026/11/08.');
  });
});

test('HU-08.3 · enmienda 27 · al elegir un día con «Ver», junto a «Día» sale el día que se ve; sin elegir (o con el campo vacío), no sale ninguno', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-06', [paciente(3, 'UCI')]);
  await sembrar('2026-11-05', [paciente(1, 'UCI')]);
  Object.assign(verde('2026-11-06', '992003'), { estado: 'entrevistado', entrevistadoPor: 'id-ana', entrevistadoEn: '2026-11-06T15:30:00Z' });
  Object.assign(verde('2026-11-05', '992001'), { estado: 'entrevistado', entrevistadoPor: 'id-beto', entrevistadoEn: '2026-11-07T13:00:00Z' });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const delSeis = (await nav.get('/entrevistas?pestana=entrevistados&dia=2026-11-06')).texto;
    assert.ok(delSeis.includes(VIENDO('2026/11/06')), 'el día que se ve, junto a «Día»');
    assert.ok(delSeis.includes('PACIENTE 3 PRUEBA') && !delSeis.includes('PACIENTE 1 PRUEBA'));
    assert.ok(delSeis.includes(CAMPO_VACIO), 'y el campo sigue vacío: no se escribe solo');
    assert.ok(delSeis.includes('<input type="hidden" name="dia" value="2026-11-06">'), '«Descargar Excel» baja el día que se ve (HU-15.1)');

    // «Ver» con el campo vacío: la lista de hoy, sin decir ningún día.
    for (const vacio of ['', '%20%20%20']) {
      const pagina = await nav.get(`/entrevistas?pestana=entrevistados&dia=${vacio}&actual=2026-11-06`);
      assert.equal(pagina.estado, 200, JSON.stringify(vacio));
      assert.ok(pagina.texto.includes('PACIENTE 1 PRUEBA') && !pagina.texto.includes('PACIENTE 3 PRUEBA'), `${JSON.stringify(vacio)}: la lista de hoy`);
      assert.ok(!pagina.texto.includes('selector-dia__viendo'), `${JSON.stringify(vacio)}: ningún día junto a «Día»`);
      assert.ok(pagina.texto.includes(ERROR_ESCONDIDO), `${JSON.stringify(vacio)}: sin texto rojo`);
    }
    assert.ok(!(await nav.get('/entrevistas?pestana=salieron')).texto.includes('selector-dia__viendo'));
  });
});

test('HU-08.3 · enmienda 26 · escribir el día lo filtra: «2026/11/06» (también sin ceros) lleva a ?dia=2026-11-06 y la dirección sigue en AAAA-MM-DD', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-06', [paciente(3, 'UCI')]);
  Object.assign(verde('2026-11-06', '992003'), { estado: 'entrevistado', entrevistadoPor: 'id-ana', entrevistadoEn: '2026-11-06T15:30:00Z' });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (const [escrito, esperado] of [
      ['2026/11/06', '2026-11-06'], ['2026/1/5', '2026-01-05'], ['  2026/11/06 ', '2026-11-06'], ['2026-11-06 ', '2026-11-06'],
    ]) {
      const respuesta = await nav.get(`/entrevistas?pestana=entrevistados&dia=${encodeURIComponent(escrito)}&actual=2026-11-07`);
      assert.equal(respuesta.estado, 303, JSON.stringify(escrito));
      assert.equal(respuesta.ubicacion, `/entrevistas?pestana=entrevistados&dia=${esperado}`, JSON.stringify(escrito));
    }
    assert.equal((await nav.get('/entrevistas?pestana=salieron&dia=2026%2F11%2F06')).ubicacion, '/entrevistas?pestana=salieron&dia=2026-11-06', 'también en Salieron');

    const delSeis = await nav.get('/entrevistas?pestana=entrevistados&dia=2026-11-06');
    assert.equal(delSeis.estado, 200, 'ya escrito en AAAA-MM-DD no se vuelve a mandar');
    assert.ok(delSeis.texto.includes('PACIENTE 3 PRUEBA'));
    assert.ok(delSeis.texto.includes(VIENDO('2026/11/06')));
  });
});

test('HU-08.3 · enmienda 27 · si algo mal llega al servidor (sin JavaScript), no hay aviso pegado: se queda en el día que estaba, o hoy', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-06', [paciente(3, 'UCI')]);
  Object.assign(verde('2026-11-06', '992003'), { estado: 'entrevistado', entrevistadoPor: 'id-ana', entrevistadoEn: '2026-11-06T15:30:00Z' });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    for (const malo of ['18/12/2026', '2026/13/40', '2026/02/30', 'ayer', '2026/11', '2026/11/06/1', '<script>alert(1)</script>']) {
      const pagina = await nav.get(`/entrevistas?pestana=entrevistados&dia=${encodeURIComponent(malo)}&actual=2026-11-06`);
      assert.equal(pagina.estado, 200, JSON.stringify(malo));
      assert.ok(pagina.texto.includes('PACIENTE 3 PRUEBA'), `${JSON.stringify(malo)}: sigue en el día que estaba`);
      assert.ok(pagina.texto.includes(ERROR_ESCONDIDO), `${JSON.stringify(malo)}: ningún aviso del servidor`);
      assert.ok(!pagina.texto.includes('Escribe la fecha así'), `${JSON.stringify(malo)}: el aviso de la enmienda 26 ya no existe`);
      assert.ok(!pagina.texto.includes('<script>alert'), 'CL-05: lo escrito no se repite en la página');
    }
    // Sin saber qué día estaba (o con un "actual" raro): hoy.
    for (const ruta of ['/entrevistas?pestana=salieron&dia=hola', '/entrevistas?pestana=salieron&dia=hola&actual=nada', '/entrevistas?pestana=salieron&dia=hola&actual=2026-02-30']) {
      const pagina = await nav.get(ruta);
      assert.equal(pagina.estado, 200, ruta);
      assert.ok(pagina.texto.includes(ERROR_ESCONDIDO), ruta);
      assert.ok(pagina.texto.includes('<input type="hidden" name="actual" value="2026-11-07">'), `${ruta}: hoy`);
    }
    // En Pendientes, el día no cuenta.
    const pendientes = await nav.get('/entrevistas?dia=hola');
    assert.equal(pendientes.estado, 200);
    assert.ok(!pendientes.texto.includes('fecha-escrita'));
  });
});

test('HU-08.3 · RNF-15 · el día de una entrevista es el de Colombia: a las 23:30 del 06/11 todavía es el 06/11', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-06', [paciente(3, 'UCI')]);
  // 04:30 del 07/11 en UTC = 23:30 del 06/11 en Colombia.
  Object.assign(verde('2026-11-06', '992003'), { estado: 'entrevistado', entrevistadoPor: 'id-ana', entrevistadoEn: '2026-11-07T04:30:00Z' });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    assert.ok(!(await nav.get('/entrevistas?pestana=entrevistados')).texto.includes('PACIENTE 3 PRUEBA'), 'no es de hoy (07/11)');
    assert.ok((await nav.get('/entrevistas?pestana=entrevistados&dia=2026-11-06')).texto.includes('ANA PRUEBA · 23:30'));
  });
});

test('HU-08.4 · sin el censo de hoy (hora de Colombia) se ve el aviso con "Subir censo"; con él, no', async () => {
  const { app, sembrar } = preparar();
  await sembrar('2026-11-06', [paciente(3, 'UCI')]);
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const sin = (await nav.get('/entrevistas')).texto;
    assert.ok(sin.includes('<p>Todavía no se ha subido el censo de hoy.</p>'));
    assert.ok(sin.includes('<a class="boton" href="/censo">Subir censo</a>'));
    await sembrar('2026-11-07', []);
    const con = (await nav.get('/entrevistas')).texto;
    assert.ok(!con.includes('Todavía no se ha subido el censo de hoy.'));
  });
});

test('HU-08.4 · RNF-15 · "hoy" es el de Colombia: a las 23:30 del 06/11 en Colombia ya es 07/11 en UTC', async () => {
  // 23:30 del 06/11 en Colombia.
  const tarde = Date.parse('2026-11-07T04:30:00Z');
  const { app, sembrar } = preparar({ reloj: () => tarde });
  await sembrar('2026-11-06', []);
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    assert.ok(!(await nav.get('/entrevistas')).texto.includes('Todavía no se ha subido el censo de hoy.'));
  });
});

test('HU-08.6 · CB-27 · "En curso · [nombre]" si otra persona la abrió hace menos de 15 minutos', async () => {
  let ahora = AHORA;
  const { app, sembrar, verde } = preparar({ reloj: () => ahora });
  await sembrar('2026-11-06', [paciente(3, 'UCI'), paciente(4, 'UCI')]);
  Object.assign(verde('2026-11-06', '992003'), { enCursoPor: 'id-beto', enCursoDesde: new Date(AHORA - 5 * 60 * 1000).toISOString() });
  Object.assign(verde('2026-11-06', '992004'), { enCursoPor: 'id-ana', enCursoDesde: new Date(AHORA - 60 * 1000).toISOString() });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const antes = (await nav.get('/entrevistas')).texto;
    assert.equal(cuantos(antes, /<span class="fila-entrevista__en-curso">En curso · BETO PRUEBA<\/span>/g), 1);
    assert.ok(!antes.includes('En curso · ANA PRUEBA'), 'la que abrió Ana misma no se le avisa a ella');

    // 15 minutos desde que Beto la abrió.
    ahora = AHORA + 10 * 60 * 1000;
    const despues = (await nav.get('/entrevistas')).texto;
    assert.ok(!despues.includes('En curso'), 'a los 15 minutos desaparece (CB-27)');
  });
});

test('base · una pestaña o un día raros no rompen nada, y lo vacío tiene su aviso', async () => {
  const { app, sembrar } = preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const vacia = await nav.get('/entrevistas');
    assert.ok(vacia.texto.includes('No hay entrevistas pendientes.'));
    assert.ok((await nav.get('/entrevistas?pestana=entrevistados')).texto.includes('Todavía no hay entrevistas hechas este día.'), 'aunque no haya censos');
    await sembrar('2026-11-06', []);
    for (const ruta of ['/entrevistas?pestana=<script>', '/entrevistas?pestana=salieron&dia=no-es-fecha', '/entrevistas?pestana[]=x']) {
      const pagina = await nav.get(ruta);
      assert.equal(pagina.estado, 200, ruta);
      assert.ok(!pagina.texto.includes('<script>'), ruta);
    }
    assert.ok((await nav.get('/entrevistas?pestana=salieron')).texto.includes('Ningún paciente salió este día.'));
    const otroDia = (await nav.get('/entrevistas?pestana=salieron&dia=2026-01-01')).texto;
    assert.ok(otroDia.includes('Ningún paciente salió este día.'));
    assert.ok(otroDia.includes('<span class="selector-dia__viendo">2026/01/01</span>'), 'el día elegido sale junto a «Día»');
  });
});

test('CL-05 · los nombres salen escapados en "En curso" y en "Entrevistados"', async () => {
  const { app, sembrar, verde } = preparar();
  await sembrar('2026-11-06', [paciente(3, 'UCI'), paciente(4, 'UCI')]);
  Object.assign(verde('2026-11-06', '992003'), { enCursoPor: 'id-raro', enCursoDesde: new Date(AHORA - 60 * 1000).toISOString() });
  Object.assign(verde('2026-11-06', '992004'), { estado: 'entrevistado', entrevistadoPor: 'id-raro', entrevistadoEn: '2026-11-07T14:00:00Z' });
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const pendientes = (await nav.get('/entrevistas')).texto;
    assert.ok(pendientes.includes('En curso · &lt;img src=x onerror=alert(1)&gt;'));
    const hechas = (await nav.get('/entrevistas?pestana=entrevistados')).texto;
    assert.ok(hechas.includes('&lt;img src=x onerror=alert(1)&gt; · 09:00'));
    assert.ok(!pendientes.includes('<img src=x') && !hechas.includes('<img src=x'));
  });
});
