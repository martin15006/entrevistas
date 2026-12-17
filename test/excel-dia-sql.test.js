'use strict';

// Enmienda 23 (HU-15) en la base: el SQL 22 lo escribe Martín; esta prueba es su "examen".

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { estadoDeLaBase } = require('./ayudantes/sql');

const base = estadoDeLaBase([fs.readFileSync(path.join(__dirname, '..', 'database', 'global.sql'), 'utf8')]);
const hoja = () => {
  assert.ok(base.funciones.hoja_del_dia, 'falta la función hoja_del_dia (database/22 y global.sql)');
  return base.funciones.hoja_del_dia;
};

test('HU-15.2 · HU-15.4 · hoja_del_dia(fecha, hoja) solo lee, con los permisos de quien la llama, y solo para cuentas con sesión', () => {
  assert.match(hoja(), /^create or replace function public\.hoja_del_dia\(p_fecha date, p_hoja text\) returns jsonb language sql stable security invoker set search_path = ''/);
  assert.ok(base.permisos.includes('revoke execute on function public.hoja_del_dia(date, text) from public, anon'));
  assert.ok(base.permisos.includes('grant execute on function public.hoja_del_dia(date, text) to authenticated'));
});

test('HU-15.2 · Entrevistados: las hechas ESE día en hora de Colombia, con todos los datos de la entrevista', () => {
  assert.match(hoja(), /p_hoja = 'entrevistados' and i\.estado = 'entrevistado'/);
  assert.match(hoja(), /i\.entrevistado_en >= p_fecha::timestamp at time zone 'America\/Bogota'/);
  assert.match(hoja(), /i\.entrevistado_en < \(p_fecha \+ 1\)::timestamp at time zone 'America\/Bogota'/);
  for (const campo of ['cedula', 'nombre', 'edad', 'fecha_accidente', 'hora_accidente', 'lugar', 'direccion', 'telefono', 'tipo_declaracion', 'relato', 'placa', 'placa_no_sabe']) {
    assert.match(hoja(), new RegExp(`'${campo}', [ei]\\.${campo}`), `falta ${campo}`);
  }
});

test('HU-15.4 · Salieron: las que se marcaron como Salió ESE día, con la hora y quién lo marcó', () => {
  assert.match(hoja(), /p_hoja = 'salieron' and i\.estado = 'salio'/);
  assert.match(hoja(), /i\.salio_en >= p_fecha::timestamp at time zone 'America\/Bogota'/);
  assert.match(hoja(), /i\.salio_en < \(p_fecha \+ 1\)::timestamp at time zone 'America\/Bogota'/);
  assert.match(hoja(), /'salio_en', i\.salio_en/);
  assert.match(hoja(), /'salio_por', ps\.nombre/);
});

test('HU-15.2 · HU-16.6 · por servicio y cama: también las sin censo (el servicio y la cama de la entrevista ganan)', () => {
  assert.match(hoja(), /coalesce\(i\.piso_actual, c\.piso\)/);
  assert.match(hoja(), /coalesce\(i\.cama_actual, c\.cama\)/);
  // Una sin censo no tiene censo: no se puede exigir uno.
  assert.doesNotMatch(hoja(), /join public\.censos/);
  // Observación primero, después los pisos y al final UCI; dentro de cada uno, por cama (101 antes que 1001).
  assert.match(hoja(), /case when coalesce\(i\.piso_actual, c\.piso\) ilike 'observ%' then 1 when coalesce\(i\.piso_actual, c\.piso\) ilike 'uci%' then 3 else 2 end as orden_servicio/);
  assert.match(hoja(), /order by f\.orden_servicio, f\.servicio, length\(f\.cama\), f\.cama/);
});

test('RN-16 · la descarga del Excel también puede quedar en el registro', () => {
  assert.match(base.tablas.movimientos.reglas.find((r) => r.startsWith('constraint movimientos_accion_check')) ?? '', /'descargar_excel'/);
});
