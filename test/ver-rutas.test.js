'use strict';

// HU-14 · Ver una entrevista y copiar sus campos, de punta a punta con el servidor de prueba
// (Supabase y base falsos). La lectura de verdad (database/14) se prueba en vivo. Todo es inventado (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../app');
const { CONFIG, conServidor } = require('./ayudantes/servidor');
const { crearSupabaseFalso, crearNavegador } = require('./ayudantes/supabase-falso');
const { crearBaseFalsa } = require('./ayudantes/datos-falsos');
const { validarEntrevista } = require('../lib/reglas');

// 7 de noviembre de 2026 a las 10:00 en Colombia.
const AHORA = Date.parse('2026-11-07T15:00:00Z');

const cuentas = () => [
  { id: 'id-ana', correo: 'ana@prueba.test', contrasena: 'clave-ana-123', perfil: { nombre: 'ANA PRUEBA', rol: 'usuario', activo: true } },
  { id: 'id-beto', correo: 'beto@prueba.test', contrasena: 'clave-beto-123', perfil: { nombre: 'BETO PRUEBA', rol: 'usuario', activo: true } },
];

async function preparar() {
  const falso = crearSupabaseFalso(cuentas());
  const falsa = crearBaseFalsa({ reloj: () => AHORA });
  const app = crearApp(CONFIG, { clientes: falso.clientes, fabricaDeDatos: falsa.fabrica, reloj: () => AHORA });
  await falsa.fabrica(null).guardarCenso('2026-11-06', [3, 4, 5].map((orden) => ({
    cedula: `99600${orden}`, fecha_ingreso: '2026-11-05', nombre: `PACIENTE ${orden} PRUEBA`, nombre_busqueda: `paciente ${orden} prueba`,
    piso: 'UCI', cama: `Cama ${orden}`, dias: 0, orden,
  })));
  const verde = (cedula) => {
    const c = [...falsa.base.censos.get('2026-11-06').candidatos.values()].find((x) => x.cedula === cedula);
    falsa.decidirComo(c.id, 'entrevistar', 'id-ana');
    return falsa.base.entrevistas.get(c.clave);
  };
  // Beto la hizo hoy a las 09:00, con un relato de dos líneas y "No sabe" en la placa.
  const hecha = Object.assign(verde('996003'), {
    estado: 'entrevistado', entrevistadoPor: 'id-beto', entrevistadoEn: '2026-11-07T14:00:00Z',
    datos: validarEntrevista({
      edad: '34', fecha_accidente: '2026-11-06', lugar: 'Calle 10 <b>con</b> carrera 5', tipo_declaracion: 'P/M',
      relato: 'Iba de pasajero.\r\nLo cerró un carro.', placa_no_sabe: 'si',
    }, '2026-11-07').datos,
  });
  const salio = Object.assign(verde('996004'), { estado: 'salio', salioPor: 'id-ana', salioEn: '2026-11-07T14:30:00Z' });
  const pendiente = verde('996005');
  return { app, hecha, salio, pendiente };
}

async function entrar(servidor) {
  const nav = crearNavegador(servidor);
  await nav.get('/login');
  await nav.post('/login', { correo: 'ana@prueba.test', contrasena: 'clave-ana-123' });
  return nav;
}

test('HU-14 · "Ver" en cada fila de Entrevistados y Salieron (aclaración 2026-11-19), y en la que ya no está pendiente', async () => {
  const { app, hecha, salio } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    // El enlace lleva de dónde se abrió (pestaña y día), para "Volver" (PYA tanda 12).
    const hechas = (await nav.get('/entrevistas?pestana=entrevistados')).texto;
    assert.ok(hechas.includes(`<a class="boton boton--secundario fila-entrevista__accion" href="/entrevistas/${hecha.id}/ver?desde=entrevistados&amp;dia=2026-11-07">Ver</a>`));
    const salieron = (await nav.get('/entrevistas?pestana=salieron')).texto;
    assert.ok(salieron.includes(`<a class="boton boton--secundario fila-entrevista__accion" href="/entrevistas/${salio.id}/ver?desde=salieron&amp;dia=2026-11-07">Ver</a>`));
    const pendientes = (await nav.get('/entrevistas')).texto;
    assert.ok(!pendientes.includes('/ver">Ver</a>'), 'una pendiente se toca para llenarla (HU-08.5)');
    assert.ok((await nav.get(`/entrevistas/${salio.id}`)).texto.includes(`<a class="boton boton--secundario" href="/entrevistas/${salio.id}/ver">Ver</a>`));
  });
});

