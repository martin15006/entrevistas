'use strict';

// Pruebas EN VIVO contra el Supabase de desarrollo:  npm run test:vivo
// - Crean 3 cuentas @prueba.test con contraseñas al azar (nunca se muestran ni se guardan).
// - Prueban que la base frena las trampas aunque alguien le hable directo (RLS y guardias).
// - Al final borran todo lo que crearon (limpiar_pruebas() de 03-limpiar-pruebas.sql).
// Solo datos inventados (CL-01): cédulas que empiezan por 99 y censos del año 1999.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { esDesarrollo } = require('../scripts/sesion-de-prueba');
const { hoyBogota } = require('../lib/fechas');
const { normalizar } = require('../lib/reglas');
const { crearDatos } = require('../lib/datos');
const { leerBusqueda } = require('../lib/buscar');

const URL_SUPABASE = (process.env.SUPABASE_URL ?? '').trim();
const PUBLICABLE = (process.env.SUPABASE_PUBLISHABLE_KEY ?? '').trim();
const SECRETA = (process.env.SUPABASE_SECRET_KEY ?? '').trim();
const SIN_GUARDAR = { auth: { autoRefreshToken: false, persistSession: false } };
// Estas pruebas crean y borran cuentas y datos: SOLO en la base de desarrollo (PYA tanda 4).
const HAY_ENV = Boolean(URL_SUPABASE && PUBLICABLE && SECRETA) && esDesarrollo(process.env);
const saltar = HAY_ENV ? false : 'falta el .env, o no dice ENTORNO=desarrollo (corre: npm run revisar-env)';

const admin = HAY_ENV ? createClient(URL_SUPABASE, SECRETA, SIN_GUARDAR) : null;
const sufijo = crypto.randomBytes(4).toString('hex');
const cuentas = {};
const creado = {};

const cuentasDeDesarrollo = {}; // para la prueba de que la limpieza no las toca

/**
 * Crea una cuenta con su perfil y le inicia sesión en un cliente propio. Las de las pruebas
 * automáticas empiezan por "tst-"; con prefijo "dev" imita una cuenta de desarrollo de una persona.
 */
async function crearCuenta(clave, { activo = true, prefijo = 'tst', guardarEn = cuentas } = {}) {
  const correo = `${prefijo}-${clave}-${sufijo}@prueba.test`;
  const contrasena = crypto.randomBytes(24).toString('base64url'); // al azar, no se muestra
  const { data, error } = await admin.auth.admin.createUser({ email: correo, password: contrasena, email_confirm: true });
  if (error) throw new Error(`No se creó la cuenta de prueba (${error.code ?? error.status})`);
  const { id } = data.user;
  const { error: errorPerfil } = await admin.from('perfiles').insert({ id, nombre: `TST ${clave.toUpperCase()} PRUEBA`, correo, rol: 'usuario', activo });
  if (errorPerfil) throw new Error(`No se creó el perfil de prueba (${errorPerfil.code})`);
  const cliente = createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR);
  const { error: errorEntrar } = await cliente.auth.signInWithPassword({ email: correo, password: contrasena });
  if (errorEntrar) throw new Error(`La cuenta de prueba no pudo entrar (${errorEntrar.code})`);
  // El correo y la contraseña quedan solo en la memoria de esta prueba (para el login de punta a punta).
  guardarEn[clave] = { id, cliente, correo, contrasena };
}

async function limpiar() {
  for (const { cliente } of Object.values(cuentas)) await cliente.auth.signOut({ scope: 'local' }).catch(() => {});
  const { error } = await admin.rpc('limpiar_pruebas');
  if (error) throw new Error(`limpiar_pruebas falló (${error.code}). ¿Se aplicaron los SQL 03 y 04?`);
  for (const { id } of Object.values(cuentas)) await admin.auth.admin.deleteUser(id);
}

/** Borra a mano la cuenta "de desarrollo" que crea la prueba de la limpieza, y su censo. */
async function borrarCuentasDeDesarrollo() {
  for (const [clave, { id, cliente, censo }] of Object.entries(cuentasDeDesarrollo)) {
    await cliente.auth.signOut({ scope: 'local' }).catch(() => {});
    if (censo) await admin.from('censos').delete().eq('id', censo);
    await admin.auth.admin.deleteUser(id);
    delete cuentasDeDesarrollo[clave];
  }
}

before(async () => {
  if (!HAY_ENV) return;
  await admin.rpc('limpiar_pruebas'); // por si quedó algo de una corrida anterior
  await crearCuenta('ana');
  await crearCuenta('beto');
  await crearCuenta('ceci', { activo: false });
});

after(async () => {
  if (HAY_ENV && Object.keys(cuentas).length > 0) await limpiar().catch(() => {});
  if (HAY_ENV) await borrarCuentasDeDesarrollo().catch(() => {});
});

const fila = ({ data, error }) => {
  assert.equal(error, null, error && `error ${error.code}: ${error.message}`);
  return data;
};

test('CL-03 · en vivo · una cuenta activa lee; una desactivada no ve datos aunque tenga sesión', { skip: saltar }, async () => {
  fila(await cuentas.ana.cliente.from('censos').select('id').limit(1));
  const { data, error } = await cuentas.ceci.cliente.from('censos').select('id');
  assert.equal(error, null);
  assert.deepEqual(data, []);
  const propios = fila(await cuentas.ceci.cliente.from('perfiles').select('id, nombre'));
  assert.deepEqual(propios.map((p) => p.id), [cuentas.ceci.id], 'solo ve su propio perfil');
});

test('CL-02 · en vivo · los compañeros ven el nombre, no el correo', { skip: saltar }, async () => {
  const nombres = fila(await cuentas.ana.cliente.from('perfiles').select('id, nombre').eq('id', cuentas.beto.id));
  assert.equal(nombres[0].nombre, 'TST BETO PRUEBA');
  const { error } = await cuentas.ana.cliente.from('perfiles').select('correo');
  assert.equal(error?.code, '42501', 'pedir el correo debe dar "permiso negado"');
});

test('RN-08 · en vivo · el censo queda a nombre de quien lo sube, aunque diga otra cosa', { skip: saltar }, async () => {
  creado.censo = fila(await cuentas.ana.cliente.from('censos')
    .insert({ fecha: '1999-01-01', subido_por: cuentas.beto.id }).select('id, subido_por').single());
  assert.equal(creado.censo.subido_por, cuentas.ana.id);

  const cedula = `99${crypto.randomInt(10_000_000, 99_999_999)}`;
  creado.estancia = fila(await cuentas.ana.cliente.from('estancias')
    .insert({ cedula, fecha_ingreso: '1999-01-01', nombre: 'TST PACIENTE', nombre_busqueda: 'tst paciente' })
    .select('id').single());
});

test('HU-04.8 · PYA tanda 8 · en vivo · ni directo a la base se crea el censo de un día que no ha llegado', { skip: saltar }, async () => {
  // Dos días adelante en UTC son, como mínimo, mañana en Colombia.
  const futuro = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { error: directo } = await cuentas.ana.cliente.from('censos').insert({ fecha: futuro });
  assert.equal(directo?.code, '22023');
  const { error: porFuncion } = await cuentas.ana.cliente.rpc('guardar_censo', { p_fecha: futuro, p_filas: [] });
  assert.equal(porFuncion?.code, '22023');
  const { count } = await admin.from('censos').select('*', { count: 'exact', head: true }).eq('fecha', futuro);
  assert.equal(count, 0);
});

test('RN-08 · en vivo · un candidato nace sin decidir; la decisión va a nombre de quien decide', { skip: saltar }, async () => {
  const nuevo = fila(await cuentas.ana.cliente.from('candidatos').insert({
    censo_id: creado.censo.id, estancia_id: creado.estancia.id, piso: 'Observacion', cama: '1 (Hombre)', dias: 0, orden: 4,
    decision: 'entrevistar', decidido_por: cuentas.beto.id, decidido_en: '2000-01-01T00:00:00Z',
  }).select('id, decision, decidido_por').single());
  assert.equal(nuevo.decision, null);
  assert.equal(nuevo.decidido_por, null);

  // PYA tanda 5 (database/07): ya no se decide escribiendo directo en la tabla…
  const { error: directo } = await cuentas.ana.cliente.from('candidatos')
    .update({ decision: 'entrevistar', decidido_por: cuentas.beto.id, piso: 'UCI' }).eq('id', nuevo.id);
  assert.equal(directo?.code, '42501', 'una cuenta no cambia candidatos directo');

  // …sino por decidir_candidato, que pone a quien llama como quien decidió.
  const respuesta = fila(await cuentas.ana.cliente.rpc('decidir_candidato', { p_candidato: nuevo.id, p_decision: 'entrevistar', p_desde: null }));
  assert.deepEqual(respuesta, { resultado: 'ok' });
  const decidido = fila(await admin.from('candidatos').select('decision, decidido_por, piso').eq('id', nuevo.id).single());
  assert.equal(decidido.decision, 'entrevistar');
  assert.equal(decidido.decidido_por, cuentas.ana.id, 'no puede decidir a nombre de otro');
  assert.equal(decidido.piso, 'Observacion', 'lo que vino del censo no se cambia');
  creado.candidato = nuevo;
});

test('RN-05 · RN-08 · en vivo · una entrevista nace pendiente y a nombre de quien la crea', { skip: saltar }, async () => {
  // PYA tanda 5: crearla directo ya no se puede, ni con datos de otra persona…
  const { error: directo } = await cuentas.ana.cliente.from('entrevistas').insert({
    estancia_id: creado.estancia.id, candidato_id: creado.candidato.id,
    estado: 'entrevistado', creado_por: cuentas.beto.id, entrevistado_por: cuentas.beto.id,
  });
  assert.equal(directo?.code, '42501', 'una cuenta no crea entrevistas directo');

  // …la crea el verde de la prueba anterior (decidir_candidato), pendiente y a nombre de Ana.
  const [nueva] = fila(await admin.from('entrevistas')
    .select('id, estado, creado_por, entrevistado_por, version, candidato_id').eq('estancia_id', creado.estancia.id));
  assert.equal(nueva.estado, 'pendiente');
  assert.equal(nueva.creado_por, cuentas.ana.id);
  assert.equal(nueva.entrevistado_por, null);
  assert.equal(nueva.version, 1);
  assert.equal(nueva.candidato_id, creado.candidato.id);
  creado.entrevista = nueva;
});

const DATOS_TST = { edad: 30, fecha_accidente: '1999-01-01', lugar: 'TST lugar', tipo_declaracion: 'C/M', relato: 'TST relato' };
const guardarComo = async (cuenta, id, datos = DATOS_TST) => cuentas[cuenta].cliente.rpc('guardar_entrevista', { p_id: id, p_datos: datos });

test('RN-10 · en vivo · no se puede guardar como "entrevistado" sin los 5 datos obligatorios', { skip: saltar }, async () => {
  const sinRelato = { ...DATOS_TST };
  delete sinRelato.relato;
  const { error } = await guardarComo('beto', creado.entrevista.id, sinRelato);
  assert.equal(error?.code, '23514', 'falta el relato: la base debe rechazarlo');
});

test('RN-08 · CL-03 · tanda 9 · en vivo · se guarda solo por guardar_entrevista, y "hecha por" la pone la base', { skip: saltar }, async () => {
  // Desde database/10, una cuenta ya no cambia una entrevista escribiendo directo en la tabla…
  const { error: directo } = await cuentas.beto.cliente.from('entrevistas')
    .update({ ...DATOS_TST, estado: 'entrevistado', entrevistado_por: cuentas.ana.id, creado_por: cuentas.beto.id })
    .eq('id', creado.entrevista.id);
  assert.equal(directo?.code, '42501', 'una cuenta no cambia entrevistas directo');
  // …sino por guardar_entrevista, que la deja a nombre de quien la guarda aunque diga otra cosa.
  assert.deepEqual(fila(await guardarComo('beto', creado.entrevista.id, { ...DATOS_TST, entrevistado_por: cuentas.ana.id })), { resultado: 'ok' });
  const hecha = fila(await admin.from('entrevistas').select('estado, entrevistado_por, creado_por, version, relato').eq('id', creado.entrevista.id).single());
  assert.equal(hecha.estado, 'entrevistado');
  assert.equal(hecha.entrevistado_por, cuentas.beto.id, 'no puede firmar a nombre de otro');
  assert.equal(hecha.creado_por, cuentas.ana.id, 'quién la creó no cambia');
  assert.equal(hecha.version, 2, 'cada cambio sube la versión (CB-17)');
  assert.equal(hecha.relato, 'TST relato');
});

test('CB-17 · CL-03 · en vivo · una entrevista hecha no se pisa: ni guardándola otra vez ni directo (corregir es HU-11)', { skip: saltar }, async () => {
  assert.deepEqual(fila(await guardarComo('ana', creado.entrevista.id, { ...DATOS_TST, relato: 'TST otro relato' })),
    { resultado: 'ya_entrevistado', por: 'TST BETO PRUEBA' });
  const { error } = await cuentas.ana.cliente.from('entrevistas').update({ relato: 'TST relato corregido' }).eq('id', creado.entrevista.id);
  assert.equal(error?.code, '42501', 'corregir llegará con su propia función (HU-11)');
  assert.equal(fila(await admin.from('entrevistas').select('relato').eq('id', creado.entrevista.id).single()).relato, 'TST relato');
});

