'use strict';

// Enmienda 31 (RN-16) en la base: el SQL 23 y global.sql. El examen de la parte de la base.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { estadoDeLaBase } = require('./ayudantes/sql');

const CARPETA = path.join(__dirname, '..', 'database');
const base = estadoDeLaBase([fs.readFileSync(path.join(CARPETA, 'global.sql'), 'utf8')]);
const funcion = () => {
  assert.ok(base.funciones.anotar_movimiento, 'falta la función anotar_movimiento');
  return base.funciones.anotar_movimiento;
};
const regla = () => base.tablas.movimientos.reglas.find((r) => r.startsWith('constraint movimientos_accion_check')) ?? '';

const FIRMA_VIEJA = 'anotar_movimiento(text, uuid, uuid, text, text, text, jsonb)';
const FIRMA_NUEVA = 'anotar_movimiento(text, uuid, uuid, text, text, text, jsonb, bigint)';

test('RN-16 · el Registro acepta «ver_entrevista» y «ver_frenado» sin perder ninguna de las acciones de antes', () => {
  for (const accion of ['ver_entrevista', 'ver_frenado']) assert.match(regla(), new RegExp(`'${accion}'`), accion);
  for (const accion of ['entrar', 'contrasena_equivocada', 'bloqueo', 'salir', 'sesion_vencida', 'subir_censo', 'guardar_entrevista',
    'crear_cuenta', 'editar_cuenta', 'desactivar_cuenta', 'reactivar_cuenta', 'borrar_cuenta', 'restablecer_contrasena',
    'cambiar_mi_contrasena', 'sin_permiso', 'descargar_registro', 'cambio_en_base', 'descargar_excel']) {
    assert.match(regla(), new RegExp(`'${accion}'`), `sigue ${accion}`);
  }
});

test('RN-16 · anotar_movimiento recibe la entrevista (opcional) y guarda a cuál paciente corresponde', () => {
  assert.match(funcion(), /^create or replace function public\.anotar_movimiento\(p_accion text, p_por uuid, p_cuenta uuid, p_cuenta_nombre text, p_correo text, p_ip text, p_detalle jsonb, p_entrevista bigint default null\) returns void language sql security definer set search_path = ''/);
  assert.match(funcion(), /insert into public\.movimientos \(accion, por, por_nombre, por_rol, cuenta, cuenta_nombre, correo, ip, detalle, entrevista_id, candidato_id\)/);
  assert.match(funcion(), /left join public\.entrevistas i on i\.id = p_entrevista/);
  assert.match(funcion(), /left\(p_ip, 64\), p_detalle, i\.id, i\.candidato_id/);
});

test('RN-16 · solo el servidor anota, con la firma nueva; la de siete datos ya no existe', () => {
  assert.ok(base.permisos.includes(`grant execute on function public.${FIRMA_NUEVA} to service_role`));
  assert.ok(base.permisos.includes(`revoke execute on function public.${FIRMA_NUEVA} from public, anon, authenticated`));
  assert.ok(!base.permisos.some((p) => p.includes(`public.${FIRMA_VIEJA}`)), 'sin permisos de la firma vieja (dos funciones con el mismo nombre chocan)');
});

test('CL-11 · el SQL 23 quita la función de siete datos antes de crear la nueva y no toca otra cosa', () => {
  const sql = path.join(CARPETA, '23-ver-entrevista.sql');
  assert.ok(fs.existsSync(sql), 'falta database/23-ver-entrevista.sql');
  const texto = fs.readFileSync(sql, 'utf8');
  const quitar = texto.indexOf(`drop function public.${FIRMA_VIEJA}`);
  const crear = texto.indexOf('create or replace function public.anotar_movimiento');
  assert.ok(quitar >= 0 && crear > quitar, 'primero el drop de la firma vieja y después el create');
  assert.ok(texto.includes('movimientos_accion_check'));
});
