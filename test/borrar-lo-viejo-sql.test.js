'use strict';

// Enmienda 33 (RN-17, HU-18) en la base: el SQL 24 y global.sql. El examen de la parte de la base.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { estadoDeLaBase } = require('./ayudantes/sql');

const CARPETA = path.join(__dirname, '..', 'database');
const base = estadoDeLaBase([fs.readFileSync(path.join(CARPETA, 'global.sql'), 'utf8')]);
const funcion = () => {
  assert.ok(base.funciones.borrar_lo_viejo, 'falta la función borrar_lo_viejo (database/24 y global.sql)');
  return base.funciones.borrar_lo_viejo;
};
const regla = () => base.tablas.movimientos.reglas.find((r) => r.startsWith('constraint movimientos_accion_check')) ?? '';

test('HU-18.6 · borrar_lo_viejo() no recibe ningún número, es de la base y solo la llama el servidor', () => {
  assert.match(funcion(), /^create or replace function public\.borrar_lo_viejo\(\) returns jsonb language plpgsql security definer set search_path = ''/);
  assert.ok(base.permisos.includes('revoke execute on function public.borrar_lo_viejo() from public, anon, authenticated'));
  assert.ok(base.permisos.includes('grant execute on function public.borrar_lo_viejo() to service_role'));
});

test('HU-18.2 · el corte son 365 días antes de hoy en Colombia: el censo de hace 365 días se queda y el de 366 se borra', () => {
  assert.match(funcion(), /v_corte date := public\.hoy_colombia\(\) - 365/);
  assert.match(funcion(), /where z\.fecha < v_corte/, 'un censo es viejo solo si su día es anterior al corte');
  assert.doesNotMatch(funcion(), /<= v_corte/);
});

test('HU-18.3 · una entrevista sin censo cuenta desde que se creó, y un movimiento desde que ocurrió (hora de Colombia)', () => {
  assert.match(funcion(), /c\.censo_id is null and i\.creado_en < v_corte::timestamp at time zone 'America\/Bogota'/);
  assert.match(funcion(), /delete from public\.movimientos where en < v_corte::timestamp at time zone 'America\/Bogota'/);
});

test('HU-18.1 · borra todo lo viejo, en el orden en que no choca con nadie, y deja los pacientes sin nada', () => {
  const sql = funcion();
  const orden = [
    'delete from public.historial', 'delete from public.pedidos_rojo', 'delete from public.entrevistas',
    'delete from public.candidatos', 'delete from public.censos', 'delete from public.estancias', 'delete from public.movimientos',
  ].map((texto) => ({ texto, en: sql.indexOf(texto) }));
  for (const { texto, en } of orden) assert.ok(en >= 0, `falta: ${texto}`);
  assert.deepEqual(orden.map((o) => o.en), [...orden.map((o) => o.en)].sort((a, b) => a - b), 'historial, pedidos, entrevistas, candidatos, censos, estancias y movimientos');
  assert.match(sql, /not exists \(select 1 from public\.candidatos c where c\.estancia_id = e\.id\)/);
  assert.match(sql, /not exists \(select 1 from public\.entrevistas i where i\.estancia_id = e\.id\)/);
});

test('HU-18.6 · las guardas se abren solo dentro de esta función y se cierran antes de salir; nada borra cuentas', () => {
  const sql = funcion();
  const abre = sql.indexOf("set_config('entrevistas.limpiando_pruebas', 'si', true)");
  const cierra = sql.lastIndexOf("set_config('entrevistas.limpiando_pruebas', '', true)");
  assert.ok(abre > 0 && abre < sql.indexOf('delete from public.historial'), 'se abre antes de borrar');
  assert.ok(cierra > sql.indexOf('delete from public.movimientos'), 'se cierra después de borrar');
  assert.doesNotMatch(sql, /perfiles/);
  assert.match(base.guardias['historial: proteger_historial'], /before update or delete on public\.historial/);
  assert.match(base.guardias['movimientos: proteger_movimientos'], /before update or delete on public\.movimientos/);
});

test('CB-34 · dos a la vez no se pisan: un candado de transacción hace esperar al segundo, que ya no encuentra nada', () => {
  assert.match(funcion(), /perform pg_advisory_xact_lock\(/);
});

test('HU-18.4 · CB-32 · queda anotado «borro_datos_viejos» con solo las cifras, y solo si se borró algo', () => {
  assert.match(regla(), /'borro_datos_viejos'/);
  for (const accion of ['entrar', 'descargar_excel', 'ver_entrevista', 'ver_frenado']) assert.match(regla(), new RegExp(`'${accion}'`), `sigue ${accion}`);
  const sql = funcion();
  assert.match(sql, /if v_censos \+ v_pacientes \+ v_entrevistas \+ v_movimientos > 0 then/);
  assert.match(sql, /insert into public\.movimientos \(accion, detalle\) values \('borro_datos_viejos', jsonb_build_object\('censos', v_censos, 'pacientes', v_pacientes, 'entrevistas', v_entrevistas, 'movimientos', v_movimientos\)\)/);
  assert.match(sql, /return jsonb_build_object\('censos', v_censos, 'pacientes', v_pacientes, 'entrevistas', v_entrevistas, 'movimientos', v_movimientos\)/);
});

test('CL-11 · el SQL 24 existe y trae la regla de las acciones y la función', () => {
  const sql = path.join(CARPETA, '24-borrar-lo-viejo.sql');
  assert.ok(fs.existsSync(sql), 'falta database/24-borrar-lo-viejo.sql');
  const texto = fs.readFileSync(sql, 'utf8');
  assert.ok(texto.includes('movimientos_accion_check'));
  assert.ok(texto.includes('create or replace function public.borrar_lo_viejo()'));
});