test('RN-06 · CB-11 · en vivo · una entrevista hecha no vuelve atrás ni se borra', { skip: saltar }, async () => {
  // Ni el servidor con la llave secreta la devuelve a pendiente: el guardia lo frena.
  const { error: atras } = await admin.from('entrevistas').update({ estado: 'pendiente' }).eq('id', creado.entrevista.id);
  assert.equal(atras?.code, '23514', 'volver a pendiente debe dar error');

  // Con su sesión, ni siquiera tiene permiso de borrar entrevistas (PYA tanda 5, database/07).
  const { error: conSesion } = await cuentas.ana.cliente.from('entrevistas').delete().eq('id', creado.entrevista.id);
  assert.equal(conSesion?.code, '42501');
  // Ni siquiera el servidor con la llave secreta puede borrarla: el guardia lo frena.
  const { error: servidor } = await admin.from('entrevistas').delete().eq('id', creado.entrevista.id);
  assert.equal(servidor?.code, '23514');

  const sigue = fila(await admin.from('entrevistas').select('id, estado').eq('id', creado.entrevista.id));
  assert.deepEqual(sigue, [{ id: creado.entrevista.id, estado: 'entrevistado' }]);
});

// --- HU-04 · guardar_censo (database/05). Censos de 1999 (directo a la base) o de 2000 (por la
// pantalla, que no acepta fechas futuras) y cédulas que empiezan por 99. ---

const cedulaInventada = () => `99${crypto.randomInt(10_000_000, 99_999_999)}`;
const candidatoInventado = (orden, dias = 0) => ({
  cedula: cedulaInventada(), fecha_ingreso: '1999-03-01', nombre: `TST PACIENTE ${orden}`,
  nombre_busqueda: `tst paciente ${orden}`, piso: 'Observacion', cama: `${orden} (Hombre)`, dias, orden,
});

test('HU-04.2 · CB-03 · en vivo · guardar_censo guarda en un paso y, la segunda vez, solo agrega los nuevos', { skip: saltar }, async () => {
  const primeros = [candidatoInventado(4), candidatoInventado(5, 1)];
  const primera = fila(await cuentas.beto.cliente.rpc('guardar_censo', { p_fecha: '1999-03-01', p_filas: primeros }));
  assert.equal(primera.censo_nuevo, true);
  assert.equal(primera.agregados, 2);
  assert.equal(primera.ya_estaban, 0);

  const censo = fila(await admin.from('censos').select('id, subido_por').eq('fecha', '1999-03-01').single());
  assert.equal(censo.subido_por, cuentas.beto.id, 'RN-08: "subido por" es quien lo sube');
  assert.equal(censo.id, primera.censo_id);
  const antes = fila(await admin.from('candidatos').select('id, decision, orden').eq('censo_id', censo.id).order('orden'));
  assert.deepEqual(antes.map((c) => [c.orden, c.decision]), [[4, null], [5, null]]);

  // Alguien decide sobre el primero…
  assert.deepEqual(fila(await cuentas.beto.cliente.rpc('decidir_candidato', { p_candidato: antes[0].id, p_decision: 'no_entrevistar', p_desde: null })), { resultado: 'ok' });

  // …y se vuelve a subir el censo del mismo día, con un paciente más.
  const segunda = fila(await cuentas.beto.cliente.rpc('guardar_censo', {
    p_fecha: '1999-03-01', p_filas: [...primeros, candidatoInventado(6)],
  }));
  assert.equal(segunda.censo_nuevo, false);
  assert.equal(segunda.censo_id, censo.id, 'sigue siendo el mismo censo');
  assert.equal(segunda.agregados, 1);
  assert.equal(segunda.ya_estaban, 2);

  const despues = fila(await admin.from('candidatos').select('orden, decision').eq('censo_id', censo.id).order('orden'));
  assert.deepEqual(despues.map((c) => [c.orden, c.decision]), [[4, 'no_entrevistar'], [5, null], [6, null]], 'lo que ya se revisó se conserva');

  // RNF-04 · CL-02: la estancia guarda solo cédula, fecha de ingreso y nombre (y el nombre para buscar).
  const estancia = fila(await admin.from('estancias').select('*').eq('cedula', primeros[0].cedula).single());
  assert.deepEqual(Object.keys(estancia).sort(), ['cedula', 'fecha_ingreso', 'id', 'nombre', 'nombre_busqueda']);
});

test('CL-03 · en vivo · guardar_censo: ni una cuenta desactivada ni un visitante pueden guardar', { skip: saltar }, async () => {
  const filas = [candidatoInventado(7)];
  const { error: desactivada } = await cuentas.ceci.cliente.rpc('guardar_censo', { p_fecha: '1999-03-03', p_filas: filas });
  assert.equal(desactivada?.code, '42501');
  const visitante = createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR);
  const { error: sinSesion } = await visitante.rpc('guardar_censo', { p_fecha: '1999-03-03', p_filas: filas });
  assert.ok(sinSesion, 'un visitante sin sesión no la puede usar');
  const { count } = await admin.from('censos').select('*', { count: 'exact', head: true }).eq('fecha', '1999-03-03');
  assert.equal(count, 0, 'no se guardó nada');
});

// --- HU-05 y HU-06 · revision_del_censo y decidir_candidato (database/06). Censos de mayo de
// 1999, subidos por cuentas tst- (la limpieza los borra), y cédulas que empiezan por 99. ---

const PRIMER_DIA = '1999-05-01';
const SEGUNDO_DIA = '1999-05-02';
const revision = {}; // letra del paciente → cédula; y los id de los candidatos por día

const pacienteDeRevision = (letra, orden, dias, piso = 'Observacion') => ({
  cedula: revision[letra], fecha_ingreso: PRIMER_DIA, nombre: `TST PACIENTE ${letra}`,
  nombre_busqueda: `tst paciente ${letra.toLowerCase()}`, piso, cama: `${orden} (Hombre)`, dias, orden,
});

/** Los id de los candidatos de un día, por letra del paciente. */
async function candidatosDelDia(fecha) {
  const censo = fila(await admin.from('censos').select('id').eq('fecha', fecha).single());
  const filas = fila(await admin.from('candidatos').select('id, estancia_id').eq('censo_id', censo.id));
  const estancias = fila(await admin.from('estancias').select('id, cedula').in('id', filas.map((f) => f.estancia_id)));
  const letraDe = Object.fromEntries(Object.entries(revision).map(([letra, cedula]) => [cedula, letra]));
  const porLetra = {};
  for (const f of filas) porLetra[letraDe[estancias.find((e) => e.id === f.estancia_id).cedula]] = { id: f.id, estancia: f.estancia_id };
  return porLetra;
}

const horaDeLaDecision = async (id) => fila(await admin.from('candidatos').select('decidido_en').eq('id', id).single()).decidido_en;

/**
 * Decide como la pantalla. Al cambiar una decisión, la pantalla manda también su hora: por defecto,
 * la de la decisión que hay ahora (lo que vería quien recién abre la página).
 */
async function decidirComo(cuenta, id, decision, desde = null, desdeEn) {
  const hora = desde !== null && desdeEn === undefined ? await horaDeLaDecision(id) : desdeEn;
  return fila(await cuentas[cuenta].cliente.rpc('decidir_candidato', {
    p_candidato: id, p_decision: decision, p_desde: desde, p_desde_en: hora ?? null,
  }));
}
const entrevistaDe = async (estancia) => fila(await admin.from('entrevistas')
  .select('id, estado, candidato_id, creado_por').eq('estancia_id', estancia));

test('HU-06.2 · RN-05 · RN-08 · en vivo · verde crea la entrevista Pendiente a nombre de quien decide', { skip: saltar }, async () => {
  for (const letra of ['A', 'B', 'C', 'D', 'F', 'G', 'H']) revision[letra] = cedulaInventada();
  fila(await cuentas.ana.cliente.rpc('guardar_censo', {
    p_fecha: PRIMER_DIA,
    p_filas: ['A', 'B', 'C', 'D', 'F', 'G'].map((letra, i) => pacienteDeRevision(letra, i + 2, 0, i < 3 ? 'Observacion' : 'UCI')),
  }));
  revision.primero = await candidatosDelDia(PRIMER_DIA);
  const { A } = revision.primero;

  assert.deepEqual(await decidirComo('ana', A.id, 'entrevistar'), { resultado: 'ok' });
  const candidato = fila(await admin.from('candidatos').select('decision, decidido_por, decidido_en').eq('id', A.id).single());
  assert.equal(candidato.decision, 'entrevistar');
  assert.equal(candidato.decidido_por, cuentas.ana.id);
  assert.ok(candidato.decidido_en);
  const [entrevista] = await entrevistaDe(A.estancia);
  assert.deepEqual([entrevista.estado, entrevista.candidato_id, entrevista.creado_por], ['pendiente', A.id, cuentas.ana.id]);
});

test('HU-06.3 · en vivo · rojo no crea entrevista', { skip: saltar }, async () => {
  const { B } = revision.primero;
  assert.deepEqual(await decidirComo('beto', B.id, 'no_entrevistar'), { resultado: 'ok' });
  assert.deepEqual(await entrevistaDe(B.estancia), []);
  const candidato = fila(await admin.from('candidatos').select('decision, decidido_por').eq('id', B.id).single());
  assert.deepEqual([candidato.decision, candidato.decidido_por], ['no_entrevistar', cuentas.beto.id]);
});

test('HU-06.4 · RN-07 · CB-11 · en vivo · cambiar de color, y con la entrevista hecha ya no se puede', { skip: saltar }, async () => {
  const { A } = revision.primero;
  assert.deepEqual(await decidirComo('ana', A.id, 'no_entrevistar', 'entrevistar'), { resultado: 'ok' });
  assert.deepEqual(await entrevistaDe(A.estancia), [], 'verde → rojo borra la Pendiente');
  assert.deepEqual(await decidirComo('ana', A.id, 'entrevistar', 'no_entrevistar'), { resultado: 'ok' });
  const [otraVez] = await entrevistaDe(A.estancia);
  assert.equal(otraVez.estado, 'pendiente', 'rojo → verde la vuelve a crear');

  assert.deepEqual(fila(await guardarComo('ana', otraVez.id, { ...DATOS_TST, edad: 40, fecha_accidente: '1999-04-30', tipo_declaracion: 'P/M' })), { resultado: 'ok' });
  assert.deepEqual(await decidirComo('beto', A.id, 'no_entrevistar', 'entrevistar'), { resultado: 'ya_entrevistado' });
  const candidato = fila(await admin.from('candidatos').select('decision').eq('id', A.id).single());
  assert.equal(candidato.decision, 'entrevistar', 'no cambió nada');
  assert.equal((await entrevistaDe(A.estancia))[0].estado, 'entrevistado');
});

test('HU-06.5 · CB-16 · en vivo · dos personas a la vez: gana la primera y la otra ve su nombre', { skip: saltar }, async () => {
  const { C } = revision.primero;
  const [deAna, deBeto] = await Promise.all([
    decidirComo('ana', C.id, 'entrevistar'),
    decidirComo('beto', C.id, 'no_entrevistar'),
  ]);
  const resultados = [deAna.resultado, deBeto.resultado].sort();
  assert.deepEqual(resultados, ['ok', 'ya_revisado'], 'exactamente una gana');
  const ganoAna = deAna.resultado === 'ok';
  assert.equal(ganoAna ? deBeto.por : deAna.por, ganoAna ? 'TST ANA PRUEBA' : 'TST BETO PRUEBA', 'la otra ve quién ganó');

  const candidato = fila(await admin.from('candidatos').select('decision, decidido_por').eq('id', C.id).single());
  assert.equal(candidato.decidido_por, ganoAna ? cuentas.ana.id : cuentas.beto.id);
  assert.equal((await entrevistaDe(C.estancia)).length, ganoAna ? 1 : 0, 'la entrevista existe solo si ganó el verde');
});

test('CB-24 · en vivo · el mismo toque dos veces a la vez deja una sola decisión y una sola entrevista', { skip: saltar }, async () => {
  const { D } = revision.primero;
  const dos = await Promise.all([decidirComo('ana', D.id, 'entrevistar'), decidirComo('ana', D.id, 'entrevistar')]);
  assert.deepEqual(dos, [{ resultado: 'ok' }, { resultado: 'ok' }]);
  assert.equal((await entrevistaDe(D.estancia)).length, 1);
});

test('CL-03 · PYA tanda 5 · en vivo · una cuenta no decide ni crea o borra entrevistas escribiendo directo', { skip: saltar }, async () => {
  const { D, G } = revision.primero;
  const { error: decidir } = await cuentas.ana.cliente.from('candidatos').update({ decision: 'entrevistar' }).eq('id', G.id);
  assert.equal(decidir?.code, '42501', 'cambiar la decisión directo');
  const { error: crear } = await cuentas.ana.cliente.from('entrevistas').insert({ estancia_id: G.estancia, candidato_id: G.id, creado_por: cuentas.ana.id });
  assert.equal(crear?.code, '42501', 'crear una entrevista directo');
  const { error: borrar } = await cuentas.ana.cliente.from('entrevistas').delete().eq('estancia_id', D.estancia);
  assert.equal(borrar?.code, '42501', 'borrar una entrevista directo');
  assert.equal(fila(await admin.from('candidatos').select('decision').eq('id', G.id).single()).decision, null);
  assert.equal((await entrevistaDe(G.estancia)).length, 0);
  assert.equal((await entrevistaDe(D.estancia)).length, 1, 'la de D sigue');
});

test('RN-02 · PYA tanda 5 · en vivo · una entrevista no puede apuntar al candidato de otro paciente', { skip: saltar }, async () => {
  const { B, G } = revision.primero;
  // Ni con la llave del servidor: la regla está en la base.
  const { error } = await admin.from('entrevistas').insert({ estancia_id: G.estancia, candidato_id: B.id, creado_por: cuentas.ana.id });
  assert.equal(error?.code, '23503');
  assert.equal((await entrevistaDe(G.estancia)).length, 0);
});

