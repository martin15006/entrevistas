'use strict';

// Revisa la base después de pegar los SQL: que las tablas existan, que sin sesión no se lea nada
// y que las funciones del servidor existan. No lee ni muestra ningún dato. se usa el npm run revisar-base

const { createClient } = require('@supabase/supabase-js');

const URL_SUPABASE = (process.env.SUPABASE_URL ?? '').trim();
const PUBLICABLE = (process.env.SUPABASE_PUBLISHABLE_KEY ?? '').trim();
const SECRETA = (process.env.SUPABASE_SECRET_KEY ?? '').trim();
const SIN_SESION = { auth: { autoRefreshToken: false, persistSession: false } };
const TABLAS = ['perfiles', 'censos', 'estancias', 'candidatos', 'entrevistas', 'historial', 'pedidos_rojo'];
const NADIE = '00000000-0000-0000-0000-000000000000';

let problemas = 0;
const bien = (texto) => console.log(`  ✅ ${texto}`);
const mal = (texto) => { problemas += 1; console.log(`  ❌ ${texto}`); };

async function principal() {
  if (!URL_SUPABASE || !PUBLICABLE || !SECRETA) {
    console.log('Falta algo en el .env: corre primero  npm run revisar-env');
    process.exitCode = 1;
    return;
  }
  const servidor = createClient(URL_SUPABASE, SECRETA, SIN_SESION);
  const visitante = createClient(URL_SUPABASE, PUBLICABLE, SIN_SESION);

  console.log('Revisión de la base de datos de Entrevistas (no se lee ningún dato)');

  console.log('\n1. Las tablas existen');
  for (const tabla of TABLAS) {
    const { error, count } = await servidor.from(tabla).select('*', { count: 'exact', head: true });
    if (error) mal(`${tabla}: no la encontré (${error.code ?? error.status ?? 'sin código'}). ¿Se pegó database/global.sql (base nueva) o los archivos numerados?`);
    else bien(`${tabla} (${count} filas)`);
  }

  console.log('\n2. Un visitante sin sesión no puede leer nada');
  for (const tabla of TABLAS) {
    const { data, error } = await visitante.from(tabla).select('*').limit(1);
    if (error) bien(`${tabla}: le niega el acceso (${error.code ?? error.status})`);
    else if (Array.isArray(data) && data.length === 0) bien(`${tabla}: no le devuelve nada`);
    else mal(`${tabla}: ¡un visitante sin sesión pudo leer datos! Revisa el RLS.`);
  }
  const { error: errorFuncion } = await visitante.rpc('es_cuenta_activa');
  if (errorFuncion) bien(`es_cuenta_activa: el visitante no la puede usar (${errorFuncion.code ?? errorFuncion.status})`);
  else mal('es_cuenta_activa: un visitante sin sesión la pudo usar.');

  console.log('\n3. Cerrar sesiones: solo el servidor');
  const { error: errorServidor } = await servidor.rpc('cerrar_sesiones', { p_usuario: NADIE });
  if (errorServidor) mal(`cerrar_sesiones: el servidor no la pudo usar (${errorServidor.code ?? errorServidor.status}).`);
  else bien('cerrar_sesiones: el servidor la puede usar');
  const { error: errorVisitante } = await visitante.rpc('cerrar_sesiones', { p_usuario: NADIE });
  if (errorVisitante) bien(`cerrar_sesiones: el visitante no la puede usar (${errorVisitante.code ?? errorVisitante.status})`);
  else mal('cerrar_sesiones: ¡un visitante sin sesión la pudo usar!');

  console.log('\n4. Guardar el censo: solo cuentas activas');
  // Una fecha lejana y ninguna fila: aunque algo fallara, no se guardaría nada de verdad.
  const vacio = { p_fecha: '2099-12-31', p_filas: [] };
  const { error: errorCensoServidor } = await servidor.rpc('guardar_censo', vacio);
  if (errorCensoServidor?.code === 'PGRST202') mal('guardar_censo: no existe. ¿Se pegó database/05-guardar-censo.sql?');
  else if (errorCensoServidor?.code === '42501') bien('guardar_censo existe y no deja guardar sin una cuenta activa');
  else mal(`guardar_censo: respondió algo inesperado (${errorCensoServidor?.code ?? 'sin error'}).`);
  const { error: errorCensoVisitante } = await visitante.rpc('guardar_censo', vacio);
  if (errorCensoVisitante) bien(`guardar_censo: el visitante no la puede usar (${errorCensoVisitante.code ?? errorCensoVisitante.status})`);
  else mal('guardar_censo: ¡un visitante sin sesión la pudo usar!');

  console.log('\n5. Revisión, verde o rojo, entrevistas, el formulario, Salió y el pedido de rojo: solo cuentas activas');
  // Un día lejano y un candidato, una entrevista o un pedido que no existen: aunque algo fallara,
  // no se decidiría ni se guardaría nada de verdad.
  const llamadas = [
    ['revision_del_censo', { p_fecha: '2099-12-31' }],
    ['decidir_candidato', { p_candidato: 0, p_decision: 'entrevistar', p_desde: null, p_pedir: false }],
    ['entrevistas_del_dia', { p_fecha: '2099-12-31' }],
    ['ver_entrevista', { p_id: 0 }],
    ['abrir_entrevista', { p_id: 0, p_igual: false }],
    ['soltar_entrevista', { p_id: 0, p_desde: '2000-01-01T00:00:00Z' }],
    ['soltar_mis_entrevistas', {}],
    ['guardar_entrevista', { p_id: 0, p_datos: {} }],
    ['corregir_entrevista', { p_id: 0, p_datos: {}, p_version: 0 }],
    ['marcar_salio', { p_id: 0 }],
    ['deshacer_salio', { p_id: 0 }],
    ['estado_de_entrevista', { p_id: 0 }],
    ['resolver_pedidos_vencidos', {}],
    ['responder_pedido_rojo', { p_pedido: 0, p_confirmar: false }],
    ['retirar_pedido_rojo', { p_pedido: 0 }],
    ['pedido_rojo', { p_pedido: 0 }],
  ];
  for (const [funcion, argumentos] of llamadas) {
    const { error: deServidor } = await servidor.rpc(funcion, argumentos);
    if (deServidor?.code === 'PGRST202') mal(`${funcion}: no existe. ¿Se pegaron todos los SQL de database/ (ver LEEME.md)?`);
    else if (deServidor?.code === '42501') bien(`${funcion} existe y no responde sin una cuenta activa`);
    else mal(`${funcion}: respondió algo inesperado (${deServidor?.code ?? 'sin error'}).`);
    const { error: deVisitante } = await visitante.rpc(funcion, argumentos);
    if (deVisitante) bien(`${funcion}: el visitante no la puede usar (${deVisitante.code ?? deVisitante.status})`);
    else mal(`${funcion}: ¡un visitante sin sesión la pudo usar!`);
  }

  console.log('\n6. Lo de database/12: las columnas nuevas, y el historial que ni la llave del servidor cambia');
  for (const [tabla, columna] of [['entrevistas', 'en_curso_previo_por'], ['entrevistas', 'en_curso_previo_desde'], ['pedidos_rojo', 'motivo']]) {
    const { error } = await servidor.from(tabla).select(columna, { head: true });
    if (error) mal(`${tabla}.${columna}: no la encontré (${error.code ?? error.status}). ¿Se pegó database/12-proteger-el-pedido-de-rojo.sql?`);
    else bien(`${tabla}.${columna} existe`);
  }
  // Ningún historial tiene el id -1: aunque algo fallara, no se cambiaría nada.
  const { error: cambiarHistorial } = await servidor.from('historial').update({ por: null }).eq('id', -1);
  if (cambiarHistorial?.code === '42501') bien('historial: la llave del servidor no lo puede cambiar');
  else mal(`historial: la llave del servidor lo pudo cambiar (${cambiarHistorial?.code ?? 'sin error'}). ¿Se pegó database/12?`);

  console.log('\n7. Cuentas (database/16): solo el servidor, y la base mira quién actúa');
  // NADIE no es una cuenta: no se lee, crea ni cambia nada.
  const pruebasDeCuentas = [
    ['lista_de_cuentas', { p_cuenta: NADIE }, (data) => Array.isArray(data) && data.length === 0],
    ['crear_perfil', { p_por: NADIE, p_cuenta: NADIE, p_nombre: 'x', p_correo: 'x@x.x', p_rol: 'usuario' }, (data) => data === 'sin_permiso'],
    ['cambiar_cuenta', { p_por: NADIE, p_cuenta: NADIE, p_nombre: null, p_rol: null, p_activo: null }, (data) => data === 'sin_permiso'],
    ['borrar_cuenta', { p_por: NADIE, p_cuenta: NADIE }, (data) => data === 'sin_permiso'],
    ['cerrar_otras_sesiones', { p_cuenta: NADIE, p_conservar: null }, () => true],
  ];
  for (const [funcion, argumentos, esperado] of pruebasDeCuentas) {
    const { data, error: deServidor } = await servidor.rpc(funcion, argumentos);
    if (deServidor?.code === 'PGRST202') mal(`${funcion}: no existe. ¿Se pegó database/16-cuentas.sql?`);
    else if (!deServidor && esperado(data)) bien(`${funcion} existe y responde como debe`);
    else mal(`${funcion}: respondió algo inesperado (${deServidor?.code ?? 'sin error'}).`);
    const { error: deVisitante } = await visitante.rpc(funcion, argumentos);
    if (deVisitante) bien(`${funcion}: el visitante no la puede usar (${deVisitante.code ?? deVisitante.status})`);
    else mal(`${funcion}: ¡un visitante sin sesión la pudo usar!`);
  }

  console.log('\n8. Contraseña temporal (database/17): la columna, y solo el servidor la marca');
  const { error: sinColumna } = await servidor.from('perfiles').select('contrasena_temporal', { head: true });
  if (sinColumna) mal(`perfiles.contrasena_temporal: no la encontré (${sinColumna.code ?? sinColumna.status}). ¿Se pegó database/17-contrasena-temporal.sql?`);
  else bien('perfiles.contrasena_temporal existe');
  // NADIE no es una cuenta: no se marca nada.
  const marcarNadie = { p_cuenta: NADIE, p_temporal: false };
  const { error: marcarServidor } = await servidor.rpc('marcar_contrasena_temporal', marcarNadie);
  if (marcarServidor?.code === 'PGRST202') mal('marcar_contrasena_temporal: no existe. ¿Se pegó database/17-contrasena-temporal.sql?');
  else if (marcarServidor) mal(`marcar_contrasena_temporal: respondió algo inesperado (${marcarServidor.code ?? marcarServidor.status}).`);
  else bien('marcar_contrasena_temporal existe y responde como debe');
  const { error: marcarVisitante } = await visitante.rpc('marcar_contrasena_temporal', marcarNadie);
  if (marcarVisitante) bien(`marcar_contrasena_temporal: el visitante no la puede usar (${marcarVisitante.code ?? marcarVisitante.status})`);
  else mal('marcar_contrasena_temporal: ¡un visitante sin sesión la pudo usar!');

  console.log('\n9. La entidad del censo (database/18): la columna de los candidatos');
  const { error: sinEntidad } = await servidor.from('candidatos').select('entidad', { head: true });
  if (sinEntidad) mal(`candidatos.entidad: no la encontré (${sinEntidad.code ?? sinEntidad.status}). ¿Se pegó database/18-entidad-y-placa.sql?`);
  else bien('candidatos.entidad existe');

  console.log('\n10. La entrevista sin censo (database/19): sus dos funciones');
  // Con la llave del servidor no hay cuenta activa: la función existe si responde algo distinto de "no existe", y no guarda nada.
  for (const [funcion, argumentos] of [
    ['guardar_entrevista_sin_censo', { p_paciente: {}, p_datos: {} }],
    ['corregir_entrevista_sin_censo', { p_id: 0, p_paciente: {}, p_datos: {}, p_version: 0 }],
  ]) {
    const { error: deServidor } = await servidor.rpc(funcion, argumentos);
    if (deServidor?.code === 'PGRST202') mal(`${funcion}: no existe. ¿Se pegó database/19-entrevista-sin-censo.sql?`);
    else bien(`${funcion} existe`);
    const { error: deVisitante } = await visitante.rpc(funcion, argumentos);
    if (deVisitante) bien(`${funcion}: el visitante no la puede usar (${deVisitante.code ?? deVisitante.status})`);
    else mal(`${funcion}: ¡un visitante sin sesión la pudo usar!`);
  }

  console.log('\n11. El Desarrollador y el registro de movimientos (database/20 y 21)');
  const { error: sinRegistro } = await servidor.from('movimientos').select('id', { head: true });
  if (sinRegistro) mal(`movimientos: no la encontré (${sinRegistro.code ?? sinRegistro.status}). ¿Se pegó database/20-desarrollador-y-registro.sql?`);
  else bien('movimientos existe');
  // Ningún movimiento tiene el id -1: aunque algo fallara, no se cambiaría nada.
  const { error: cambiarRegistro } = await servidor.from('movimientos').update({ ip: null }).eq('id', -1);
  if (cambiarRegistro?.code === '42501') bien('movimientos: la llave del servidor no lo puede cambiar');
  else mal(`movimientos: la llave del servidor lo pudo cambiar (${cambiarRegistro?.code ?? 'sin error'}). ¿Se pegó database/20?`);
  // Con la llave del servidor no hay ningún Desarrollador: el registro no se lee y la descarga no se anota.
  for (const [funcion, argumentos] of [['registro_entre', { p_desde: '2026-01-01', p_hasta: '2026-01-01' }], ['descargar_registro', { p_desde: '2026-01-01', p_hasta: '2026-01-01' }]]) {
    const { error: deServidor } = await servidor.rpc(funcion, argumentos);
    if (deServidor?.code === 'PGRST202') mal(`${funcion}: no existe. ¿Se pegó database/21-registro-por-periodo.sql?`);
    else if (deServidor?.code === '42501') bien(`${funcion} existe y solo responde a un Desarrollador`);
    else mal(`${funcion}: respondió algo inesperado (${deServidor?.code ?? 'sin error'}).`);
  }
  for (const funcion of ['registro_entre', 'descargar_registro', 'mi_perfil', 'anotar_movimiento']) {
    const { error: deVisitante } = await visitante.rpc(funcion, {});
    if (deVisitante) bien(`${funcion}: el visitante no la puede usar (${deVisitante.code ?? deVisitante.status})`);
    else mal(`${funcion}: ¡un visitante sin sesión la pudo usar!`);
  }

  console.log('\n12. El Excel de un día (database/22)');
  // En 1900 no hay entrevistas: la función responde una lista vacía sin leer ningún dato.
  const unDiaVacio = { p_fecha: '1900-01-01', p_hoja: 'entrevistados' };
  const { data: hojaVacia, error: hojaServidor } = await servidor.rpc('hoja_del_dia', unDiaVacio);
  if (hojaServidor?.code === 'PGRST202') mal('hoja_del_dia: no existe. ¿Se pegó database/22-excel-del-dia.sql?');
  else if (!hojaServidor && Array.isArray(hojaVacia) && hojaVacia.length === 0) bien('hoja_del_dia existe y un día sin entrevistas da la lista vacía');
  else mal(`hoja_del_dia: respondió algo inesperado (${hojaServidor?.code ?? 'sin error'}).`);
  const { error: hojaVisitante } = await visitante.rpc('hoja_del_dia', unDiaVacio);
  if (hojaVisitante) bien(`hoja_del_dia: el visitante no la puede usar (${hojaVisitante.code ?? hojaVisitante.status})`);
  else mal('hoja_del_dia: ¡un visitante sin sesión la pudo usar!');

  console.log('\n13. Abrir una entrevista queda anotado (database/23)');
  // Con una acción que no existe, la base la rechaza (23514) sin guardar nada; si falta el dato de la entrevista, ni la encuentra (PGRST202).
  const { error: deAnotar } = await servidor.rpc('anotar_movimiento', {
    p_accion: 'accion_que_no_existe', p_por: null, p_cuenta: null, p_cuenta_nombre: null, p_correo: null, p_ip: null, p_detalle: null, p_entrevista: -1,
  });
  if (deAnotar?.code === 'PGRST202') mal('anotar_movimiento: no recibe la entrevista. ¿Se pegó database/23-ver-entrevista.sql?');
  else if (deAnotar?.code === '23514') bien('anotar_movimiento recibe la entrevista y rechaza una acción que no existe');
  else mal(`anotar_movimiento: respondió algo inesperado (${deAnotar?.code ?? 'sin error'}).`);

  console.log('\n14. Lo que pasa de 365 días se borra solo (database/24)');
  // No se llama con la llave del servidor: borraría de verdad. Con la de un visitante, si existe, la base se la niega (42501).
  const { error: deBorrar } = await visitante.rpc('borrar_lo_viejo');
  if (deBorrar?.code === 'PGRST202') mal('borrar_lo_viejo: no existe. ¿Se pegó database/24-borrar-lo-viejo.sql?');
  else if (deBorrar) bien(`borrar_lo_viejo existe y un visitante no la puede usar (${deBorrar.code ?? deBorrar.status})`);
  else mal('borrar_lo_viejo: ¡un visitante sin sesión la pudo usar!');

  console.log(problemas === 0 ? '\nTodo bien ✅' : `\n${problemas} cosa(s) por arreglar ❌`);
  process.exitCode = problemas === 0 ? 0 : 1;
}

principal().catch(() => {
  console.log('\nNo pude conectarme a Supabase: revisa el .env y tu conexión a internet.');
  process.exitCode = 1;
});