test('HU-14.1-5 · la pantalla: cada campo con "Copiar", "—" sin botón, la declaración, "No sabe" y el estado', async () => {
  const { app, hecha } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const pagina = await nav.get(`/entrevistas/${hecha.id}/ver`);
    assert.equal(pagina.estado, 200);
    const t = pagina.texto;
    assert.ok(t.includes('<p class="ver__estado">Entrevistado · Hecha por BETO PRUEBA el 07/11/2026 09:00</p>'), 'HU-14.5');
    assert.ok(t.includes('<span class="ver__valor" id="valor-cedula">996003</span>'));
    assert.ok(t.includes('data-copiar="996003" data-valor="valor-cedula" data-nombre="Cédula" aria-label="Copiar Cédula" hidden>Copiar</button>'), 'nace escondido: lo muestra el JavaScript');
    assert.ok(t.includes('<p id="anuncio-copiar" class="ver__anuncio" role="status" aria-live="polite"></p>'), 'HU-14.2: "Copiado" también para el lector de pantalla');
    assert.ok(t.includes('data-copiar="06/11/2026"'), 'HU-14.4: la fecha DD/MM/AAAA');
    assert.ok(t.includes('data-copiar="P/M - Iba de pasajero.\nLo cerró un carro."'), 'HU-14.4: la declaración, con su salto de línea');
    // HU-14.3 · La hora no se escribió: "—" y sin botón.
    assert.ok(t.includes('<span class="ver__valor" id="valor-hora_accidente">—</span>'));
    assert.ok(!t.includes('data-valor="valor-hora_accidente"'));
    // Aclaración 2026-11-19 · "No sabe" se ve, sin "Copiar".
    assert.ok(t.includes('<span class="ver__valor" id="valor-placa">No sabe</span>'));
    assert.ok(!t.includes('data-valor="valor-placa"'));
    // CL-05 · Lo que escribió una persona va escapado, también dentro del botón.
    assert.ok(t.includes('Calle 10 &lt;b&gt;con&lt;/b&gt; carrera 5'));
    assert.ok(!t.includes('<b>con</b>'));
    assert.ok(t.includes(`<a class="boton" href="/entrevistas/${hecha.id}/corregir">Corregir</a>`));
    assert.ok(t.includes('<a class="boton boton--secundario" href="/entrevistas?pestana=entrevistados&amp;dia=2026-11-07">Volver</a>'));
    assert.ok(t.includes('data-copiado="Copiado" data-manten="Mantén presionado para copiar."'), 'HU-14.2 y CB-22');
    assert.ok(t.includes('<script src="/js/copiar.js" defer></script>'));
    assert.ok(t.includes('<link rel="stylesheet" href="/css/paginas/entrevista-ver.css">'), 'CL-12');
  });
});

test('HU-14.5 · una que salió dice quién la marcó y cuándo; una pendiente, "Pendiente"', async () => {
  const { app, salio, pendiente } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const deSalio = (await nav.get(`/entrevistas/${salio.id}/ver`)).texto;
    assert.ok(deSalio.includes('<p class="ver__estado">Salió · Lo marcó ANA PRUEBA el 07/11/2026 09:30</p>'));
    assert.ok(!deSalio.includes('/corregir">Corregir</a>'), 'una que salió no se corrige');
    assert.ok(deSalio.includes('href="/entrevistas?pestana=salieron&amp;dia=2026-11-07">Volver</a>'));
    assert.ok((await nav.get(`/entrevistas/${pendiente.id}/ver`)).texto.includes('<p class="ver__estado">Pendiente</p>'));
  });
});

test('PYA tanda 12 · "Volver" regresa a la pestaña y el día de donde se abrió, y no acepta cualquier cosa', async () => {
  const { app, salio } = await preparar();
  await conServidor(app, async (servidor) => {
    const nav = await entrar(servidor);
    const volver = async (consulta) => /<a class="boton boton--secundario" href="([^"]+)">Volver<\/a>/.exec((await nav.get(`/entrevistas/${salio.id}/ver${consulta}`)).texto)[1];
    assert.equal(await volver('?desde=salieron&dia=2026-11-01'), '/entrevistas?pestana=salieron&amp;dia=2026-11-01', 'el día que se estaba mirando');
    assert.equal(await volver('?desde=entrevistados'), '/entrevistas?pestana=entrevistados', 'aunque mientras tanto haya cambiado de estado');
    // Lo que no es una de las dos pestañas, o no es un día, no se usa: vuelve por su estado y su día.
    for (const consulta of ['', '?desde=pendientes', '?desde=//otro-sitio', '?desde=salieron&dia=mañana']) {
      const destino = await volver(consulta);
      assert.ok(destino === '/entrevistas?pestana=salieron&amp;dia=2026-11-07' || destino === '/entrevistas?pestana=salieron', consulta);
    }
    assert.equal(await volver('?desde=salieron&dia=mañana'), '/entrevistas?pestana=salieron', 'pestaña válida, día no');
  });
});

test('CB-20 · una entrevista que no existe: "No encontramos esa entrevista."; y sin sesión, al login', async () => {
  const { app, hecha } = await preparar();
  await conServidor(app, async (servidor) => {
    const sinSesion = await crearNavegador(servidor).get(`/entrevistas/${hecha.id}/ver`);
    assert.deepEqual([sinSesion.estado, sinSesion.ubicacion], [303, '/login']);
    const nav = await entrar(servidor);
    const noExiste = await nav.get('/entrevistas/999999/ver');
    assert.equal(noExiste.estado, 404);
    assert.ok(noExiste.texto.includes('No encontramos esa entrevista.'));
    assert.equal((await nav.get('/entrevistas/abc/ver')).estado, 404);
  });
});