test('RN-07 · CB-11 · en vivo · pasar a rojo justo cuando otra persona marca la entrevista hecha nunca deja las dos cosas', { skip: saltar }, async () => {
  const { D } = revision.primero;
  const hora = await horaDeLaDecision(D.id);
  const [{ id: deD }] = await entrevistaDe(D.estancia);
  const [decision, guardado] = await Promise.all([
    decidirComo('ana', D.id, 'no_entrevistar', 'entrevistar', hora),
    guardarComo('beto', deD, { ...DATOS_TST, edad: 25, fecha_accidente: '1999-04-30' }),
  ]);
  // Las dos se hacen en fila (las dos apartan la entrevista): una sola gana.
  assert.equal(guardado.error, null);
  assert.equal(guardado.data.resultado, decision.resultado === 'ok' ? 'no_existe' : 'ok');
  const candidato = fila(await admin.from('candidatos').select('decision').eq('id', D.id).single());
  const entrevistas = await entrevistaDe(D.estancia);
  if (decision.resultado === 'ok') {
    // Ana llegó primero: rojo, y la entrevista ya no existe (el "hecha" de Beto no cambió nada).
    assert.equal(candidato.decision, 'no_entrevistar');
    assert.deepEqual(entrevistas, []);
  } else {
    // Beto llegó primero: la entrevista está hecha y la decisión sigue en verde.
    assert.equal(decision.resultado, 'ya_entrevistado');
    assert.equal(candidato.decision, 'entrevistar');
    assert.equal(entrevistas[0].estado, 'entrevistado');
  }
});

test('HU-05 · RN-03 · RN-04 · aclaración 2026-11-11 · en vivo · revision_del_censo arma la revisión con la regla de la base', { skip: saltar }, async () => {
  // Al otro día vuelven A (con entrevista), B (rojo del día anterior) y F (sin decidir), y llega H.
  fila(await cuentas.beto.cliente.rpc('guardar_censo', {
    p_fecha: SEGUNDO_DIA,
    p_filas: [pacienteDeRevision('H', 2, 0), pacienteDeRevision('F', 3, 1), pacienteDeRevision('B', 4, 1), pacienteDeRevision('A', 5, 1)],
  }));
  revision.segundo = await candidatosDelDia(SEGUNDO_DIA);
  const ver = async (fecha) => fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: fecha }));
  const porLetra = (resultado, dia) => Object.fromEntries(Object.entries(revision[dia])
    .map(([letra, { id }]) => [letra, resultado.candidatos.find((c) => c.id === id)]));

  let segundo = await ver(SEGUNDO_DIA);
  assert.equal(segundo.censo.fecha, SEGUNDO_DIA);
  assert.deepEqual(segundo.candidatos.map((c) => c.orden), [2, 3, 4, 5], 'en el orden de las filas (RN-09)');
  let de = porLetra(segundo, 'segundo');
  assert.equal(de.A.por_revisar, false, 'RN-03: con entrevista va a "Ya revisados"');
  assert.deepEqual([de.A.otra.decision, de.A.otra.fecha, de.A.otra.por], ['entrevistar', PRIMER_DIA, 'TST ANA PRUEBA']);
  assert.equal(de.B.por_revisar, true, 'RN-04: un rojo de un censo anterior vuelve a "Por revisar"');
  assert.equal(de.B.otra, null);
  assert.equal(de.F.por_revisar, true);
  assert.deepEqual([de.H.cedula, de.H.nombre, de.H.piso, de.H.cama, de.H.dias], [revision.H, 'TST PACIENTE H', 'Observacion', '2 (Hombre)', 0]);

  // HU-05.5 · Del primer día faltan F y G.
  assert.deepEqual(segundo.pendientes.find((p) => p.fecha === PRIMER_DIA), { fecha: PRIMER_DIA, pendientes: 2 });

  // En el primer día no se puede decidir a A (su entrevista manda) ni, después, a F.
  assert.deepEqual(await decidirComo('beto', revision.segundo.A.id, 'no_entrevistar'), { resultado: 'ya_revisado', por: 'TST ANA PRUEBA' });
  assert.deepEqual(await decidirComo('beto', revision.segundo.F.id, 'no_entrevistar'), { resultado: 'ok' });
  assert.deepEqual(await decidirComo('ana', revision.primero.F.id, 'entrevistar'), { resultado: 'ya_revisado', por: 'TST BETO PRUEBA' });

  // Aclaración 2026-11-11 · F se decidió al otro día: en el primero aparece revisado y ya no cuenta.
  const primero = await ver(PRIMER_DIA);
  de = porLetra(primero, 'primero');
  assert.equal(de.F.por_revisar, false);
  assert.deepEqual([de.F.decision, de.F.otra.decision, de.F.otra.fecha, de.F.otra.por], [null, 'no_entrevistar', SEGUNDO_DIA, 'TST BETO PRUEBA']);
  assert.equal(de.G.por_revisar, true);
  assert.equal(de.A.entrevista_hecha, true, 'la entrevista de A es de este censo y está hecha');
  assert.equal(de.A.otra, null);
  segundo = await ver(SEGUNDO_DIA);
  assert.deepEqual(segundo.pendientes.find((p) => p.fecha === PRIMER_DIA), { fecha: PRIMER_DIA, pendientes: 1 });
  assert.ok(segundo.dias.indexOf(SEGUNDO_DIA) < segundo.dias.indexOf(PRIMER_DIA), 'los días, del más nuevo al más viejo');
});

test('CB-16 · HU-06.5 · PYA tanda 5 · en vivo · A→B→A: una pantalla vieja no pisa la decisión de otra persona', { skip: saltar }, async () => {
  const { H } = revision.segundo;
  assert.deepEqual(await decidirComo('ana', H.id, 'entrevistar'), { resultado: 'ok' });
  const loQueAnaVe = await horaDeLaDecision(H.id); // Ana ve su 🟢…
  assert.deepEqual(await decidirComo('beto', H.id, 'no_entrevistar', 'entrevistar'), { resultado: 'ok' }); // …Beto lo pasa a rojo…
  assert.deepEqual(await decidirComo('beto', H.id, 'entrevistar', 'no_entrevistar'), { resultado: 'ok' }); // …y lo vuelve a verde.

  assert.deepEqual(await decidirComo('ana', H.id, 'no_entrevistar', 'entrevistar', loQueAnaVe), { resultado: 'ya_revisado', por: 'TST BETO PRUEBA' });
  const [entrevista] = await entrevistaDe(H.estancia);
  assert.deepEqual([entrevista.estado, entrevista.creado_por], ['pendiente', cuentas.beto.id], 'la entrevista nueva de Beto sigue');
});

test('CL-03 · en vivo · revisión y decisión: ni una cuenta desactivada ni un visitante', { skip: saltar }, async () => {
  const { G } = revision.primero;
  const { error: verDesactivada } = await cuentas.ceci.cliente.rpc('revision_del_censo', { p_fecha: PRIMER_DIA });
  assert.equal(verDesactivada?.code, '42501');
  const { error: decidirDesactivada } = await cuentas.ceci.cliente.rpc('decidir_candidato', { p_candidato: G.id, p_decision: 'entrevistar', p_desde: null });
  assert.equal(decidirDesactivada?.code, '42501');
  const visitante = createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR);
  for (const [nombre, argumentos] of [['revision_del_censo', { p_fecha: PRIMER_DIA }], ['decidir_candidato', { p_candidato: G.id, p_decision: 'entrevistar', p_desde: null }]]) {
    const { error } = await visitante.rpc(nombre, argumentos);
    assert.ok(error, `${nombre}: un visitante no la puede usar`);
  }
  const candidato = fila(await admin.from('candidatos').select('decision').eq('id', G.id).single());
  assert.equal(candidato.decision, null, 'no se decidió nada');
});

test('RN-08 · en vivo · una decisión no vuelve a quedar "sin decidir", y lo inválido se rechaza', { skip: saltar }, async () => {
  const { B, G } = revision.primero;
  // Desde 07 ni siquiera llega al guardia: la cuenta no tiene permiso de cambiar candidatos.
  const { error: aNada } = await cuentas.ana.cliente.from('candidatos').update({ decision: null }).eq('id', B.id);
  assert.equal(aNada?.code, '42501');
  assert.equal(fila(await admin.from('candidatos').select('decision').eq('id', B.id).single()).decision, 'no_entrevistar');
  const { error: invalida } = await cuentas.ana.cliente.rpc('decidir_candidato', { p_candidato: G.id, p_decision: 'quizas', p_desde: null });
  assert.equal(invalida?.code, '22023');
  assert.deepEqual(await decidirComo('ana', 999_999_999, 'entrevistar'), { resultado: 'no_existe' });
});

// --- HU-07 · el rojo anterior (database/08). Censos de junio de 1999, subidos por cuentas tst-. ---

const DIA_DEL_ROJO = '1999-06-01';
const DIA_SIGUIENTE = '1999-06-02';

test('HU-07.1 · HU-07.2 · HU-07.3 · en vivo · el rojo anterior de la misma estancia vuelve con su aviso; otra estancia no', { skip: saltar }, async () => {
  const cedula = cedulaInventada();
  const conCedula = (ingreso, nombre, dias, orden) => ({
    cedula, fecha_ingreso: ingreso, nombre, nombre_busqueda: nombre.toLowerCase(), piso: 'UCI', cama: `${orden} (Hombre)`, dias, orden,
  });

  // El primer día, Beto lo marca en rojo.
  fila(await cuentas.beto.cliente.rpc('guardar_censo', { p_fecha: DIA_DEL_ROJO, p_filas: [conCedula(DIA_DEL_ROJO, 'TST ROJO UNO', 0, 2)] }));
  const primero = fila(await cuentas.beto.cliente.rpc('revision_del_censo', { p_fecha: DIA_DEL_ROJO }));
  assert.equal(primero.candidatos[0].rojo_anterior, null, 'en su propio censo no hay rojo ANTERIOR');
  assert.deepEqual(await decidirComo('beto', primero.candidatos[0].id, 'no_entrevistar'), { resultado: 'ok' });

  // Al otro día vuelve la misma estancia (día 1), y la misma cédula con OTRA fecha de ingreso.
  fila(await cuentas.ana.cliente.rpc('guardar_censo', {
    p_fecha: DIA_SIGUIENTE,
    p_filas: [conCedula(DIA_DEL_ROJO, 'TST ROJO UNO', 1, 2), conCedula(DIA_SIGUIENTE, 'TST ROJO OTRA', 0, 3)],
  }));
  const segundo = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: DIA_SIGUIENTE }));
  const [misma, otra] = segundo.candidatos;
  assert.deepEqual([misma.nombre, misma.cedula, otra.cedula], ['TST ROJO UNO', cedula, cedula]);
  assert.equal(misma.por_revisar, true, 'RN-04: el rojo anterior vuelve a "Por revisar"');
  assert.deepEqual(misma.rojo_anterior, { fecha: DIA_DEL_ROJO, por: 'TST BETO PRUEBA' }, 'HU-07.1: la fecha de ESE censo y quién');
  assert.equal(otra.por_revisar, true);
  assert.equal(otra.rojo_anterior, null, 'HU-07.3: otra estancia, sin aviso');

  // HU-07.2 · Con el aviso, "Entrevistar" funciona igual que en HU-06.
  assert.deepEqual(await decidirComo('ana', misma.id, 'entrevistar'), { resultado: 'ok' });
  const [entrevista] = fila(await admin.from('entrevistas').select('estado, candidato_id, creado_por').eq('candidato_id', misma.id));
  assert.deepEqual([entrevista.estado, entrevista.creado_por], ['pendiente', cuentas.ana.id]);
});

// --- HU-08 · entrevistas_del_dia (database/09 y 10, enmienda 5). Censos de julio de 1999, subidos por cuentas tst-. ---

const DIA_UNO = '1999-07-01';
const DIA_DOS = '1999-07-02';

