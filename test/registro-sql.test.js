'use strict';

// Enmienda 21 en la base (SQL 20): lo que se prueba leyendo el SQL. Lo que solo se ve corriendo va en vivo (OB-59).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { estadoDeLaBase } = require('./ayudantes/sql');
const { crearClientes } = require('../lib/supabase');
const { crearAnotador } = require('../lib/movimientos');

const base = estadoDeLaBase([fs.readFileSync(path.join(__dirname, '..', 'database', 'global.sql'), 'utf8')]);
const funcion = (nombre) => {
  assert.ok(base.funciones[nombre], `falta la función ${nombre}`);
  return base.funciones[nombre];
};
const permiso = (texto) => base.permisos.includes(texto);

test('RN-16 · el registro no se cambia ni se borra: ni las cuentas ni la llave del servidor', () => {
  assert.ok(base.rls.includes('movimientos'));
  assert.ok(permiso('revoke all on public.movimientos from anon, authenticated'));
  assert.ok(permiso('revoke insert, update, delete, truncate, references, trigger on public.movimientos from service_role'));
  assert.match(base.guardias['movimientos: proteger_movimientos'], /before update or delete on public\.movimientos for each row/);
  assert.match(base.guardias['movimientos: proteger_movimientos_vaciar'], /before truncate on public\.movimientos/);
  assert.match(funcion('proteger_movimientos'), /raise exception 'El registro no se cambia ni se borra'/);
  // Sin llaves foráneas: el registro queda aunque se borre la cuenta o el paciente.
  assert.doesNotMatch(Object.values(base.tablas.movimientos.columnas).join(' '), /references/);
});

test('RN-16 · solo el servidor anota, y lo de la base se anota solo', () => {
  assert.ok(permiso('grant execute on function public.anotar_movimiento(text, uuid, uuid, text, text, text, jsonb, bigint) to service_role'));
  assert.ok(permiso('revoke execute on function public.anotar_movimiento(text, uuid, uuid, text, text, text, jsonb, bigint) from public, anon, authenticated'));
  assert.match(base.guardias['entrevistas: anotar_entrevista_guardada'], /after insert or update of estado on public\.entrevistas/);
  assert.match(funcion('anotar_entrevista_guardada'), /'guardar_entrevista'/);
  assert.match(base.guardias['candidatos: anotar_censo_subido'], /referencing new table as nuevos for each statement/);
  assert.match(funcion('anotar_censo_subido'), /'subir_censo'/);
  // Lo hecho directo en Supabase (no por la app, que entra como authenticator) queda "desde la base de datos".
  assert.match(base.guardias['perfiles: anotar_cambio_en_base'], /after insert or delete or update of rol, activo on public\.perfiles/);
  assert.match(funcion('anotar_cambio_en_base'), /if session_user = 'authenticator' then return null; end if;/);
  // La IP la manda el servidor en su cabecera.
  assert.match(funcion('ip_de_la_peticion'), /'x-entrevistas-ip'/);
});

test('HU-17 · RN-16 · el registro solo lo lee un Desarrollador activo; descargar se anota solo, y solo 30 o 365 días', () => {
  assert.match(funcion('es_desarrollador'), /public\.es_cuenta_activa\(\).*p\.rol = 'desarrollador'/);
  // Enmienda 22: un día o un mes (registro_entre) y descargar cualquier periodo de hasta un año.
  for (const nombre of ['registro_entre', 'descargar_registro']) {
    assert.match(funcion(nombre), /\(p_desde date, p_hasta date\)/);
    assert.match(funcion(nombre), /security definer/);
    assert.match(funcion(nombre), /if not \(select public\.es_desarrollador\(\)\) then raise exception .* using errcode = '42501'/);
    assert.match(funcion(nombre), /p_hasta < p_desde or p_hasta - p_desde > 366 then raise exception 'Periodo no válido'/);
  }
  assert.equal(base.funciones.registro_del_dia, undefined, 'la de la enmienda 21 se borró');
  assert.ok(!base.permisos.some((p) => p.includes('descargar_registro(integer)')));
  assert.ok(permiso('revoke execute on function public.filas_del_registro(timestamptz, timestamptz) from public, anon, authenticated'));
  assert.match(funcion('descargar_registro'), /insert into public\.movimientos .* select 'descargar_registro'/);
  assert.match(funcion('registro_entre'), /to_char\(t\.en at time zone 'America\/Bogota', 'YYYY-MM'\)/, 'los meses con movimientos');
  // Junta el registro y el historial (RN-14), con la cédula y el nombre del paciente.
  assert.match(funcion('filas_del_registro'), /from public\.movimientos m/);
  assert.match(funcion('filas_del_registro'), /from public\.historial h/);
  assert.match(funcion('filas_del_registro'), /'cedula', e\.cedula, 'paciente', e\.nombre/);
});

test('HU-02.1 · enmienda 21 · nadie lee el rol de otra cuenta: cada quien lee el suyo con mi_perfil()', () => {
  assert.ok(permiso('revoke select (rol, contrasena_temporal) on public.perfiles from authenticated'));
  assert.match(funcion('mi_perfil'), /where p\.id = \(select auth\.uid\(\)\)/);
  assert.ok(base.tablas.perfiles.reglas.includes("constraint perfiles_rol_check check (rol in ('administrador', 'usuario', 'desarrollador'))"));
});

test('CB-31 · las funciones de cuentas: también actúa el Desarrollador, y nunca sobre uno ni para dar ese rol', () => {
  for (const nombre of ['crear_perfil', 'cambiar_cuenta', 'borrar_cuenta']) {
    assert.match(funcion(nombre), /rol in \('administrador', 'desarrollador'\) and activo\) then return 'sin_permiso'/, nombre);
  }
  assert.match(funcion('crear_perfil'), /if coalesce\(p_rol, ''\) not in \('administrador', 'usuario'\) then return 'sin_permiso'/);
  assert.match(funcion('cambiar_cuenta'), /if v_actual\.rol = 'desarrollador' or p_rol = 'desarrollador' then return 'sin_permiso'/);
  assert.match(funcion('borrar_cuenta'), /rol = 'desarrollador'\) then return 'sin_permiso'/);
  // CB-18 sigue contando solo administradores.
  assert.match(funcion('cambiar_cuenta'), /\(select count\(\*\) from public\.perfiles where rol = 'administrador' and activo\) <= 1/);
});

test('base · limpiar_pruebas borra también los movimientos de las cuentas de prueba', () => {
  assert.match(funcion('limpiar_pruebas'), /delete from public\.movimientos m where m\.por = any\(pruebas\) or m\.cuenta = any\(pruebas\)/);
});

test('RN-16 · el cliente de cada visita manda la IP a la base, y el servidor solo anota acciones conocidas', async () => {
  const clientes = crearClientes({ url: 'https://prueba.supabase.co', llavePublicable: 'x', llaveSecreta: 'y' });
  const cliente = clientes.porPeticion({ ip: '10.1.2.3', headers: {} }, { appendHeader() {}, setHeader() {} });
  assert.equal(new Headers(cliente.rest.headers).get('x-entrevistas-ip'), '10.1.2.3');
  const anotar = crearAnotador(clientes);
  await assert.rejects(() => anotar({ ip: '1.1.1.1' }, 'borrar_todo'), /Acción del registro desconocida/);
});