test('HU-08.2 · HU-08.3 · HU-08.6 · en vivo · entrevistas_del_dia: pendientes de todos los días, y hechas y salidas del día', { skip: saltar }, async () => {
  const cedulas = { uno: cedulaInventada(), dos: cedulaInventada(), tres: cedulaInventada(), cuatro: cedulaInventada(), cinco: cedulaInventada() };
  const filaDe = (clave, ingreso, orden) => ({
    cedula: cedulas[clave], fecha_ingreso: ingreso, nombre: `TST ENTREVISTA ${clave.toUpperCase()}`,
    nombre_busqueda: `tst entrevista ${clave}`, piso: 'UCI', cama: `${orden} (Hombre)`, dias: 0, orden,
  });
  const candidatoDe = async (fecha) => fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: fecha })).candidatos;

  const entrevistaDeCandidato = async (id) => fila(await admin.from('entrevistas').select('id').eq('candidato_id', id).single()).id;

  // Día uno: UNO queda pendiente (y Beto la abre); DOS la entrevista Beto hoy; CINCO se entrevistó
  // el mismo 01/07 a las 23:30 de Colombia (04:30 del 02/07 en UTC).
  fila(await cuentas.beto.cliente.rpc('guardar_censo', {
    p_fecha: DIA_UNO, p_filas: [filaDe('uno', DIA_UNO, 2), filaDe('dos', DIA_UNO, 3), filaDe('cinco', DIA_UNO, 4)],
  }));
  const [uno, dos, cinco] = await candidatoDe(DIA_UNO);
  for (const c of [uno, dos, cinco]) assert.deepEqual(await decidirComo('ana', c.id, 'entrevistar'), { resultado: 'ok' });
  assert.equal(fila(await cuentas.beto.cliente.rpc('abrir_entrevista', { p_id: await entrevistaDeCandidato(uno.id) })).resultado, 'ok');
  assert.deepEqual(fila(await guardarComo('beto', await entrevistaDeCandidato(dos.id))), { resultado: 'ok' });
  const deCinco = await entrevistaDeCandidato(cinco.id);
  assert.deepEqual(fila(await guardarComo('beto', deCinco)), { resultado: 'ok' });
  fila(await admin.from('entrevistas').update({ entrevistado_en: '1999-07-02T04:30:00Z' }).eq('id', deCinco).select('id'));

  // Día dos: TRES queda pendiente y CUATRO sale hoy ("Salió" es HU-10: aquí lo marca el servidor).
  fila(await cuentas.ana.cliente.rpc('guardar_censo', { p_fecha: DIA_DOS, p_filas: [filaDe('tres', DIA_DOS, 2), filaDe('cuatro', DIA_DOS, 3)] }));
  const [tres, cuatro] = await candidatoDe(DIA_DOS);
  assert.deepEqual(await decidirComo('ana', tres.id, 'entrevistar'), { resultado: 'ok' });
  assert.deepEqual(await decidirComo('ana', cuatro.id, 'entrevistar'), { resultado: 'ok' });
  fila(await admin.from('entrevistas').update({ estado: 'salio', salio_por: cuentas.ana.id, salio_en: new Date().toISOString() })
    .eq('candidato_id', cuatro.id).select('id'));

  const hoy = hoyBogota(new Date());
  const deAna = fila(await cuentas.ana.cliente.rpc('entrevistas_del_dia', { p_fecha: null }));
  assert.deepEqual([deAna.hoy, deAna.dia], [hoy, hoy], 'un solo reloj: hoy lo dice la base, en Colombia');
  assert.ok(deAna.dias_censo.indexOf(DIA_DOS) < deAna.dias_censo.indexOf(DIA_UNO), 'los días con censo, del más nuevo al más viejo');
  assert.equal(deAna.dias[0], hoy, 'HU-08.3: el selector empieza en hoy');
  assert.ok(deAna.dias.includes(DIA_UNO), 'y trae el día en que se hizo algo');
  const nuestras = (lista) => lista.filter((e) => Object.values(cedulas).includes(e.cedula));
  const pendientes = nuestras(deAna.pendientes);
  assert.deepEqual(pendientes.map((p) => [p.nombre, p.censo_fecha]), [['TST ENTREVISTA UNO', DIA_UNO], ['TST ENTREVISTA TRES', DIA_DOS]], 'de todos los días, las más viejas primero');
  assert.deepEqual([pendientes[0].piso, pendientes[0].cama], ['UCI', '2 (Hombre)']);
  // HU-08.5 · El id de la fila (el del enlace al formulario) es el de la ENTREVISTA de esa misma cédula.
  const [suEntrevista] = fila(await admin.from('entrevistas').select('id, estancia_id').eq('id', pendientes[0].id));
  const [suEstancia] = fila(await admin.from('estancias').select('cedula').eq('id', suEntrevista.estancia_id));
  assert.equal(suEstancia.cedula, cedulas.uno);
  assert.equal(pendientes[0].en_curso_por, 'TST BETO PRUEBA', 'RN-13: la abrió Beto');
  assert.ok(!('en_curso_mio' in pendientes[0]) && !('en_curso_desde' in pendientes[0]), 'el servidor ya no hace la cuenta');
  assert.equal(pendientes[1].en_curso_por, null);

  // Enmienda 5 · Hoy: DOS (del censo del día uno, entrevistada hoy) y CUATRO (salió hoy), cada una con su censo.
  assert.deepEqual(nuestras(deAna.entrevistados).map((e) => [e.nombre, e.censo_fecha, e.por]), [['TST ENTREVISTA DOS', DIA_UNO, 'TST BETO PRUEBA']]);
  assert.deepEqual(nuestras(deAna.salieron).map((e) => [e.nombre, e.censo_fecha, e.por]), [['TST ENTREVISTA CUATRO', DIA_DOS, 'TST ANA PRUEBA']]);
  assert.ok(nuestras(deAna.salieron)[0].en);

  // RNF-15 · A las 23:30 del 01/07 en Colombia todavía es el 01/07.
  const delUno = fila(await cuentas.ana.cliente.rpc('entrevistas_del_dia', { p_fecha: DIA_UNO }));
  assert.equal(delUno.dia, DIA_UNO);
  assert.deepEqual(nuestras(delUno.entrevistados).map((e) => [e.nombre, e.censo_fecha]), [['TST ENTREVISTA CINCO', DIA_UNO]]);
  assert.equal(nuestras(delUno.pendientes).length, 2, 'las pendientes no dependen del día elegido');
  const delDos = fila(await cuentas.ana.cliente.rpc('entrevistas_del_dia', { p_fecha: DIA_DOS }));
  assert.deepEqual(nuestras(delDos.entrevistados), [], 'en UTC ya era el 02/07, pero en Colombia no');

  const deBeto = fila(await cuentas.beto.cliente.rpc('entrevistas_del_dia', { p_fecha: null }));
  assert.equal(nuestras(deBeto.pendientes)[0].en_curso_por, null, 'para Beto no hay aviso: la abrió él');

  // CB-27 · A los 14 minutos sigue el aviso; a los 16, ya no (con el reloj de la base).
  const deUno = await entrevistaDeCandidato(uno.id);
  const haceMinutos = (minutos) => new Date(Date.now() - minutos * 60 * 1000).toISOString();
  const avisoDeUno = async () => nuestras(fila(await cuentas.ana.cliente.rpc('entrevistas_del_dia', { p_fecha: null })).pendientes)[0].en_curso_por;
  fila(await admin.from('entrevistas').update({ en_curso_desde: haceMinutos(12) }).eq('id', deUno).select('id'));
  assert.equal(await avisoDeUno(), 'TST BETO PRUEBA');
  fila(await admin.from('entrevistas').update({ en_curso_desde: haceMinutos(18) }).eq('id', deUno).select('id'));
  assert.equal(await avisoDeUno(), null);

  // CL-03 · Ni una cuenta desactivada ni un visitante.
  const { error: desactivada } = await cuentas.ceci.cliente.rpc('entrevistas_del_dia', { p_fecha: null });
  assert.equal(desactivada?.code, '42501');
  const { error: visitante } = await createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR).rpc('entrevistas_del_dia', { p_fecha: null });
  assert.ok(visitante, 'un visitante no la puede usar');
});

// --- HU-09 · llenar la entrevista (database/10). Censo de agosto de 1999, subido por una cuenta tst-. ---

const DIA_FORMULARIO = '1999-08-01';

test('HU-09 · RN-13 · CB-17 · CB-24 · en vivo · ver, abrir, soltar y guardar una entrevista por sus funciones', { skip: saltar }, async () => {
  const cedulas = { siete: cedulaInventada(), ocho: cedulaInventada(), nueve: cedulaInventada() };
  const filaDe = (clave, orden) => ({
    cedula: cedulas[clave], fecha_ingreso: DIA_FORMULARIO, nombre: `TST FORMULARIO ${clave.toUpperCase()}`,
    nombre_busqueda: `tst formulario ${clave}`, piso: 'Observacion', cama: `${orden} (Mujer)`, dias: 0, orden,
  });
  fila(await cuentas.ana.cliente.rpc('guardar_censo', { p_fecha: DIA_FORMULARIO, p_filas: [filaDe('siete', 2), filaDe('ocho', 3), filaDe('nueve', 4)] }));
  const candidatos = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: DIA_FORMULARIO })).candidatos;
  for (const c of candidatos) assert.deepEqual(await decidirComo('ana', c.id, 'entrevistar'), { resultado: 'ok' });
  const idDe = async (clave) => {
    const { id: estancia } = fila(await admin.from('estancias').select('id').eq('cedula', cedulas[clave]).single());
    return fila(await admin.from('entrevistas').select('id').eq('estancia_id', estancia).single()).id;
  };
  const [siete, ocho, nueve] = [await idDe('siete'), await idDe('ocho'), await idDe('nueve')];
  const llamar = async (cuenta, funcion, argumentos) => fila(await cuentas[cuenta].cliente.rpc(funcion, argumentos));
  const enLaBase = async (id) => fila(await admin.from('entrevistas')
    .select('estado, en_curso_por, en_curso_desde, entrevistado_por, edad, hora_accidente, telefono, placa, placa_no_sabe, lugar').eq('id', id).single());

  // HU-09.1 · Lo que muestra el formulario.
  const vista = await llamar('ana', 'ver_entrevista', { p_id: siete });
  assert.deepEqual(
    [vista.estado, vista.cedula, vista.nombre, vista.piso, vista.cama, vista.censo_fecha, vista.hoy, vista.en_curso_por, vista.edad, vista.placa_no_sabe],
    ['pendiente', cedulas.siete, 'TST FORMULARIO SIETE', 'Observacion', '2 (Mujer)', DIA_FORMULARIO, hoyBogota(new Date()), null, null, false],
  );
  assert.equal(await llamar('ana', 'ver_entrevista', { p_id: 999_999_999 }), null, 'CB-20: la que no existe');

  // RN-13 · HU-09.9 · Beto la abre: para Ana dice su nombre; para Beto, no. abrir da la hora de esa apertura.
  const deBeto = await llamar('beto', 'abrir_entrevista', { p_id: siete });
  assert.equal(deBeto.resultado, 'ok');
  assert.equal(Date.parse(deBeto.desde), Date.parse((await enLaBase(siete)).en_curso_desde), 'la hora es la de la base');
  assert.equal((await llamar('ana', 'ver_entrevista', { p_id: siete })).en_curso_por, 'TST BETO PRUEBA');
  assert.equal((await llamar('beto', 'ver_entrevista', { p_id: siete })).en_curso_por, null);
  // Ana no la puede soltar (no es suya) ni quitársela sin "Abrir igual" (PYA tanda 9); con "Abrir igual", sí.
  await llamar('ana', 'soltar_entrevista', { p_id: siete, p_desde: deBeto.desde });
  assert.equal((await enLaBase(siete)).en_curso_por, cuentas.beto.id);
  assert.deepEqual(await llamar('ana', 'abrir_entrevista', { p_id: siete }), { resultado: 'en_curso', por: 'TST BETO PRUEBA' });
  assert.equal((await enLaBase(siete)).en_curso_por, cuentas.beto.id, 'sin "Abrir igual" no se la quitó');
  const deAna = await llamar('ana', 'abrir_entrevista', { p_id: siete, p_igual: true });
  assert.equal(deAna.resultado, 'ok');
  assert.equal((await enLaBase(siete)).en_curso_por, cuentas.ana.id);
  // Beto, al irse de su pantalla, suelta SU apertura: ya no es la vigente, así que no le quita nada a Ana.
  await llamar('beto', 'soltar_entrevista', { p_id: siete, p_desde: deBeto.desde });
  assert.equal((await enLaBase(siete)).en_curso_por, cuentas.ana.id);
  // Ana suelta con una hora vieja (recargó): nada; con la de su apertura: sí. Y la vuelve a abrir.
  await llamar('ana', 'soltar_entrevista', { p_id: siete, p_desde: deBeto.desde });
  assert.equal((await enLaBase(siete)).en_curso_por, cuentas.ana.id);
  await llamar('ana', 'soltar_entrevista', { p_id: siete, p_desde: deAna.desde });
  assert.equal((await enLaBase(siete)).en_curso_por, null);
  assert.equal((await llamar('ana', 'abrir_entrevista', { p_id: siete })).resultado, 'ok');
  // Al cerrar sesión se sueltan todas las suyas (soltar_mis_entrevistas).
  assert.equal((await llamar('ana', 'abrir_entrevista', { p_id: nueve })).resultado, 'ok');
  assert.deepEqual(await llamar('ana', 'soltar_mis_entrevistas', {}), { resultado: 'ok' });
  assert.deepEqual([(await enLaBase(siete)).en_curso_por, (await enLaBase(nueve)).en_curso_por], [null, null]);
  assert.equal((await llamar('ana', 'abrir_entrevista', { p_id: siete })).resultado, 'ok');

  // RN-10 · PYA tanda 9 · Un lugar o un relato hechos solo de espacios, saltos o invisibles no cuentan.
  const invisible = String.fromCharCode(0x200b);
  for (const vacio of [{ lugar: '\t\n' }, { relato: `${invisible}\r\n${invisible}` }, { lugar: String.fromCharCode(0xa0) }]) {
    const { error } = await guardarComo('ana', siete, { ...DATOS_TST, ...vacio });
    assert.equal(error?.code, '23514', JSON.stringify(vacio));
  }
  assert.equal((await enLaBase(siete)).estado, 'pendiente');

  // HU-09.6 · La base tampoco acepta una fecha del accidente posterior a hoy.
  const futuro = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { error: fechaFutura } = await guardarComo('ana', siete, { ...DATOS_TST, fecha_accidente: futuro });
  assert.equal(fechaFutura?.code, '22023');
  assert.equal((await enLaBase(siete)).estado, 'pendiente');

  // HU-09.4 · Se guarda: pasa a Entrevistado a nombre de Ana y deja de estar "En curso" (PYA tanda 8).
  // La base limpia el texto como el servidor: espacios juntos como uno y nada en los bordes.
  const datos = { ...DATOS_TST, lugar: ' TST\t lugar ', hora_accidente: '18:40', telefono: '3001234567', placa: 'ABC12D', placa_no_sabe: false };
  assert.deepEqual(fila(await guardarComo('ana', siete, datos)), { resultado: 'ok' });
  const guardada = await enLaBase(siete);
  assert.deepEqual(
    [guardada.estado, guardada.entrevistado_por, guardada.en_curso_por, guardada.en_curso_desde, guardada.edad, guardada.hora_accidente, guardada.telefono, guardada.placa, guardada.lugar],
    ['entrevistado', cuentas.ana.id, null, null, 30, '18:40:00', '3001234567', 'ABC12D', 'TST lugar'],
  );
  // CB-24 · El mismo guardado otra vez: ok, sin cambiar nada. Con OTROS datos, aunque sea Ana: no pisa
  // y avisa (PYA tanda 9). CB-17 · De otra persona: no la pisa.
  assert.deepEqual(fila(await guardarComo('ana', siete, datos)), { resultado: 'ok' });
  assert.deepEqual(fila(await guardarComo('ana', siete, { ...datos, edad: 38 })), { resultado: 'ya_entrevistado', por: 'TST ANA PRUEBA' });
  assert.deepEqual(fila(await guardarComo('beto', siete, { ...DATOS_TST, edad: 99 })), { resultado: 'ya_entrevistado', por: 'TST ANA PRUEBA' });
  assert.equal((await enLaBase(siete)).edad, 30);
  assert.deepEqual(await llamar('beto', 'abrir_entrevista', { p_id: siete }), { resultado: 'no_pendiente' });
  // Enmienda 5 · Sale hoy en "Entrevistados", con su censo.
  const hoyHechas = fila(await cuentas.ana.cliente.rpc('entrevistas_del_dia', { p_fecha: null })).entrevistados;
  assert.deepEqual(hoyHechas.filter((e) => e.id === siete).map((e) => [e.censo_fecha, e.por]), [[DIA_FORMULARIO, 'TST ANA PRUEBA']]);

  // CB-17 · Dos personas guardan la misma a la vez: gana una sola.
  const [guardaAna, guardaBeto] = await Promise.all([guardarComo('ana', nueve), guardarComo('beto', nueve, { ...DATOS_TST, edad: 41 })]);
  assert.deepEqual([guardaAna.error, guardaBeto.error], [null, null]);
  const resultados = [guardaAna.data.resultado, guardaBeto.data.resultado].sort();
  assert.deepEqual(resultados, ['ok', 'ya_entrevistado']);
  const ganoAna = guardaAna.data.resultado === 'ok';
  assert.equal((await enLaBase(nueve)).edad, ganoAna ? 30 : 41, 'quedaron los datos de quien ganó');

  // Si alguien marcó "Salió" mientras se llenaba, no se guarda (Salió llega con HU-10: aquí lo marca el servidor).
  fila(await admin.from('entrevistas').update({ estado: 'salio', salio_por: cuentas.beto.id, salio_en: new Date().toISOString() }).eq('id', ocho).select('id'));
  assert.deepEqual(fila(await guardarComo('ana', ocho)), { resultado: 'salio', por: 'TST BETO PRUEBA' });
  assert.equal((await enLaBase(ocho)).estado, 'salio');
  assert.deepEqual(fila(await guardarComo('ana', 999_999_999)), { resultado: 'no_existe' });
  assert.deepEqual(await llamar('ana', 'abrir_entrevista', { p_id: 999_999_999 }), { resultado: 'no_existe' });

  // CL-03 · Ni una cuenta desactivada ni un visitante.
  const visitante = createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR);
  for (const [funcion, argumentos] of [['ver_entrevista', { p_id: siete }], ['abrir_entrevista', { p_id: siete }],
    ['soltar_entrevista', { p_id: siete, p_desde: new Date().toISOString() }], ['soltar_mis_entrevistas', {}],
    ['guardar_entrevista', { p_id: siete, p_datos: DATOS_TST }]]) {
    const { error: desactivada } = await cuentas.ceci.cliente.rpc(funcion, argumentos);
    assert.equal(desactivada?.code, '42501', `${funcion}: cuenta desactivada`);
    const { error: sinSesion } = await visitante.rpc(funcion, argumentos);
    assert.ok(sinSesion, `${funcion}: un visitante no la puede usar`);
  }
});

// --- Tanda 10 (database/11) · historial, Salió y Deshacer, y el pedido de rojo. Censos de septiembre de 1999. ---

const DIA_SALIO = '1999-09-01';
const DIA_PEDIDO = '1999-09-02';
const DIA_PROTEGER = '1999-09-03'; // database/12 (PYA tanda 10)
const DIA_CORREGIR = '1999-09-04'; // database/13 (HU-11, tanda 11)

/** Un censo inventado de un día con esos pacientes (por clave), decididos en verde por Ana; los ids de sus entrevistas. */
async function censoConVerdes(fecha, claves) {
  const cedulas = Object.fromEntries(claves.map((clave) => [clave, cedulaInventada()]));
  fila(await cuentas.ana.cliente.rpc('guardar_censo', {
    p_fecha: fecha,
    p_filas: claves.map((clave, i) => ({
      cedula: cedulas[clave], fecha_ingreso: fecha, nombre: `TST ${clave.toUpperCase()}`, nombre_busqueda: `tst ${clave}`,
      piso: 'UCI', cama: `${i + 2} (Hombre)`, dias: 0, orden: i + 2,
    })),
  }));
  const candidatos = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: fecha })).candidatos;
  const ids = {};
  for (const clave of claves) {
    const c = candidatos.find((x) => x.cedula === cedulas[clave]);
    assert.deepEqual(await decidirComo('ana', c.id, 'entrevistar'), { resultado: 'ok' });
    ids[clave] = { candidato: c.id, entrevista: fila(await admin.from('entrevistas').select('id').eq('candidato_id', c.id).single()).id };
  }
  return ids;
}
const historialDe = async (candidato) => fila(await admin.from('historial').select('accion, por, entrevista_id, detalle, en').eq('candidato_id', candidato).order('id'));
const rpcDe = async (cuenta, funcion, argumentos) => fila(await cuentas[cuenta].cliente.rpc(funcion, argumentos));

test('HU-10 · RN-14 · en vivo · Salió y Deshacer, con su historial; pasados 3 días ya no se deshace', { skip: saltar }, async () => {
  const { uno, dos } = await censoConVerdes(DIA_SALIO, ['uno', 'dos']);
  assert.deepEqual(await rpcDe('beto', 'marcar_salio', { p_id: uno.entrevista }), { resultado: 'ok' });
  const salida = fila(await admin.from('entrevistas').select('estado, salio_por, salio_en').eq('id', uno.entrevista).single());
  assert.deepEqual([salida.estado, salida.salio_por], ['salio', cuentas.beto.id], 'RN-08: a nombre de quien la marcó');
  // HU-14.5 (database/14) · La pantalla de ver lee quién la marcó y cuándo.
  const vista = await rpcDe('ana', 'ver_entrevista', { p_id: uno.entrevista });
  assert.deepEqual([vista.salio_por, Date.parse(vista.salio_en)], ['TST BETO PRUEBA', Date.parse(salida.salio_en)]);
  assert.deepEqual(await rpcDe('beto', 'marcar_salio', { p_id: uno.entrevista }), { resultado: 'ok' }, 'CB-24');
  assert.deepEqual(await rpcDe('ana', 'marcar_salio', { p_id: uno.entrevista }), { resultado: 'ya_salio', por: 'TST BETO PRUEBA' });

  // HU-10.2 · Deshacer la devuelve a Pendiente y el historial guarda quién la había marcado.
  assert.deepEqual(await rpcDe('ana', 'deshacer_salio', { p_id: uno.entrevista }), { resultado: 'ok' });
  assert.equal(fila(await admin.from('entrevistas').select('estado').eq('id', uno.entrevista).single()).estado, 'pendiente');
  const historial = await historialDe(uno.candidato);
  assert.deepEqual(historial.map((h) => [h.accion, h.por]), [
    ['verde', cuentas.ana.id], ['salio', cuentas.beto.id], ['deshacer_salio', cuentas.ana.id],
  ]);
  assert.equal(historial[2].detalle.salio_por, cuentas.beto.id);

  // Pasados 3 días (la hora se pone a mano con la llave del servidor) ya no se puede deshacer.
  // La hora se mide con el reloj de este PC, que puede ir unos segundos distinto al de la base: por eso
  // 2 minutos de margen a cada lado del límite (tanda 11: con el reloj adelantado, el límite exacto fallaba).
  assert.deepEqual(await rpcDe('beto', 'marcar_salio', { p_id: dos.entrevista }), { resultado: 'ok' });
  const haceDias = (dias, segundos = 0) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000 + segundos * 1000).toISOString();
  fila(await admin.from('entrevistas').update({ salio_en: haceDias(3, 120) }).eq('id', dos.entrevista).select('id'));
  const deHoy = fila(await cuentas.ana.cliente.rpc('entrevistas_del_dia', { p_fecha: hoyBogota(new Date(haceDias(3, 120))) })).salieron;
  assert.equal(deHoy.find((s) => s.id === dos.entrevista)?.puede_deshacer, true, 'a las 71:58, todavía');
  fila(await admin.from('entrevistas').update({ salio_en: haceDias(3, -120) }).eq('id', dos.entrevista).select('id'));
  assert.deepEqual(await rpcDe('ana', 'deshacer_salio', { p_id: dos.entrevista }), { resultado: 'vencido' });
  assert.equal(fila(await admin.from('entrevistas').select('estado').eq('id', dos.entrevista).single()).estado, 'salio');

  // RN-14 · El historial no se cambia ni se borra: ni con la llave del servidor (desde database/12 ni
  // tiene el permiso: 42501); las cuentas ni lo escriben.
  const { error: cambiar } = await admin.from('historial').update({ por: null }).eq('candidato_id', uno.candidato);
  assert.equal(cambiar?.code, '42501');
  const { error: borrar } = await admin.from('historial').delete().eq('candidato_id', uno.candidato);
  assert.equal(borrar?.code, '42501');
  const { error: inventar } = await admin.from('historial').insert({ accion: 'verde', candidato_id: uno.candidato });
  assert.equal(inventar?.code, '42501', 'ni la llave del servidor lo escribe');
  const { error: escribir } = await cuentas.ana.cliente.from('historial').insert({ accion: 'verde', candidato_id: uno.candidato });
  assert.equal(escribir?.code, '42501');
  const { error: vaciar } = await cuentas.ana.cliente.from('entrevistas').update({ estado: 'salio' }).eq('id', uno.entrevista);
  assert.equal(vaciar?.code, '42501', 'Salió solo por su función');
  assert.equal((await historialDe(uno.candidato)).length, 3);
  assert.ok(fila(await cuentas.ana.cliente.from('historial').select('id').eq('candidato_id', uno.candidato)).length === 3, 'las cuentas activas lo leen');
});

test('HU-06.6 · HU-06.7 · RN-14 · en vivo · el pedido de rojo: cancelar, confirmar, retirar, vencer y sin efecto', { skip: saltar }, async () => {
  const { a, b, c, d } = await censoConVerdes(DIA_PEDIDO, ['a', 'b', 'c', 'd']);
  const horaDe = async (candidato) => fila(await admin.from('candidatos').select('decidido_en').eq('id', candidato).single()).decidido_en;
  const rojo = async (cuenta, candidato, pedir = false) => fila(await cuentas[cuenta].cliente.rpc('decidir_candidato', {
    p_candidato: candidato, p_decision: 'no_entrevistar', p_desde: 'entrevistar', p_desde_en: await horaDe(candidato), p_pedir: pedir,
  }));
  for (const x of [a, b, c, d]) assert.equal((await rpcDe('beto', 'abrir_entrevista', { p_id: x.entrevista })).resultado, 'ok');

  // HU-06.6 · Beto la está haciendo: sin pedir, no pasa; Revisión le dice a Ana "En curso".
  assert.deepEqual(await rojo('ana', a.candidato), { resultado: 'en_curso', por: 'TST BETO PRUEBA' });
  const enRevision = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: DIA_PEDIDO })).candidatos.find((x) => x.id === a.candidato);
  assert.equal(enRevision.en_curso, 'TST BETO PRUEBA');
  assert.equal(enRevision.pedido, null);

  // HU-06.7 · Pedirlo: 3 minutos para responder.
  const pedido = await rojo('ana', a.candidato, true);
  assert.deepEqual([pedido.resultado, pedido.para], ['pedido', 'TST BETO PRUEBA']);
  const minutos = (Date.parse(pedido.vence_en) - Date.now()) / 60000;
  // Se mide con el reloj de este PC, que puede ir unos segundos distinto al de la base: margen de 30 s.
  assert.ok(minutos > 2.5 && minutos < 3.5, `vence en 3 minutos (${minutos.toFixed(2)})`);
  assert.equal((await rojo('ana', a.candidato, true)).pedido, pedido.pedido, 'CB-24: el mismo pedido');
  const { error: deCeci } = await cuentas.ceci.cliente.rpc('decidir_candidato', {
    p_candidato: a.candidato, p_decision: 'no_entrevistar', p_desde: 'entrevistar', p_desde_en: await horaDe(a.candidato), p_pedir: true,
  });
  assert.equal(deCeci?.code, '42501', 'una cuenta desactivada ni llega');
  const conPedido = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: DIA_PEDIDO })).candidatos.find((x) => x.id === a.candidato);
  assert.deepEqual([conPedido.pedido.id, conPedido.pedido.mio, conPedido.pedido.para], [pedido.pedido, true, 'TST BETO PRUEBA']);
  const paraBeto = await rpcDe('beto', 'estado_de_entrevista', { p_id: a.entrevista });
  assert.deepEqual([paraBeto.estado, paraBeto.pedido.id, paraBeto.pedido.para_mi, paraBeto.pedido.por, paraBeto.pedido.paciente],
    ['pendiente', pedido.pedido, true, 'TST ANA PRUEBA', 'TST A']);
  assert.deepEqual(await rpcDe('ana', 'responder_pedido_rojo', { p_pedido: pedido.pedido, p_confirmar: true }), { resultado: 'no_es_tuyo' });
  assert.deepEqual(await rpcDe('beto', 'retirar_pedido_rojo', { p_pedido: pedido.pedido }), { resultado: 'no_es_tuyo' });

  // Beto cancela: sigue en verde y sigue haciéndola.
  assert.deepEqual(await rpcDe('beto', 'responder_pedido_rojo', { p_pedido: pedido.pedido, p_confirmar: false }), { resultado: 'cancelado' });
  assert.deepEqual([(await rpcDe('ana', 'pedido_rojo', { p_pedido: pedido.pedido })).estado, (await rpcDe('ana', 'pedido_rojo', { p_pedido: pedido.pedido })).respondido_por], ['cancelado', 'TST BETO PRUEBA']);
  assert.equal(fila(await admin.from('candidatos').select('decision').eq('id', a.candidato).single()).decision, 'entrevistar');

  // Martín, 2026-11-17 · Beto ya dijo que no: Ana no se lo vuelve a pedir en los 15 minutos siguientes.
  assert.deepEqual(await rojo('ana', a.candidato, true), { resultado: 'pedido_cancelado', por: 'TST BETO PRUEBA' });
  // Se adelanta la hora en que canceló (con la llave del servidor): pasados los 15 minutos, sí.
  fila(await admin.from('pedidos_rojo').update({ respondido_en: new Date(Date.now() - 16 * 60 * 1000).toISOString() }).eq('id', pedido.pedido).select('id'));

  // Otro pedido, y Beto confirma: rojo a nombre de Ana, sin la Pendiente.
  const otro = await rojo('ana', a.candidato, true);
  assert.deepEqual(await rpcDe('beto', 'responder_pedido_rojo', { p_pedido: otro.pedido, p_confirmar: true }), { resultado: 'confirmado' });
  const decidido = fila(await admin.from('candidatos').select('decision, decidido_por').eq('id', a.candidato).single());
  assert.deepEqual([decidido.decision, decidido.decidido_por], ['no_entrevistar', cuentas.ana.id]);
  assert.deepEqual(fila(await admin.from('entrevistas').select('id').eq('id', a.entrevista)), []);
  const despues = await rpcDe('beto', 'estado_de_entrevista', { p_id: a.entrevista });
  assert.deepEqual([despues.estado, despues.pedido, despues.rojo], [null, null, { id: otro.pedido, estado: 'confirmado' }]);
  assert.deepEqual((await historialDe(a.candidato)).map((h) => [h.accion, h.por]), [
    ['verde', cuentas.ana.id], ['pedir_rojo', cuentas.ana.id], ['cancelar_rojo', cuentas.beto.id],
    ['pedir_rojo', cuentas.ana.id], ['rojo', cuentas.ana.id], ['confirmar_rojo', cuentas.beto.id],
  ]);

  // Ana retira un pedido mientras espera.
  const retirable = await rojo('ana', b.candidato, true);
  assert.deepEqual(await rpcDe('ana', 'retirar_pedido_rojo', { p_pedido: retirable.pedido }), { resultado: 'retirado' });
  assert.equal((await rpcDe('beto', 'estado_de_entrevista', { p_id: b.entrevista })).pedido, null);

  // Sin respuesta: se adelanta la hora del vencimiento y pasa sola, a nombre de Ana, con la hora del vencimiento.
  const vence = await rojo('ana', c.candidato, true);
  const pasado = new Date(Date.now() - 5000).toISOString();
  fila(await admin.from('pedidos_rojo').update({ vence_en: pasado }).eq('id', vence.pedido).select('id'));
  assert.ok(await rpcDe('beto', 'resolver_pedidos_vencidos', {}) >= 1);
  const vencido = await rpcDe('ana', 'pedido_rojo', { p_pedido: vence.pedido });
  assert.deepEqual([vencido.estado, vencido.respondido_por], ['vencido', null]);
  const decididoC = fila(await admin.from('candidatos').select('decidido_por, decidido_en').eq('id', c.candidato).single());
  assert.deepEqual([decididoC.decidido_por, Date.parse(decididoC.decidido_en)], [cuentas.ana.id, Date.parse(pasado)], 'database/12: con la hora del vencimiento');
  const historialC = await historialDe(c.candidato);
  const ultimo = historialC.at(-1);
  assert.deepEqual([ultimo.accion, ultimo.por, Date.parse(ultimo.en)], ['rojo_vencido', null, Date.parse(pasado)]);
  const suRojo = historialC.at(-2);
  assert.deepEqual([suRojo.accion, suRojo.por, Date.parse(suRojo.en)], ['rojo', cuentas.ana.id, Date.parse(pasado)], 'el rojo del historial, también');

  // Si Beto guarda antes de responder, el pedido no sigue.
  const tarde = await rojo('ana', d.candidato, true);
  assert.deepEqual(fila(await guardarComo('beto', d.entrevista)), { resultado: 'ok' });
  assert.equal((await rpcDe('ana', 'pedido_rojo', { p_pedido: tarde.pedido })).estado, 'sin_efecto');
  assert.equal(fila(await admin.from('candidatos').select('decision').eq('id', d.candidato).single()).decision, 'entrevistar');

  // CL-03 · Ni una cuenta desactivada ni un visitante usan las funciones nuevas.
  const visitante = createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR);
  for (const [funcion, argumentos] of [['marcar_salio', { p_id: b.entrevista }], ['deshacer_salio', { p_id: b.entrevista }],
    ['resolver_pedidos_vencidos', {}], ['responder_pedido_rojo', { p_pedido: tarde.pedido, p_confirmar: true }],
    ['retirar_pedido_rojo', { p_pedido: tarde.pedido }], ['pedido_rojo', { p_pedido: tarde.pedido }], ['estado_de_entrevista', { p_id: b.entrevista }]]) {
    const { error: desactivada } = await cuentas.ceci.cliente.rpc(funcion, argumentos);
    assert.equal(desactivada?.code, '42501', `${funcion}: cuenta desactivada`);
    const { error: sinSesion } = await visitante.rpc(funcion, argumentos);
    assert.ok(sinSesion, `${funcion}: un visitante no la puede usar`);
  }
  for (const interna of [['aplicar_pedido_rojo', { p_pedido: tarde.pedido, p_estado: 'confirmado', p_por: cuentas.ana.id }],
    ['anular_pedidos', { p_entrevista: b.entrevista, p_por: cuentas.ana.id, p_motivo: 'x' }],
    ['resolver_pedido_de', { p_entrevista: b.entrevista }]]) { // database/12
    const { error } = await cuentas.ana.cliente.rpc(...interna);
    assert.ok(error, `${interna[0]}: nadie la llama directo`);
    const { error: servidor } = await admin.rpc(...interna);
    assert.ok(servidor, `${interna[0]}: ni el servidor`);
  }
  const { data: historialCeci } = await cuentas.ceci.cliente.from('historial').select('id');
  assert.deepEqual(historialCeci, [], 'una cuenta desactivada no lee el historial');
});

test('PYA tanda 10 · en vivo · database/12: "Abrir igual", Salió de quien la hace, no insistir, 3 días, cuenta inactiva', { skip: saltar }, async () => {
  const { e, f, g, h, i } = await censoConVerdes(DIA_PROTEGER, ['e', 'f', 'g', 'h', 'i']);
  const horaDe = async (candidato) => fila(await admin.from('candidatos').select('decidido_en').eq('id', candidato).single()).decidido_en;
  const rojo = async (cuenta, candidato, pedir = false) => fila(await cuentas[cuenta].cliente.rpc('decidir_candidato', {
    p_candidato: candidato, p_decision: 'no_entrevistar', p_desde: 'entrevistar', p_desde_en: await horaDe(candidato), p_pedir: pedir,
  }));
  const abrir = async (cuenta, x, igual = false) => rpcDe(cuenta, 'abrir_entrevista', { p_id: x.entrevista, p_igual: igual });
  const desdeDeBeto = {};
  for (const [clave, x] of Object.entries({ e, f, g, i })) desdeDeBeto[clave] = (await abrir('beto', x)).desde;

  // e · Ana la abre con "Abrir igual": queda anotado a quién se le quitó.
  assert.equal((await abrir('ana', e, true)).resultado, 'ok');
  const abierta = fila(await admin.from('entrevistas').select('en_curso_por, en_curso_previo_por').eq('id', e.entrevista).single());
  assert.deepEqual([abierta.en_curso_por, abierta.en_curso_previo_por], [cuentas.ana.id, cuentas.beto.id]);
  // Ana no la pasa a rojo directo ni marca Salió: es de Beto.
  assert.deepEqual(await rojo('ana', e.candidato), { resultado: 'en_curso', por: 'TST BETO PRUEBA' });
  assert.deepEqual(await rpcDe('ana', 'marcar_salio', { p_id: e.entrevista }), { resultado: 'en_curso', por: 'TST BETO PRUEBA' });
  const enRevision = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: DIA_PROTEGER })).candidatos.find((x) => x.id === e.candidato);
  assert.equal(enRevision.en_curso, 'TST BETO PRUEBA');
  const pedido = await rojo('ana', e.candidato, true);
  assert.deepEqual([pedido.resultado, pedido.para], ['pedido', 'TST BETO PRUEBA']);
  assert.equal(fila(await admin.from('pedidos_rojo').select('para').eq('id', pedido.pedido).single()).para, cuentas.beto.id);
  assert.equal((await rojo('ana', e.candidato, true)).para, 'TST BETO PRUEBA', 'CB-24: el mismo pedido, para Beto');
  // Beto cancela: Ana no se lo vuelve a pedir enseguida.
  assert.deepEqual(await rpcDe('beto', 'responder_pedido_rojo', { p_pedido: pedido.pedido, p_confirmar: false }), { resultado: 'cancelado' });
  assert.deepEqual(await rojo('ana', e.candidato, true), { resultado: 'pedido_cancelado', por: 'TST BETO PRUEBA' });
  // Beto sale del formulario: ya nadie más la está haciendo, y Ana sí la pasa a rojo.
  fila(await cuentas.beto.cliente.rpc('soltar_entrevista', { p_id: e.entrevista, p_desde: desdeDeBeto.e }));
  assert.equal(fila(await admin.from('entrevistas').select('en_curso_previo_por').eq('id', e.entrevista).single()).en_curso_previo_por, null);
  assert.deepEqual(await rojo('ana', e.candidato), { resultado: 'ok' });

  // f · Ana lo pide y Beto, que la está haciendo, la pasa a rojo él mismo: el pedido no siguió por "rojo".
  const deF = await rojo('ana', f.candidato, true);
  assert.deepEqual(await rojo('beto', f.candidato), { resultado: 'ok' });
  assert.deepEqual(await rpcDe('ana', 'pedido_rojo', { p_pedido: deF.pedido }).then((p) => [p.estado, p.motivo]), ['sin_efecto', 'rojo']);
  assert.equal(fila(await admin.from('candidatos').select('decidido_por').eq('id', f.candidato).single()).decidido_por, cuentas.beto.id);

  // g · A quien pidió le desactivan la cuenta: su pedido no sigue aunque Beto confirme.
  await crearCuenta('eli');
  const deEli = await rojo('eli', g.candidato, true);
  fila(await admin.from('perfiles').update({ activo: false }).eq('id', cuentas.eli.id).select('id'));
  assert.deepEqual(await rpcDe('beto', 'responder_pedido_rojo', { p_pedido: deEli.pedido, p_confirmar: true }), { resultado: 'sin_efecto' });
  assert.deepEqual(await rpcDe('ana', 'pedido_rojo', { p_pedido: deEli.pedido }).then((p) => [p.estado, p.motivo]), ['sin_efecto', 'cuenta_inactiva']);
  assert.equal(fila(await admin.from('candidatos').select('decision').eq('id', g.candidato).single()).decision, 'entrevistar');

  // h · Un Salió de más de 3 días tampoco se cambia en Revisión (3 días y 2 minutos: el reloj de este PC
  // puede ir unos segundos distinto al de la base).
  assert.deepEqual(await rpcDe('beto', 'marcar_salio', { p_id: h.entrevista }), { resultado: 'ok' });
  fila(await admin.from('entrevistas').update({ salio_en: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 - 120 * 1000).toISOString() }).eq('id', h.entrevista).select('id'));
  assert.deepEqual(await rojo('ana', h.candidato), { resultado: 'salio_bloqueado' });
  const bloqueada = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: DIA_PROTEGER })).candidatos.find((x) => x.id === h.candidato);
  assert.equal(bloqueada.salio_bloqueado, true);
  assert.equal(fila(await admin.from('entrevistas').select('estado').eq('id', h.entrevista).single()).estado, 'salio');

  // i · Un pedido vencido pasa en cuanto Beto intenta guardar (sin esperar a que alguien mire), con su hora.
  const deI = await rojo('ana', i.candidato, true);
  const vencio = new Date(Date.now() - 5000).toISOString();
  fila(await admin.from('pedidos_rojo').update({ vence_en: vencio }).eq('id', deI.pedido).select('id'));
  assert.deepEqual(fila(await guardarComo('beto', i.entrevista)), { resultado: 'no_existe' });
  const decididoI = fila(await admin.from('candidatos').select('decidido_por, decidido_en').eq('id', i.candidato).single());
  assert.deepEqual([decididoI.decidido_por, Date.parse(decididoI.decidido_en)], [cuentas.ana.id, Date.parse(vencio)]);
});

test('HU-11 · RN-14 · en vivo · corregir: solo una hecha, "corregida por", historial con los campos, versión y 3 días', { skip: saltar }, async () => {
  const { uno, dos } = await censoConVerdes(DIA_CORREGIR, ['uno', 'dos']);
  const corregirComo = async (cuenta, x, datos, version) => cuentas[cuenta].cliente.rpc('corregir_entrevista', { p_id: x.entrevista, p_datos: datos, p_version: version });
  const enLaBase = async (x) => fila(await admin.from('entrevistas')
    .select('estado, telefono, placa, version, entrevistado_por, entrevistado_en, corregido_por, corregido_en').eq('id', x.entrevista).single());

  // Una pendiente no se corrige: se llena.
  assert.deepEqual(fila(await corregirComo('ana', uno, DATOS_TST, 1)), { resultado: 'no_entrevistado' });
  assert.deepEqual(fila(await guardarComo('ana', uno.entrevista)), { resultado: 'ok' });
  const hecha = await enLaBase(uno);
  const vista = await rpcDe('beto', 'ver_entrevista', { p_id: uno.entrevista });
  assert.deepEqual([vista.version, vista.entrevistado_por, vista.puede_corregir, vista.corregido_por], [hecha.version, 'TST ANA PRUEBA', true, null]);

  // HU-11.1 · Beto la corrige: queda "corregida por" Beto, y no cambia quién la hizo ni cuándo (ni su día).
  const corregidos = { ...DATOS_TST, telefono: '3109998877', placa: 'XYZ987' };
  assert.deepEqual(fila(await corregirComo('beto', uno, corregidos, hecha.version)), { resultado: 'ok', dia: hoyBogota(new Date(hecha.entrevistado_en)) });
  const corregida = await enLaBase(uno);
  assert.deepEqual([corregida.estado, corregida.telefono, corregida.placa, corregida.corregido_por, corregida.version],
    ['entrevistado', '3109998877', 'XYZ987', cuentas.beto.id, hecha.version + 1]);
  assert.deepEqual([corregida.entrevistado_por, corregida.entrevistado_en], [hecha.entrevistado_por, hecha.entrevistado_en]);
  const leida = await rpcDe('ana', 'ver_entrevista', { p_id: uno.entrevista });
  assert.deepEqual([leida.corregido_por, Date.parse(leida.corregido_en)], ['TST BETO PRUEBA', Date.parse(corregida.corregido_en)]);

  // RN-14 · CL-02 · El historial anota la corrección con los NOMBRES de los campos, no sus datos.
  const ultimo = (await historialDe(uno.candidato)).at(-1);
  assert.deepEqual([ultimo.accion, ultimo.por, ultimo.detalle], ['corregir', cuentas.beto.id, { campos: ['telefono', 'placa'] }]);
  assert.equal(Date.parse(ultimo.en), Date.parse(corregida.corregido_en));
  assert.ok(!JSON.stringify(ultimo).includes('3109998877'), 'sin el teléfono');

  // CB-24 · El mismo guardado otra vez: ok, y no se anota de nuevo.
  const antes = (await historialDe(uno.candidato)).length;
  assert.equal(fila(await corregirComo('beto', uno, corregidos, hecha.version)).resultado, 'ok');
  assert.equal((await historialDe(uno.candidato)).length, antes);
  // CB-17 · Ana con la versión vieja y otros datos: gana Beto y no se pisa nada.
  assert.deepEqual(fila(await corregirComo('ana', uno, { ...DATOS_TST, telefono: '3000000000' }, hecha.version)), { resultado: 'ya_corregida', por: 'TST BETO PRUEBA' });
  assert.equal((await enLaBase(uno)).telefono, '3109998877');
  // HU-09.6 · Las mismas reglas: la fecha del accidente no puede ser posterior a hoy.
  const { error: futura } = await corregirComo('beto', uno, { ...corregidos, fecha_accidente: '2099-01-01' }, corregida.version);
  assert.equal(futura?.code, '22023');

  // CB-17 · Dos correcciones a la vez con la misma versión: exactamente una gana (la base las pone en fila).
  const aLaVez = await Promise.all([
    corregirComo('ana', uno, { ...corregidos, lugar: 'TST lugar de Ana' }, corregida.version),
    corregirComo('beto', uno, { ...corregidos, lugar: 'TST lugar de Beto' }, corregida.version),
  ]);
  assert.deepEqual(aLaVez.map((r) => fila(r).resultado).sort(), ['ok', 'ya_corregida']);

  // PYA tanda 11 · La llave del servidor (sin sesión) no anota a nombre de otra persona ni con otra hora:
  // si cambia los datos de una hecha, la fila del historial queda sin persona y con la hora de la base.
  const antesDeLaLlave = Date.now();
  fila(await admin.from('entrevistas').update({ telefono: '3001112233', corregido_por: cuentas.ana.id, corregido_en: '2001-01-01T00:00:00Z' })
    .eq('id', uno.entrevista).select('id'));
  const deLaLlave = (await historialDe(uno.candidato)).at(-1);
  assert.deepEqual([deLaLlave.accion, deLaLlave.por, deLaLlave.detalle], ['corregir', null, { campos: ['telefono'] }]);
  assert.ok(Date.parse(deLaLlave.en) > antesDeLaLlave - 60 * 1000, 'la hora de la base, no la de la fila');

  // Enmienda 9 · A las 71:58 todavía se puede; a las 72:02, ya no (la hora se pone con la llave del servidor,
  // con 2 minutos de margen porque el reloj de este PC puede ir distinto al de la base).
  // Y corregirla no reinicia el plazo: "dos" se corrige ahora y el plazo sigue contando desde que se hizo.
  fila(await guardarComo('ana', dos.entrevista));
  const recienHecha = await enLaBase(dos);
  assert.equal(fila(await corregirComo('beto', dos, { ...DATOS_TST, telefono: '3004445566' }, recienHecha.version)).resultado, 'ok');
  const haceDias = (segundos = 0) => new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 + segundos * 1000).toISOString();
  fila(await admin.from('entrevistas').update({ entrevistado_en: haceDias(120) }).eq('id', dos.entrevista).select('id'));
  const delDia = (await rpcDe('ana', 'entrevistas_del_dia', { p_fecha: hoyBogota(new Date(haceDias(120))) })).entrevistados;
  assert.equal(delDia.find((x) => x.id === dos.entrevista)?.puede_corregir, true, 'a las 71:58, todavía');
  fila(await admin.from('entrevistas').update({ entrevistado_en: haceDias(-120) }).eq('id', dos.entrevista).select('id'));
  const vencida = await enLaBase(dos);
  assert.ok(Date.now() - Date.parse(vencida.corregido_en) < 10 * 60 * 1000, 'se corrigió hace un momento…');
  assert.deepEqual(fila(await corregirComo('ana', dos, { ...DATOS_TST, telefono: '3000000000' }, vencida.version)), { resultado: 'vencido' }, '…y aun así venció');
  assert.equal((await rpcDe('ana', 'ver_entrevista', { p_id: dos.entrevista })).puede_corregir, false);
  assert.equal((await enLaBase(dos)).telefono, '3004445566');

  // CL-03 · Nadie corrige escribiendo directo, ni una cuenta desactivada ni un visitante usan la función.
  const { error: directo } = await cuentas.ana.cliente.from('entrevistas').update({ telefono: '3000000000' }).eq('id', uno.entrevista);
  assert.equal(directo?.code, '42501');
  const { error: desactivada } = await corregirComo('ceci', uno, corregidos, corregida.version);
  assert.equal(desactivada?.code, '42501');
  const { error: sinSesion } = await createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR)
    .rpc('corregir_entrevista', { p_id: uno.entrevista, p_datos: corregidos, p_version: corregida.version });
  assert.ok(sinSesion, 'un visitante no la puede usar');
});

// --- HU-13 · Buscar (database/15, tanda 13, enmienda 10) ---

const DIA_BUSCAR_VIEJO = '1999-09-05';
const DIA_BUSCAR_NUEVO = '1999-09-06';
const DIA_DOS_MIL = '1999-09-07'; // RNF-02

/**
 * Un censo inventado con pacientes de esos nombres (el nombre_busqueda con el MISMO normalizar que usa
 * la app al subir el censo), todos en verde por Ana. Devuelve { nombre → { entrevista, cedula } }.
 */
async function censoConNombres(fecha, nombres) {
  const filas = nombres.map((nombre, i) => ({
    cedula: cedulaInventada(), fecha_ingreso: fecha, nombre, nombre_busqueda: normalizar(nombre),
    piso: 'UCI', cama: `${i + 2} (Hombre)`, dias: 0, orden: i + 2,
  }));
  fila(await cuentas.ana.cliente.rpc('guardar_censo', { p_fecha: fecha, p_filas: filas }));
  const candidatos = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: fecha })).candidatos;
  const ids = {};
  for (const f of filas) {
    const c = candidatos.find((x) => x.cedula === f.cedula);
    assert.deepEqual(await decidirComo('ana', c.id, 'entrevistar'), { resultado: 'ok' });
    ids[f.nombre] = { entrevista: fila(await admin.from('entrevistas').select('id').eq('candidato_id', c.id).single()).id, cedula: f.cedula };
  }
  return ids;
}

/** Busca como la pantalla (lib/buscar.js prepara lo escrito) y devuelve solo los ids, en su orden. */
async function buscarComo(cuenta, escrito) {
  const b = leerBusqueda(escrito);
  return fila(await cuentas[cuenta].cliente.rpc('buscar_entrevistas', { p_texto: b.nombre, p_cedula: b.cedula }));
}

test('HU-13.1 · HU-13.2 · CB-15 · en vivo · buscar_entrevistas: cédula por inicio, nombre sin tildes ni ñ, comodines como texto', { skip: saltar }, async () => {
  // El código de esta corrida va pegado a "TST": así cada búsqueda encuentra solo a estos pacientes.
  const s = sufijo.toUpperCase();
  const viejo = await censoConNombres(DIA_BUSCAR_VIEJO, [`TST ${s} PEÑA ÁLVAREZ`, `TST ${s} CIEN 100%_X`, `TST ${s} O'NEIL`]);
  const nuevo = await censoConNombres(DIA_BUSCAR_NUEVO, [`TST ${s} PEÑA BRAVO`]);
  const alvarez = viejo[`TST ${s} PEÑA ÁLVAREZ`];
  const cien = viejo[`TST ${s} CIEN 100%_X`];
  const oneil = viejo[`TST ${s} O'NEIL`];
  const bravo = nuevo[`TST ${s} PEÑA BRAVO`];
  const mios = new Set([alvarez, cien, oneil, bravo].map((x) => x.entrevista));
  const ids = (r) => r.filas.map((f) => f.id).filter((id) => mios.has(id));

  // HU-13.1 · El nombre, sin importar mayúsculas, tildes ni la ñ; HU-13.2 · del censo más reciente al más antiguo.
  for (const escrito of [`${s} peña`, `${s} PENA`, `${s.toLowerCase()} Peña`]) {
    assert.deepEqual(ids(await buscarComo('beto', escrito)), [bravo.entrevista, alvarez.entrevista], escrito);
  }
  assert.deepEqual(ids(await buscarComo('beto', `${s} pena alvarez`)), [alvarez.entrevista], 'ÁLVAREZ con "alvarez"');
  // Cada resultado trae justo lo que muestra la pantalla, nada más (CL-02).
  const unaFila = (await buscarComo('beto', `${s} peña bravo`)).filas.find((f) => f.id === bravo.entrevista);
  assert.deepEqual(unaFila, {
    id: bravo.entrevista, estado: 'pendiente', nombre: `TST ${s} PEÑA BRAVO`, cedula: bravo.cedula,
    piso: 'UCI', cama: '2 (Hombre)', censo_fecha: DIA_BUSCAR_NUEVO,
  });

  // HU-13.1 · La cédula por su inicio (también con puntos y espacios, que lib/buscar.js quita); por el medio, no.
  const conPuntos = `${alvarez.cedula.slice(0, 3)}.${alvarez.cedula.slice(3, 6)} ${alvarez.cedula.slice(6)}`;
  assert.ok(ids(await buscarComo('beto', conPuntos)).includes(alvarez.entrevista), 'la cédula entera, con puntos y espacios');
  assert.ok(ids(await buscarComo('beto', alvarez.cedula.slice(0, 8))).includes(alvarez.entrevista), 'el inicio de la cédula');
  assert.ok(!ids(await buscarComo('beto', alvarez.cedula.slice(3))).includes(alvarez.entrevista), 'el medio de la cédula no');

  // CB-15 · "%", "_" y las comillas son texto normal: no comodines ni errores.
  // Con LIKE, "%%%" y "___" encontrarían a todos: aquí no encuentran a ninguno.
  assert.deepEqual(ids(await buscarComo('beto', `${s} cien 100%_x`)), [cien.entrevista], '"%" y "_" tal cual');
  assert.deepEqual(ids(await buscarComo('beto', '%%%')), [], '"%%%" no es "cualquier cosa"');
  assert.deepEqual(ids(await buscarComo('beto', '___')), [], '"___" tampoco');
  assert.deepEqual(ids(await buscarComo('beto', `${s} o'neil`)), [oneil.entrevista], 'la comilla');
  assert.deepEqual(ids(await buscarComo('beto', `'; select ${s} --`)), [], 'lo raro se busca como texto, sin errores');

  // HU-13.1 · En cualquier estado.
  assert.deepEqual(await rpcDe('ana', 'marcar_salio', { p_id: alvarez.entrevista }), { resultado: 'ok' });
  assert.equal((await buscarComo('beto', `${s} pena alvarez`)).filas.find((f) => f.id === alvarez.entrevista)?.estado, 'salio');

  // HU-13.4 en la base: al menos 3 (N-1 = 2 se rechaza, N = 3 se acepta) y hasta 100.
  const { error: corto } = await cuentas.beto.cliente.rpc('buscar_entrevistas', { p_texto: 'ab', p_cedula: 'AB' });
  assert.equal(corto?.code, '22023');
  fila(await cuentas.beto.cliente.rpc('buscar_entrevistas', { p_texto: 'abc', p_cedula: 'ABC' }));
  const { error: largo } = await cuentas.beto.cliente.rpc('buscar_entrevistas', { p_texto: 'a'.repeat(101), p_cedula: '' });
  assert.equal(largo?.code, '22023');
  // CL-03 · Ni una cuenta desactivada ni un visitante.
  const { error: desactivada } = await cuentas.ceci.cliente.rpc('buscar_entrevistas', { p_texto: 'pena', p_cedula: '' });
  assert.equal(desactivada?.code, '42501');
  const { error: sinSesion } = await createClient(URL_SUPABASE, PUBLICABLE, SIN_GUARDAR).rpc('buscar_entrevistas', { p_texto: 'pena', p_cedula: '' });
  assert.ok(sinSesion, 'un visitante no la puede usar');
});

test('RNF-02 · enmienda 10 · en vivo · con 2.000 entrevistas inventadas, buscar responde en menos de 2 segundos (y el tope de 50)', { skip: saltar }, async () => {
  const s = sufijo.toUpperCase();
  const base = crypto.randomInt(10_000_000, 89_000_000); // 2.000 cédulas seguidas: ninguna se repite
  // Para el tope justo en el límite (PYA tanda 13): 51 se llaman "UNO n" y 50 "DOS n"; las demás, solo "n".
  const nombreDe = (i) => `TST MIL ${s} ${i < 51 ? 'UNO ' : i < 101 ? 'DOS ' : ''}${i + 1}`;
  const filas = Array.from({ length: 2000 }, (_, i) => ({
    cedula: `99${base + i}`, fecha_ingreso: DIA_DOS_MIL, nombre: nombreDe(i),
    nombre_busqueda: normalizar(nombreDe(i)), piso: 'UCI', cama: `${i + 1}`, dias: 0, orden: i + 1,
  }));
  fila(await cuentas.ana.cliente.rpc('guardar_censo', { p_fecha: DIA_DOS_MIL, p_filas: filas }));
  const candidatos = fila(await cuentas.ana.cliente.rpc('revision_del_censo', { p_fecha: DIA_DOS_MIL })).candidatos;
  assert.equal(candidatos.length, 2000);
  for (let i = 0; i < candidatos.length; i += 25) { // de a 25 a la vez, para no tardar minutos
    await Promise.all(candidatos.slice(i, i + 25).map((c) => decidirComo('ana', c.id, 'entrevistar')));
  }
  const censo = fila(await admin.from('censos').select('id').eq('fecha', DIA_DOS_MIL).single());
  const { count } = await admin.from('candidatos').select('id', { count: 'exact', head: true })
    .eq('censo_id', censo.id).eq('decision', 'entrevistar');
  assert.equal(count, 2000, 'las 2.000 en verde (cada verde crea su entrevista)');

  // Como la pantalla: lib/datos.js (aplica los pedidos vencidos y busca) con lo que prepara lib/buscar.js.
  const datos = crearDatos(cuentas.beto.cliente);
  const medir = async (escrito) => {
    const b = leerBusqueda(escrito);
    const inicio = performance.now();
    const resultado = await datos.buscarEntrevistas(b.nombre, b.cedula);
    return { resultado, ms: performance.now() - inicio };
  };
  // Enmienda 10 · Las 2.000 coinciden: llegan 50 y "hay más".
  const todas = await medir(`tst mil ${s}`);
  assert.equal(todas.resultado.filas.length, 50);
  assert.equal(todas.resultado.hay_mas, true);
  // El límite exacto en la base: 51 → 50 y "hay más"; 50 → 50 sin "hay más" (N+1 y N).
  const cincuentaYUna = await medir(`${s} uno`);
  assert.deepEqual([cincuentaYUna.resultado.filas.length, cincuentaYUna.resultado.hay_mas], [50, true], '51 coincidencias');
  const cincuenta = await medir(`${s} dos`);
  assert.deepEqual([cincuenta.resultado.filas.length, cincuenta.resultado.hay_mas], [50, false], '50 coincidencias');
  // Con exactamente 1 coincidencia (el nombre entero), "hay más" es false.
  const una = await medir(`tst mil ${s} 1234`);
  assert.deepEqual([una.resultado.filas.length, una.resultado.hay_mas], [1, false]);
  const cedula = await medir(`99${base + 1999}`);
  assert.equal(cedula.resultado.filas.length, 1);
  // HU-13.1 · "9 9" son 3 caracteres: busca las cédulas que empiezan por 99 (PYA tanda 13: antes no).
  const nueveNueve = await medir('9 9');
  assert.deepEqual([nueveNueve.resultado.filas.length, nueveNueve.resultado.hay_mas], [50, true], 'las 2.000 empiezan por 99');
  const ninguna = await medir(`no existe ${s}`); // recorre todo sin encontrar nada
  assert.deepEqual(ninguna.resultado.filas, []);
  // RNF-02 dice también "las listas": Pendientes con las 2.000 a la vez (el peor caso de HU-08).
  const inicioLista = performance.now();
  const lista = await datos.entrevistasDelDia(null);
  const pendientes = { ms: performance.now() - inicioLista };
  assert.ok(lista.pendientes.length >= 2000, 'las 2.000 están en Pendientes');
  const tiempos = { todas, cincuentaYUna, cincuenta, una, cedula, nueveNueve, ninguna, pendientes };
  for (const [nombre, { ms }] of Object.entries(tiempos)) {
    assert.ok(ms < 2000, `RNF-02 · "${nombre}" tardó ${Math.round(ms)} ms (máximo 2.000)`);
  }
  // Para el diario: cuánto tarda de verdad (no se muestran datos, solo tiempos).
  console.log(`RNF-02 · buscar con 2.000 entrevistas: ${Object.entries(tiempos).map(([n, { ms }]) => `${n} ${Math.round(ms)} ms`).join(' · ')}`);
});

test('CL-03 · en vivo · al cerrar las sesiones de alguien, sale al instante (no una hora después)', { skip: saltar }, async () => {
  fila(await admin.rpc('cerrar_sesiones', { p_usuario: cuentas.ana.id }));
  // Su token todavía no ha vencido, pero la base ya no la reconoce como cuenta activa.
  const { data, error } = await cuentas.ana.cliente.from('censos').select('id');
  assert.equal(error, null);
  assert.deepEqual(data, []);
});

test('HU-01 · en vivo · el login completo funciona con el servidor y el Supabase de verdad', { skip: saltar }, async () => {
  const { crearApp } = require('../app');
  const { leerConfiguracion } = require('../lib/configuracion');
  const { conServidor } = require('../test/ayudantes/servidor');
  const { crearNavegador } = require('../test/ayudantes/supabase-falso');
  await crearCuenta('dana');
  const app = crearApp(leerConfiguracion()); // la app real, con los clientes reales de Supabase

  await conServidor(app, async (base) => {
    // HU-01.2: entra y llega a Entrevistas, con su nombre y sin el menú de administrador.
    const nav = crearNavegador(base);
    await nav.get('/login');
    const entrar = await nav.post('/login', { correo: cuentas.dana.correo, contrasena: cuentas.dana.contrasena });
    assert.equal(entrar.ubicacion, '/entrevistas');
    const cookiesDeSupabase = entrar.cabeceras.getSetCookie().filter((c) => c.startsWith('sb-'));
    assert.ok(cookiesDeSupabase.length > 0, 'Supabase guardó la sesión en cookies');
    for (const cookie of cookiesDeSupabase) {
      assert.match(cookie, /HttpOnly/i, 'RNF-06: el JavaScript de la página no la puede leer');
      assert.match(cookie, /Max-Age=28800/i, 'RNF-07: dura como máximo 8 horas');
    }
    const pagina = await nav.get('/entrevistas');
    assert.equal(pagina.estado, 200);
    assert.ok(pagina.texto.includes('Hola, TST DANA PRUEBA.'));
    assert.ok(!pagina.texto.includes('href="/usuarios"'), 'HU-02.11: el usuario normal no ve Usuarios');

    // HU-01.5: sale y ya no puede volver a entrar sin iniciar sesión.
    assert.equal((await nav.post('/salir')).ubicacion, '/login');
    assert.equal((await nav.get('/entrevistas')).ubicacion, '/login');

    // HU-01.3 y HU-01.4 con el Supabase de verdad.
    const otro = crearNavegador(base);
    await otro.get('/login');
    const mala = await otro.post('/login', { correo: cuentas.dana.correo, contrasena: 'no-es-la-clave' });
    assert.equal(mala.estado, 401);
    assert.ok(mala.texto.includes('Correo o contraseña incorrectos.'));
    const desactivada = await otro.post('/login', { correo: cuentas.ceci.correo, contrasena: cuentas.ceci.contrasena });
    assert.equal(desactivada.estado, 403);
    assert.ok(desactivada.texto.includes('Tu cuenta está desactivada. Habla con el administrador.'));
  });
});

test('HU-04 · en vivo · subir el censo como lo hace la pantalla: resumen, guardar, revisión y otra vez', { skip: saltar }, async () => {
  const { crearApp } = require('../app');
  const { leerConfiguracion } = require('../lib/configuracion');
  const { conServidor } = require('../test/ayudantes/servidor');
  const { crearNavegador } = require('../test/ayudantes/supabase-falso');
  const { inventarFilas, escribirCenso } = require('../scripts/censo-de-prueba');
  const { leerCenso } = require('../lib/censo');
  const { esCandidato } = require('../lib/reglas');
  if (!cuentas.dana) await crearCuenta('dana');

  const archivo = await escribirCenso(inventarFilas({ cantidad: 40, fecha: '2000-03-02', semilla: 9 }), { fecha: '2000-03-02' });
  const candidatos = (await leerCenso(archivo)).filas.filter(esCandidato);
  assert.ok(candidatos.length > 0);

  await conServidor(crearApp(leerConfiguracion()), async (base) => {
    const nav = crearNavegador(base);
    await nav.get('/login');
    await nav.post('/login', { correo: cuentas.dana.correo, contrasena: cuentas.dana.contrasena });
    assert.equal((await nav.get('/censo')).estado, 200);

    // HU-04.1: el resumen, sin guardar nada.
    const resumen = JSON.parse((await nav.subir('/censo/leer', archivo)).texto);
    assert.equal(resumen.linea, `Censo del 02/03/2000 · 40 pacientes · ${candidatos.length} para revisar`);
    assert.deepEqual(resumen.avisos, []);
    const { count: antes } = await admin.from('censos').select('*', { count: 'exact', head: true }).eq('fecha', '2000-03-02');
    assert.equal(antes, 0, 'leer no guarda nada');

    // HU-04.2: confirmar guarda y lleva a la revisión de ese día.
    const guardado = JSON.parse((await nav.subir('/censo/guardar', archivo)).texto);
    assert.equal(guardado.redirigir, '/revision?dia=2000-03-02');
    assert.equal(guardado.agregados, candidatos.length);
    const censo = fila(await admin.from('censos').select('id, subido_por').eq('fecha', '2000-03-02').single());
    assert.equal(censo.subido_por, cuentas.dana.id);
    const { count: guardados } = await admin.from('candidatos').select('*', { count: 'exact', head: true }).eq('censo_id', censo.id);
    assert.equal(guardados, candidatos.length, 'RN-01: solo los de día 0 o 1, sin Quirófano');
    const revision = await nav.get(guardado.redirigir);
    assert.ok(revision.texto.includes('Revisión del censo del 02/03/2000'));

    // HU-04.7 · CB-03: otra vez el mismo censo → aviso, y no se duplica nada.
    const otraVez = JSON.parse((await nav.subir('/censo/leer', archivo)).texto);
    assert.deepEqual(otraVez.avisos, ['Ya hay un censo del 02/03/2000. Se agregarán solo los pacientes nuevos; lo que ya se revisó se conserva.']);
    assert.equal(JSON.parse((await nav.subir('/censo/guardar', archivo)).texto).agregados, 0);
    const { count: igual } = await admin.from('candidatos').select('*', { count: 'exact', head: true }).eq('censo_id', censo.id);
    assert.equal(igual, candidatos.length);
  });
});

test('base · en vivo · la limpieza borra lo de las pruebas automáticas y NO toca las cuentas de desarrollo', { skip: saltar }, async () => {
  // Una cuenta "de desarrollo" (como martin@prueba.test, sin "tst-") con un censo suyo.
  await crearCuenta('dev', { prefijo: 'dev', guardarEn: cuentasDeDesarrollo });
  const censoDev = fila(await cuentasDeDesarrollo.dev.cliente.from('censos').insert({ fecha: '1999-02-01' }).select('id').single());
  cuentasDeDesarrollo.dev.censo = censoDev.id;

  await limpiar();

  // RN-14 · También su historial y sus pedidos de rojo (si no, no se podrían borrar sus cuentas).
  for (const tabla of ['historial', 'pedidos_rojo']) {
    const columna = tabla === 'historial' ? 'por' : 'pedido_por';
    const { count } = await admin.from(tabla).select('*', { count: 'exact', head: true }).in(columna, [cuentas.ana.id, cuentas.beto.id]);
    assert.equal(count, 0, `${tabla}: lo de las pruebas se borró`);
  }

  // Exactamente lo que crearon las pruebas automáticas ya no existe…
  for (const [tabla, registro] of [['entrevistas', creado.entrevista], ['candidatos', creado.candidato],
    ['censos', creado.censo], ['estancias', creado.estancia]]) {
    const { count } = await admin.from(tabla).select('*', { count: 'exact', head: true }).eq('id', registro.id);
    assert.equal(count, 0, `${tabla}: lo de la prueba debe haberse borrado`);
  }
  const { count: cuentasTst } = await admin.from('perfiles').select('*', { count: 'exact', head: true }).like('correo', 'tst-%@prueba.test');
  assert.equal(cuentasTst, 0, 'no quedan cuentas tst-');
  for (const fecha of ['1999-03-01', '2000-03-02', PRIMER_DIA, SEGUNDO_DIA, DIA_DEL_ROJO, DIA_SIGUIENTE, DIA_UNO, DIA_DOS, DIA_FORMULARIO, DIA_SALIO, DIA_PEDIDO, DIA_PROTEGER, DIA_CORREGIR, DIA_BUSCAR_VIEJO, DIA_BUSCAR_NUEVO, DIA_DOS_MIL]) { // los censos de las pruebas de HU-04 a HU-13
    const { count } = await admin.from('censos').select('*', { count: 'exact', head: true }).eq('fecha', fecha);
    assert.equal(count, 0, `el censo de prueba del ${fecha} se borró`);
  }
  for (const clave of Object.keys(cuentas)) delete cuentas[clave]; // ya no hay nada que limpiar en after()

  // …pero la cuenta de desarrollo y su censo siguen ahí.
  const { count: censoQueda } = await admin.from('censos').select('*', { count: 'exact', head: true }).eq('id', censoDev.id);
  assert.equal(censoQueda, 1, 'el censo de la cuenta de desarrollo no se toca');
  const { count: perfilQueda } = await admin.from('perfiles').select('*', { count: 'exact', head: true }).eq('id', cuentasDeDesarrollo.dev.id);
  assert.equal(perfilQueda, 1, 'la cuenta de desarrollo no se toca');
  await borrarCuentasDeDesarrollo();
});
