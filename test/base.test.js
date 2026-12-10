'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { leerConfiguracion } = require('../lib/configuracion');
const { crearClientes, opcionesCookie, ajustarOpcionesCookie, OCHO_HORAS } = require('../lib/supabase');
const { registrarError } = require('../lib/registro');
const { CONFIG } = require('./ayudantes/servidor');

const RAIZ = path.join(__dirname, '..');
const leer = (...partes) => fs.readFileSync(path.join(RAIZ, ...partes), 'utf8');

function archivosEn(carpeta, extensiones) {
  if (!fs.existsSync(carpeta)) return [];
  return fs.readdirSync(carpeta, { withFileTypes: true }).flatMap((entrada) => {
    const ruta = path.join(carpeta, entrada.name);
    if (entrada.isDirectory()) return archivosEn(ruta, extensiones);
    return extensiones.some((ext) => entrada.name.endsWith(ext)) ? [ruta] : [];
  });
}

const ENV = {
  SUPABASE_URL: 'https://prueba.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'llave-publicable-de-prueba',
  SUPABASE_SECRET_KEY: 'llave-secreta-de-prueba',
  CLAVE_FIRMA: 'k'.repeat(32),
};

test('base · con el .env completo arranca con valores seguros por defecto', () => {
  const config = leerConfiguracion(ENV);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.puerto, 3000);
  assert.equal(config.produccion, false);
  assert.equal(leerConfiguracion({ ...ENV, NODE_ENV: 'production' }).produccion, true);
});

test('CL-04 · si falta algo en el .env, dice qué falta y nunca muestra los valores', () => {
  assert.throws(() => leerConfiguracion({ SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_SECRET_KEY: ENV.SUPABASE_SECRET_KEY }), (error) => {
    assert.match(error.message, /SUPABASE_PUBLISHABLE_KEY/);
    assert.match(error.message, /CLAVE_FIRMA/);
    assert.ok(!error.message.includes('llave-secreta-de-prueba'));
    assert.ok(!error.message.includes('prueba.supabase.co'));
    return true;
  });
});

test('base · CLAVE_FIRMA: 32 caracteres sirve, 31 no', () => {
  assert.doesNotThrow(() => leerConfiguracion({ ...ENV, CLAVE_FIRMA: 'k'.repeat(32) }));
  assert.throws(() => leerConfiguracion({ ...ENV, CLAVE_FIRMA: 'k'.repeat(31) }), /CLAVE_FIRMA/);
});

test('RNF-06 · el servidor no se abre a la red sin HTTPS, salvo que se marque a propósito para una prueba', () => {
  for (const host of ['127.0.0.1', 'localhost', '::1']) assert.doesNotThrow(() => leerConfiguracion({ ...ENV, HOST: host }), host);
  assert.throws(() => leerConfiguracion({ ...ENV, HOST: '0.0.0.0' }), /abre el servidor a la red sin HTTPS/);
  assert.throws(() => leerConfiguracion({ ...ENV, HOST: '192.168.1.20' }), /abre el servidor a la red sin HTTPS/);
  assert.equal(leerConfiguracion({ ...ENV, HOST: '0.0.0.0', NODE_ENV: 'production' }).host, '0.0.0.0');
  assert.equal(leerConfiguracion({ ...ENV, HOST: '0.0.0.0', ACEPTO_RED_SIN_HTTPS: 'si' }).host, '0.0.0.0');
});

test('CB-28 · detrás del hosting se puede decir cuántos proxies hay, para ver el equipo de verdad', () => {
  assert.equal(leerConfiguracion(ENV).proxies, 0);
  assert.equal(leerConfiguracion({ ...ENV, PROXIES: '1' }).proxies, 1);
  assert.equal(leerConfiguracion({ ...ENV, PROXIES: 'muchos' }).proxies, 0);
});

test('RNF-06 · las cookies de la sesión son HttpOnly y SameSite=Lax; Secure solo al publicar', () => {
  assert.deepEqual(opcionesCookie({ produccion: false }), { httpOnly: true, sameSite: 'lax', secure: false, path: '/' });
  assert.equal(opcionesCookie({ produccion: true }).secure, true);
});

test('RNF-07 · las cookies de Supabase duran como máximo 8 horas, y se pueden seguir borrando', () => {
  assert.equal(OCHO_HORAS, 28800);
  const cuatrocientosDias = 400 * 24 * 60 * 60;
  assert.deepEqual(
    ajustarOpcionesCookie({ maxAge: cuatrocientosDias, httpOnly: false, sameSite: 'none', path: '/' }, { produccion: true }),
    { maxAge: OCHO_HORAS, httpOnly: true, sameSite: 'lax', secure: true, path: '/' },
  );
  assert.equal(ajustarOpcionesCookie({ maxAge: OCHO_HORAS }, { produccion: false }).maxAge, OCHO_HORAS);
  assert.equal(ajustarOpcionesCookie({ maxAge: OCHO_HORAS + 1 }, { produccion: false }).maxAge, OCHO_HORAS);
  assert.equal(ajustarOpcionesCookie({ maxAge: 3600 }, { produccion: false }).maxAge, 3600);
  assert.equal(ajustarOpcionesCookie({}, { produccion: false }).maxAge, OCHO_HORAS);
  assert.equal(ajustarOpcionesCookie({ maxAge: 0 }, { produccion: false }).maxAge, 0);
});

test('base · el cliente de administración es uno solo; el desechable es nuevo cada vez', () => {
  const clientes = crearClientes(CONFIG.supabase);
  assert.equal(clientes.admin(), clientes.admin());
  assert.notEqual(clientes.desechable(), clientes.desechable());
});

test('RNF-05 · nada de lo que llega al navegador (public/ y views/) nombra las llaves', () => {
  const archivos = [...archivosEn(path.join(RAIZ, 'public'), ['.js', '.css', '.html']), ...archivosEn(path.join(RAIZ, 'views'), ['.ejs'])];
  assert.ok(archivos.length > 0);
  for (const ruta of archivos) {
    assert.doesNotMatch(fs.readFileSync(ruta, 'utf8'), /SUPABASE_|sb_secret|sb_publishable|llaveSecreta|llavePublicable|process\.env/, path.relative(RAIZ, ruta));
  }
});

test('CL-04 · en la aplicación, solo lib/supabase.js y lib/configuracion.js manejan las llaves', () => {
  const permitidos = new Set(['lib/supabase.js', 'lib/configuracion.js']);
  const archivos = [
    path.join(RAIZ, 'app.js'), path.join(RAIZ, 'server.js'),
    ...archivosEn(path.join(RAIZ, 'lib'), ['.js']), ...archivosEn(path.join(RAIZ, 'middleware'), ['.js']),
  ];
  for (const ruta of archivos) {
    const relativo = path.relative(RAIZ, ruta).replaceAll('\\', '/');
    if (permitidos.has(relativo)) continue;
    assert.doesNotMatch(fs.readFileSync(ruta, 'utf8'), /SUPABASE_SECRET_KEY|llaveSecreta/, relativo);
  }
});

test('RNF-08 · un error se anota solo con su código, nunca con su texto ni sus detalles', (t) => {
  const registro = t.mock.method(console, 'error', () => {});
  registrarError('guardar estancia', {
    code: '23505', status: 409,
    message: 'duplicate key value violates unique constraint',
    details: 'Key (cedula, fecha_ingreso)=(9900000001, 2026-11-06) already exists.',
  });
  registrarError('leer censo', { code: 'ANA PRUEBA 9900000002' });
  const texto = registro.mock.calls.map((llamada) => llamada.arguments.join(' ')).join('\n');
  assert.match(texto, /guardar estancia: 23505 \(409\)/);
  assert.match(texto, /leer censo: sin-codigo/);
  for (const prohibido of ['9900000001', '9900000002', 'ANA PRUEBA', 'duplicate', 'fecha_ingreso']) {
    assert.ok(!texto.includes(prohibido), `el registro no debe traer "${prohibido}"`);
  }
});

const SQL = leer('database', '01-esquema.sql');
const SQL_SIN_COMENTARIOS = SQL.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');

test('CL-03 · todas las tablas tienen RLS activo', () => {
  const tablas = [...SQL.matchAll(/create table public\.(\w+)/g)].map((m) => m[1]).sort();
  const conRls = [...SQL.matchAll(/alter table public\.(\w+)\s+enable row level security/g)].map((m) => m[1]).sort();
  assert.deepEqual(tablas, ['candidatos', 'censos', 'entrevistas', 'estancias', 'perfiles']);
  assert.deepEqual(conRls, tablas);
});

test('CL-03 · ninguna política es para visitantes sin sesión, y a ellos se les quita todo', () => {
  const politicas = [...SQL_SIN_COMENTARIOS.matchAll(/create policy[\s\S]*?;/g)].map((m) => m[0]);
  assert.ok(politicas.length >= 10);
  for (const politica of politicas) {
    assert.match(politica, /\bto authenticated\b/);
    assert.doesNotMatch(politica, /\bto (anon|public)\b/);
  }
  assert.match(SQL, /revoke all on public\.perfiles, public\.censos, public\.estancias, public\.candidatos, public\.entrevistas from anon;/);
});

test('CL-03 · las funciones con permisos especiales fijan su search_path y no las usa un visitante', () => {
  const funciones = [...SQL_SIN_COMENTARIOS.matchAll(/create or replace function public\.(\w+)[\s\S]*?\$\$;/g)];
  assert.equal(funciones.length, 2);
  for (const [texto, nombre] of funciones) {
    assert.match(texto, /security definer/, nombre);
    assert.match(texto, /set search_path = ''/, nombre);
    assert.match(SQL, new RegExp(`revoke execute on function public\\.${nombre}\\([^)]*\\) from public, anon`), nombre);
  }
});

test('CL-02 · la base no tiene dónde guardar entidad, médicos, siniestro, consumo ni N° de admisión', () => {
  assert.doesNotMatch(SQL_SIN_COMENTARIOS.toLowerCase(), /entidad|medico|siniestro|consumo|admision/);
});

const SQL02 = leer('database', '02-proteger-registros.sql');
const SQL02_SIN_COMENTARIOS = SQL02.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');

test('RN-08 · la base pone quién hizo cada cosa en entrevistas, candidatos y censos', () => {
  for (const [tabla, eventos] of [
    ['entrevistas', 'before insert or update or delete'], ['candidatos', 'before insert or update'],
    ['censos', 'before insert'], ['estancias', 'before update'],
  ]) {
    assert.match(SQL02_SIN_COMENTARIOS, new RegExp(`${eventos} on public\\.${tabla}\\s+for each row`), tabla);
  }
  for (const asignacion of ['new.creado_por := yo', 'new.entrevistado_por := yo', 'new.corregido_por := yo',
    'new.salio_por := yo', 'new.en_curso_por := yo', 'new.decidido_por := yo', 'new.subido_por := yo',
    'new.creado_por := old.creado_por']) {
    assert.ok(SQL02_SIN_COMENTARIOS.includes(asignacion), asignacion);
  }
});

test('RN-06 · CB-11 · en la base, una entrevista hecha no vuelve atrás ni se borra', () => {
  assert.match(SQL02_SIN_COMENTARIOS, /if tg_op = 'DELETE' then\s+if old\.estado = 'entrevistado' then\s+raise exception/);
  assert.match(SQL02_SIN_COMENTARIOS, /old\.estado = 'entrevistado' and new\.estado <> 'entrevistado' then\s+raise exception/);
});

test('CL-03 · una cuenta activa necesita además una sesión que todavía exista', () => {
  assert.match(SQL02_SIN_COMENTARIOS, /from auth\.sessions s\s+where s\.id = nullif\(\(select auth\.jwt\(\)\) ->> 'session_id', ''\)::uuid/);
  assert.match(SQL02, /revoke execute on function public\.es_cuenta_activa\(\) from public, anon;/);
  for (const funcion of SQL02_SIN_COMENTARIOS.matchAll(/create or replace function public\.(\w+)[\s\S]*?\$\$;/g)) {
    assert.match(funcion[0], /set search_path = ''/, funcion[1]);
  }
});

test('CL-02 · los compañeros no ven el correo de los demás; visitantes sin acceso a tablas nuevas', () => {
  assert.match(SQL02, /revoke select on public\.perfiles from authenticated;/);
  assert.match(SQL02, /grant select \(id, nombre, rol, activo, creado_en\) on public\.perfiles to authenticated;/);
  assert.match(SQL02, /alter default privileges in schema public revoke all on tables from anon;/);
});

const SQL05 = leer('database', '05-guardar-censo.sql');
const SQL05_SIN_COMENTARIOS = SQL05.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');

test('CL-03 · guardar_censo corre con los permisos de quien la llama: RLS y guardias siguen mandando', () => {
  assert.match(SQL05_SIN_COMENTARIOS, /create or replace function public\.guardar_censo\(p_fecha date, p_filas jsonb\)/);
  assert.match(SQL05_SIN_COMENTARIOS, /security invoker/);
  assert.doesNotMatch(SQL05_SIN_COMENTARIOS, /security definer/, 'con "definer" se saltaría el RLS');
  assert.match(SQL05_SIN_COMENTARIOS, /set search_path = ''/);
  assert.match(SQL05_SIN_COMENTARIOS, /if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/);
  assert.match(SQL05, /revoke execute on function public\.guardar_censo\(date, jsonb\) from public, anon;/);
  assert.match(SQL05, /grant execute on function public\.guardar_censo\(date, jsonb\) to authenticated;/);
});

test('CB-03 · guardar_censo no toca lo que ya estaba: censo, estancias y candidatos con "do nothing"', () => {
  assert.match(SQL05_SIN_COMENTARIOS, /on conflict \(fecha\) do nothing/);
  assert.match(SQL05_SIN_COMENTARIOS, /on conflict \(cedula, fecha_ingreso\) do nothing/);
  assert.match(SQL05_SIN_COMENTARIOS, /on conflict \(censo_id, estancia_id\) do nothing/);
  assert.doesNotMatch(SQL05_SIN_COMENTARIOS, /do update/, 'nunca se sobreescribe algo que ya estaba');
});

test('CL-02 · guardar_censo solo lee de cada fila los datos permitidos', () => {
  const columnas = [...SQL05_SIN_COMENTARIOS.matchAll(/as f\(([^)]*)\)/g)]
    .flatMap((m) => m[1].split(',').map((c) => c.trim().split(' ')[0]));
  assert.deepEqual([...new Set(columnas)].sort(), ['cama', 'cedula', 'dias', 'fecha_ingreso', 'nombre', 'nombre_busqueda', 'orden', 'piso']);
});

const SQL18_SIN_COMENTARIOS = leer('database', '18-entidad-y-placa.sql').split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');

test('CL-02 · enmienda 19 · el 18 guarda la entidad (hasta 120) y nada más del censo; nadie la cambia después', () => {
  assert.match(SQL18_SIN_COMENTARIOS, /alter table public\.candidatos add column if not exists entidad text check \(char_length\(entidad\) <= 120\);/);
  const columnas = [...SQL18_SIN_COMENTARIOS.matchAll(/as f\(([^)]*)\)/g)]
    .flatMap((m) => m[1].split(',').map((c) => c.trim().split(' ')[0]));
  assert.deepEqual([...new Set(columnas)].sort(), ['cama', 'cedula', 'dias', 'entidad', 'fecha_ingreso', 'nombre', 'nombre_busqueda', 'orden', 'piso']);
  assert.match(SQL18_SIN_COMENTARIOS, /nullif\(f\.entidad, ''\)/, 'una entidad vacía queda en null');
  assert.match(SQL18_SIN_COMENTARIOS, /new\.entidad := old\.entidad;/, 'el guardia no deja cambiarla');
  assert.match(SQL18_SIN_COMENTARIOS, /'nombre', e\.nombre, 'entidad', c\.entidad,/, 'la revisión la devuelve');
  assert.doesNotMatch(SQL18_SIN_COMENTARIOS.toLowerCase(), /medico|siniestro|consumo|admision/);
});

const SQL19 = leer('database', '19-entrevista-sin-censo.sql');
const SQL19_SIN_COMENTARIOS = SQL19.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');
const funcion19 = (nombre) => new RegExp(`create or replace function public\\.${nombre}\\([\\s\\S]*?\\n\\$\\$;`).exec(SQL19_SIN_COMENTARIOS)?.[0] ?? '';

test('CL-03 · HU-16 · las dos puertas de la entrevista sin censo: dueño, pero solo para cuentas activas, y el visitante no entra', () => {
  for (const [nombre, argumentos] of [['guardar_entrevista_sin_censo', 'jsonb, jsonb'], ['corregir_entrevista_sin_censo', 'bigint, jsonb, jsonb, integer']]) {
    const cuerpo = funcion19(nombre);
    assert.match(cuerpo, /security definer\s+set search_path = ''/, nombre);
    assert.match(cuerpo, /if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/, `${nombre}: la cuenta activa primero`);
    assert.ok(SQL19.includes(`revoke execute on function public.${nombre}(${argumentos}) from public, anon;`), nombre);
    assert.ok(SQL19.includes(`grant execute on function public.${nombre}(${argumentos}) to authenticated;`), nombre);
  }
});

test('HU-16.2 · HU-16.4 · HU-16.7 · guardar sin censo: rechaza la cédula con pendiente, el candidato queda sin censo y en verde, y el historial lo anota', () => {
  const cuerpo = funcion19('guardar_entrevista_sin_censo');
  assert.match(cuerpo, /where e\.cedula = v_cedula and i\.estado = 'pendiente'[\s\S]*?return jsonb_build_object\('resultado', 'pendiente', 'id', v_otra\)/);
  assert.match(cuerpo, /pg_advisory_xact_lock\(hashtext\('entrevista sin censo ' \|\| v_cedula\)\)/, 'dos a la vez de la misma cédula, en fila');
  assert.match(cuerpo, /insert into public\.candidatos \(censo_id, estancia_id, piso, cama, dias, orden\)\s+values \(null, v_estancia, v_piso, v_cama, 0, 1\)/);
  assert.match(cuerpo, /update public\.candidatos set decision = 'entrevistar' where id = v_candidato;/);
  assert.match(cuerpo, /v_resultado := public\.guardar_entrevista\(v_entrevista, p_datos\);/, 'las mismas reglas de siempre para la entrevista');
  assert.match(cuerpo, /values \('sin_censo', \(select auth\.uid\(\)\), v_candidato, v_entrevista\)/);
  assert.match(SQL19_SIN_COMENTARIOS, /alter table public\.candidatos alter column censo_id drop not null;/);
  assert.match(SQL19_SIN_COMENTARIOS, /'corregir', 'sin_censo'\)\);/);
});

test('HU-16.5 · los 4 datos del paciente solo se corrigen en una sin censo, con el plazo, la versión y el historial', () => {
  const cuerpo = funcion19('corregir_entrevista_sin_censo');
  assert.match(cuerpo, /if v_censo is not null then\s+raise exception/, 'una de un censo no');
  assert.match(cuerpo, /if not public\.se_puede_corregir\(v_entrevistado_en\) then\s+return jsonb_build_object\('resultado', 'vencido'\)/);
  assert.match(cuerpo, /if v_version is distinct from p_version then\s+return jsonb_build_object\('resultado', 'ya_corregida'/);
  assert.match(cuerpo, /return jsonb_build_object\('resultado', 'cedula_en_uso'\)/);
  assert.match(cuerpo, /perform set_config\('entrevistas\.corrigiendo_paciente', 'si', true\);[\s\S]*?perform set_config\('entrevistas\.corrigiendo_paciente', '', true\);/);
  assert.match(cuerpo, /values \('corregir', \(select auth\.uid\(\)\), now\(\), v_candidato, p_id, jsonb_build_object\('campos', v_campos\)\)/);
  // Los guardias se abren solo con esa marca, y en el candidato solo si no tiene censo.
  assert.match(funcion19('proteger_estancia'), /if coalesce\(current_setting\('entrevistas\.corrigiendo_paciente', true\), ''\) = 'si' then\s+new\.fecha_ingreso := old\.fecha_ingreso;/);
  assert.match(funcion19('proteger_candidato'), /if not \(old\.censo_id is null and coalesce\(current_setting\('entrevistas\.corrigiendo_paciente', true\), ''\) = 'si'\) then\s+new\.piso := old\.piso;\s+new\.cama := old\.cama;/);
});

test('HU-16.5 · las tres que leen traen también las sin censo (left join) y lo dicen; limpiar_pruebas también las borra', () => {
  for (const nombre of ['entrevistas_del_dia', 'ver_entrevista', 'buscar_entrevistas']) {
    const cuerpo = funcion19(nombre);
    assert.doesNotMatch(cuerpo, /\n\s*join public\.censos z/, `${nombre}: sin join obligatorio al censo`);
    assert.match(cuerpo, /left join public\.censos z on z\.id = c\.censo_id/, nombre);
    assert.match(cuerpo, /'sin_censo', (c\.censo_id is null|r\.sin_censo)/, nombre);
  }
  assert.match(funcion19('limpiar_pruebas'), /or \(c\.censo_id is null and c\.decidido_por = any\(pruebas\)\)/);
});

const SQL06 = leer('database', '06-revision.sql');
const SQL06_SIN_COMENTARIOS = SQL06.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');
const FUNCIONES_06 = { por_revisar: 'bigint, date, text', revision_del_censo: 'date', decidir_candidato: 'bigint, text, text' };

test('CL-03 · en 06, las funciones de la revisión corren con los permisos de quien llama (07 cambia decidir_candidato)', () => {
  assert.doesNotMatch(SQL06_SIN_COMENTARIOS, /security definer/, 'con "definer" se saltaría el RLS');
  assert.equal((SQL06_SIN_COMENTARIOS.match(/security invoker/g) ?? []).length, 3);
  assert.equal((SQL06_SIN_COMENTARIOS.match(/set search_path = ''/g) ?? []).length, 4, 'las 3 funciones y el guardia');
  assert.equal((SQL06_SIN_COMENTARIOS.match(/if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/g) ?? []).length, 2);
  for (const [nombre, argumentos] of Object.entries(FUNCIONES_06)) {
    assert.ok(SQL06.includes(`revoke execute on function public.${nombre}(${argumentos}) from public, anon;`), nombre);
    assert.ok(SQL06.includes(`grant execute on function public.${nombre}(${argumentos}) to authenticated;`), nombre);
  }
});

test('CB-16 · decidir_candidato pone en fila las decisiones del mismo paciente y compara con lo que se veía', () => {
  assert.match(SQL06_SIN_COMENTARIOS, /perform 1 from public\.estancias where id = v_estancia for update;/);
  assert.match(SQL06_SIN_COMENTARIOS, /if v_decision is distinct from p_desde then/);
  assert.match(SQL06_SIN_COMENTARIOS, /if v_estado = 'entrevistado' then\s+return jsonb_build_object\('resultado', 'ya_entrevistado'\)/);
});

test('RN-08 · el guardia de candidatos no deja que una decisión vuelva a "sin decidir"', () => {
  assert.match(SQL06_SIN_COMENTARIOS, /if new\.decision is null then\s+raise exception/);
  assert.match(leer('database', 'global.sql'), /if new\.decision is null then\s+raise exception/, 'y global.sql trae la versión nueva');
});

const SQL07 = leer('database', '07-decidir-por-una-sola-puerta.sql');
const SQL07_SIN_COMENTARIOS = SQL07.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');
const GLOBAL = leer('database', 'global.sql');

test('CL-03 · se decide por una sola puerta: sin escrituras directas, y la función exige una cuenta activa', () => {
  for (const linea of ['revoke update on public.candidatos from authenticated;', 'revoke insert, delete on public.entrevistas from authenticated;']) {
    assert.ok(SQL07.includes(linea), linea);
    assert.ok(GLOBAL.includes(linea), `global.sql: ${linea}`);
  }
  assert.match(SQL07_SIN_COMENTARIOS, /security definer\s+set search_path = ''/);
  assert.match(SQL07_SIN_COMENTARIOS, /begin\s+if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/, 'lo primero que hace');
  assert.match(SQL07, /drop function public\.decidir_candidato\(bigint, text, text\);/, 'no queda la versión vieja como otra puerta');
  assert.ok(SQL07.includes('revoke execute on function public.decidir_candidato(bigint, text, text, timestamptz) from public, anon;'));
  assert.ok(SQL07.includes('grant execute on function public.decidir_candidato(bigint, text, text, timestamptz) to authenticated;'));
});

test('RN-02 · una entrevista solo apunta al candidato de su misma estancia', () => {
  assert.ok(SQL07.includes('add constraint entrevistas_candidato_de_su_estancia foreign key (candidato_id, estancia_id) references public.candidatos (id, estancia_id)'));
  assert.ok(GLOBAL.includes('constraint entrevistas_candidato_de_su_estancia foreign key (candidato_id, estancia_id) references public.candidatos (id, estancia_id)'));
});

test('CB-16 · RN-07 · decidir aparta también la entrevista, compara la hora y no sigue si algo cambió', () => {
  assert.match(SQL07_SIN_COMENTARIOS, /for update;\s+if not found then\s+raise exception 'No se pudo apartar/);
  assert.match(SQL07_SIN_COMENTARIOS, /from public\.entrevistas where estancia_id = v_estancia\s+for update;/);
  assert.match(SQL07_SIN_COMENTARIOS, /or \(p_desde is not null and v_en is distinct from p_desde_en\)/);
  assert.match(SQL07_SIN_COMENTARIOS, /delete from public\.entrevistas where id = v_entrevista;\s+if not found then\s+raise exception/);
});

const SQL08 = leer('database', '08-recordar-rojo-anterior.sql');
const SQL08_SIN_COMENTARIOS = SQL08.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');

test('HU-07.1 · HU-07.3 · RN-04 · el rojo anterior es de la MISMA estancia, de un censo anterior, con la fecha de ese censo', () => {
  assert.match(SQL08_SIN_COMENTARIOS, /where r\.estancia_id = c\.estancia_id and r\.decision = 'no_entrevistar' and z\.fecha < v_fecha\s+order by z\.fecha desc\s+limit 1/);
  assert.match(SQL08_SIN_COMENTARIOS, /'rojo_anterior', case when rojo\.fecha is not null\s+then jsonb_build_object\('fecha', rojo\.fecha, 'por', rojo\.nombre\) end/);
  assert.match(SQL08_SIN_COMENTARIOS, /security invoker/);
  assert.doesNotMatch(SQL08_SIN_COMENTARIOS, /security definer/, 'solo lee: con "invoker" el RLS sigue mandando');
  assert.match(SQL08_SIN_COMENTARIOS, /if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/);
  assert.ok(GLOBAL.includes("'rojo_anterior', case when rojo.fecha is not null"), 'y global.sql trae la versión nueva');
});

const SQL09 = leer('database', '09-entrevistas-por-estado.sql');
const SQL09_SIN_COMENTARIOS = SQL09.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');

test('HU-08 · CL-03 · entrevistas_del_dia solo lee, con los permisos de quien llama y solo para cuentas activas', () => {
  assert.match(SQL09_SIN_COMENTARIOS, /security invoker/);
  assert.doesNotMatch(SQL09_SIN_COMENTARIOS, /security definer|insert |update |delete /);
  assert.match(SQL09_SIN_COMENTARIOS, /if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/);
  assert.ok(SQL09.includes('revoke execute on function public.entrevistas_del_dia(date) from public, anon;'));
  assert.ok(SQL09.includes('grant execute on function public.entrevistas_del_dia(date) to authenticated;'));
  assert.match(SQL09_SIN_COMENTARIOS, /where i\.estado = 'pendiente'\s+\)/);
  assert.match(SQL09_SIN_COMENTARIOS, /where i\.estado = 'entrevistado' and c\.censo_id = v_id/);
  assert.match(SQL09_SIN_COMENTARIOS, /where i\.estado = 'salio' and c\.censo_id = v_id/);
  assert.match(SQL09_SIN_COMENTARIOS, /'en_curso_mio', coalesce\(i\.en_curso_por = \(select auth\.uid\(\)\), false\)/);
  assert.ok(GLOBAL.includes('create or replace function public.entrevistas_del_dia(p_fecha date default null)'));
});

const SQL10 = leer('database', '10-llenar-la-entrevista.sql');
const SQL10_SIN_COMENTARIOS = SQL10.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');
const funcion10 = (nombre) => new RegExp(`create or replace function public\\.${nombre}\\([\\s\\S]*?\\$\\$;`).exec(SQL10_SIN_COMENTARIOS)?.[0] ?? '';

test('CL-03 · llenar una entrevista es por una sola puerta: las cuentas no cambian la tabla directo', () => {
  assert.ok(SQL10.includes('revoke update on public.entrevistas from authenticated;'));
  assert.ok(GLOBAL.includes('revoke update on public.entrevistas from authenticated;'), 'y global.sql también');
  for (const nombre of ['abrir_entrevista', 'soltar_entrevista', 'soltar_mis_entrevistas', 'guardar_entrevista']) {
    const cuerpo = funcion10(nombre);
    assert.match(cuerpo, /security definer\s+set search_path = ''/, nombre);
    assert.match(cuerpo, /begin\s+if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/, `${nombre}: lo primero que hace`);
  }
  for (const [nombre, firma] of [['ver_entrevista', 'bigint'], ['abrir_entrevista', 'bigint, boolean'], ['soltar_entrevista', 'bigint, timestamptz'],
    ['soltar_mis_entrevistas', ''], ['guardar_entrevista', 'bigint, jsonb'], ['hoy_colombia', ''], ['en_curso_vigente', 'timestamptz'],
    ['texto_limpio', 'text, boolean']]) {
    assert.ok(SQL10.includes(`revoke execute on function public.${nombre}(${firma}) from public, anon;`), nombre);
    assert.ok(SQL10.includes(`grant execute on function public.${nombre}(${firma}) to authenticated;`), nombre);
  }
});

test('CL-03 · PYA tanda 9 · las cuentas no pueden vaciar tablas (truncate no pasa por el RLS ni por los guardias)', () => {
  const linea = 'revoke truncate, references, trigger on public.perfiles, public.censos, public.estancias, public.candidatos, public.entrevistas from authenticated;';
  assert.ok(SQL10.includes(linea));
  assert.ok(GLOBAL.includes(linea), 'y global.sql también');
});

test('base · PYA tanda 9 · el código no tiene caracteres invisibles (ancho cero, marcas de dirección ni espacios raros)', () => {
  // Se arma con los códigos en texto, para que esta prueba tampoco tenga ninguno escrito.
  const codigos = ['00a0', '1680', '2000-200f', '2028-202f', '205f-206f', '3000', 'feff'];
  const invisible = new RegExp(`[${codigos.map((c) => c.split('-').map((h) => `\\u${h}`).join('-')).join('')}]`, 'u');
  const raiz = path.join(__dirname, '..');
  const archivos = [];
  const recorrer = (carpeta) => {
    for (const entrada of fs.readdirSync(carpeta, { withFileTypes: true })) {
      const ruta = path.join(carpeta, entrada.name);
      if (entrada.isDirectory()) recorrer(ruta);
      else if (/\.(js|ejs|sql|css)$/.test(entrada.name)) archivos.push(ruta);
    }
  };
  for (const carpeta of ['lib', 'routes', 'middleware', 'views', 'public', 'database', 'scripts', 'test', 'test-vivo']) recorrer(path.join(raiz, carpeta));
  archivos.push(path.join(raiz, 'app.js'), path.join(raiz, 'server.js'));
  assert.ok(archivos.length > 40);
  for (const ruta of archivos) assert.doesNotMatch(fs.readFileSync(ruta, 'utf8'), invisible, path.relative(raiz, ruta));
  assert.match(`a${String.fromCharCode(0x200b)}b`, invisible, 'y de verdad los nota');
});

test('HU-09 · CL-03 · ver_entrevista y entrevistas_del_dia solo leen, con los permisos de quien llama', () => {
  for (const nombre of ['ver_entrevista', 'entrevistas_del_dia']) {
    const cuerpo = funcion10(nombre);
    assert.match(cuerpo, /security invoker/, nombre);
    assert.doesNotMatch(cuerpo, /security definer|insert |update |delete /, nombre);
    assert.match(cuerpo, /if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/, nombre);
  }
});

test('RN-13 · CB-27 · un solo reloj: la base dice qué día es hoy en Colombia y si "En curso" sigue (15 minutos)', () => {
  assert.match(funcion10('hoy_colombia'), /select \(now\(\) at time zone 'America\/Bogota'\)::date/);
  assert.match(funcion10('en_curso_vigente'), /p_desde is not null and p_desde > now\(\) - interval '15 minutes'/);
  const otraPersona = /case when i\.en_curso_por is distinct from v_yo and public\.en_curso_vigente\(i\.en_curso_desde\)\s+then pc\.nombre end/;
  assert.match(funcion10('entrevistas_del_dia'), otraPersona);
  assert.match(funcion10('ver_entrevista'), otraPersona);
  assert.doesNotMatch(SQL10_SIN_COMENTARIOS, /en_curso_mio/, 'el servidor ya no hace la cuenta con su reloj');
});

test('RN-13 · al guardarse o marcarse "Salió", la entrevista deja de estar "En curso" (en 10 y en global.sql)', () => {
  const soltarAlCambiar = /if new\.estado is distinct from old\.estado then\s+new\.en_curso_por := null; new\.en_curso_desde := null;\s+(new\.en_curso_previo_por := null; new\.en_curso_previo_desde := null;\s+)?end if;\s+return new;/;
  assert.match(SQL10_SIN_COMENTARIOS, soltarAlCambiar);
  assert.match(GLOBAL.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n'), soltarAlCambiar);
});

test('HU-04.8 · la base tampoco deja crear un censo con fecha posterior a hoy (en 10 y en global.sql)', () => {
  const tope = /if new\.fecha > public\.hoy_colombia\(\) then\s+raise exception 'La fecha del censo es posterior a hoy'/;
  assert.match(funcion10('proteger_censo'), tope);
  assert.match(GLOBAL, tope);
});

test('HU-08.3 · enmienda 5 · Entrevistados y Salieron son las hechas ESE día en Colombia, cada una con su censo', () => {
  const cuerpo = funcion10('entrevistas_del_dia');
  assert.match(cuerpo, /v_desde := v_dia::timestamp at time zone 'America\/Bogota';\s+v_hasta := \(v_dia \+ 1\)::timestamp at time zone 'America\/Bogota';/);
  assert.match(cuerpo, /where i\.estado = 'entrevistado' and i\.entrevistado_en >= v_desde and i\.entrevistado_en < v_hasta/);
  assert.match(cuerpo, /where i\.estado = 'salio' and i\.salio_en >= v_desde and i\.salio_en < v_hasta/);
  assert.match(cuerpo, /where i\.estado = 'pendiente'\s+\)/, 'las pendientes, todas');
  assert.equal((cuerpo.match(/'censo_fecha', z\.fecha/g) ?? []).length, 3, 'cada lista dice de qué censo es');
  assert.ok(GLOBAL.includes("where i.estado = 'entrevistado' and i.entrevistado_en >= v_desde and i.entrevistado_en < v_hasta"));
});

test('CB-17 · RN-10 · guardar aparta la entrevista, no pisa una ya guardada y la base revisa la fecha', () => {
  const cuerpo = funcion10('guardar_entrevista');
  assert.match(cuerpo, /from public\.entrevistas where id = p_id\s+for update;\s+if not found then/);
  assert.match(cuerpo, /is not distinct from \(v_edad, v_fecha, v_hora, v_lugar, v_direccion, v_telefono, v_tipo, v_relato, v_placa, v_no_sabe\)/);
  assert.match(cuerpo, /if v_estado = 'entrevistado' then\s+if v_entrevistado_por = v_yo and v_igual then/);
  assert.match(cuerpo, /'ya_entrevistado'/);
  assert.match(cuerpo, /if v_estado = 'salio' then/);
  assert.match(cuerpo, /if v_fecha > public\.hoy_colombia\(\) then\s+raise exception/);
  assert.match(cuerpo, /set\s+estado = 'entrevistado',/);
  assert.match(cuerpo, /v_lugar := public\.texto_limpio\(p_datos ->> 'lugar'\);/);
  assert.match(cuerpo, /v_direccion := public\.texto_limpio\(p_datos ->> 'direccion'\);/);
  assert.match(cuerpo, /v_relato := public\.texto_limpio\(p_datos ->> 'relato', true\);/);
  assert.doesNotMatch(cuerpo, /btrim/);
});

test('RN-13 · HU-09.9 · abrir no le quita a otra persona su "En curso" sin "Abrir igual"; soltar, solo MI apertura', () => {
  const abrir = funcion10('abrir_entrevista');
  assert.match(abrir, /if v_estado <> 'pendiente' then/);
  assert.match(abrir, /if not coalesce\(p_igual, false\) and v_por is distinct from v_yo and public\.en_curso_vigente\(v_desde\) then\s+return jsonb_build_object\('resultado', 'en_curso'/);
  assert.match(abrir, /return jsonb_build_object\('resultado', 'ok', 'desde', now\(\)\);/);
  assert.match(funcion10('soltar_entrevista'), /where id = p_id and en_curso_por = \(select auth\.uid\(\)\) and en_curso_desde = p_desde;/);
  assert.match(funcion10('soltar_mis_entrevistas'), /where en_curso_por = \(select auth\.uid\(\)\) and estado = 'pendiente';/);
});

const SQL11 = leer('database', '11-pedir-el-rojo-salio-e-historial.sql');
const SQL11_SIN_COMENTARIOS = SQL11.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');
const funcion11 = (nombre) => new RegExp(`create or replace function public\\.${nombre}\\([\\s\\S]*?\\$\\$;`).exec(SQL11_SIN_COMENTARIOS)?.[0] ?? '';

test('RN-14 · CL-03 · el historial y los pedidos: solo los leen las cuentas activas y nadie los escribe directo', () => {
  for (const linea of [
    'alter table public.historial    enable row level security;',
    'alter table public.pedidos_rojo enable row level security;',
    'revoke all on public.historial, public.pedidos_rojo from anon, authenticated;',
    'grant select on public.historial, public.pedidos_rojo to authenticated;',
  ]) {
    assert.ok(SQL11.includes(linea), linea);
    assert.ok(GLOBAL.includes(linea), `global.sql: ${linea}`);
  }
  assert.match(SQL11_SIN_COMENTARIOS, /create policy "cuentas activas leen el historial" on public\.historial\s+for select to authenticated using \(\(select public\.es_cuenta_activa\(\)\)\);/);
  assert.doesNotMatch(SQL11_SIN_COMENTARIOS, /grant (insert|update|delete|all)/i);
  const tablas = (/create table public\.historial \([\s\S]*?\);/.exec(SQL11_SIN_COMENTARIOS)[0]
    + /create table public\.pedidos_rojo \([\s\S]*?\);/.exec(SQL11_SIN_COMENTARIOS)[0]).toLowerCase();
  assert.doesNotMatch(tablas, /cedula|nombre|relato|lugar|telefono|direccion|placa/);
});

test('RN-14 · el historial no se cambia ni se borra (solo la limpieza de pruebas), y anota cada acción', () => {
  assert.match(funcion11('proteger_historial'), /raise exception 'El historial no se cambia ni se borra'/);
  assert.match(SQL11_SIN_COMENTARIOS, /create trigger proteger_historial\s+before update or delete on public\.historial/);
  assert.match(SQL11_SIN_COMENTARIOS, /create trigger anotar_decision\s+after update on public\.candidatos/);
  assert.match(SQL11_SIN_COMENTARIOS, /create trigger anotar_estado\s+after update on public\.entrevistas/);
  assert.match(funcion11('anotar_decision'), /case new\.decision when 'entrevistar' then 'verde' else 'rojo' end, new\.decidido_por/);
  assert.match(funcion11('anotar_estado'), /values \('salio', new\.salio_por/);
  assert.match(funcion11('anotar_estado'), /values \('deshacer_salio', \(select auth\.uid\(\)\)/);
  for (const accion of ['pedir_rojo', 'confirmar_rojo', 'cancelar_rojo', 'retirar_rojo', 'rojo_vencido', 'pedido_sin_efecto']) {
    assert.ok(SQL11_SIN_COMENTARIOS.includes(`'${accion}'`), accion);
  }
  const limpiar = funcion11('limpiar_pruebas');
  assert.ok(limpiar.indexOf('delete from public.historial') < limpiar.indexOf('delete from public.entrevistas'));
  assert.ok(limpiar.indexOf('delete from public.pedidos_rojo') < limpiar.indexOf('delete from public.entrevistas'));
});

test('HU-06.6 · HU-06.7 · el rojo sobre una entrevista que OTRA persona está haciendo se pide, con 3 minutos', () => {
  assert.match(SQL11, /drop function public\.decidir_candidato\(bigint, text, text, timestamptz\);/, 'no queda la puerta vieja');
  const decidir = funcion11('decidir_candidato');
  assert.match(decidir, /if p_decision = 'no_entrevistar' and v_estado = 'pendiente'\s+and v_en_curso_por is distinct from v_yo and public\.en_curso_vigente\(v_en_curso_desde\) then/);
  assert.match(decidir, /if not coalesce\(p_pedir, false\) then\s+return jsonb_build_object\('resultado', 'en_curso'/);
  assert.match(decidir, /now\(\) \+ interval '3 minutes'/);
  assert.match(decidir, /perform public\.anular_pedidos\(v_entrevista, v_yo, 'rojo'\);/);
  assert.ok(GLOBAL.includes('grant execute on function public.decidir_candidato(bigint, text, text, timestamptz, boolean) to authenticated;'));
  assert.ok(!GLOBAL.includes('function public.decidir_candidato(bigint, text, text, timestamptz)'), 'global.sql sin la firma vieja');
  assert.match(funcion11('responder_pedido_rojo'), /if v\.para is distinct from v_yo then return jsonb_build_object\('resultado', 'no_es_tuyo'\)/);
  assert.match(funcion11('retirar_pedido_rojo'), /if v\.pedido_por is distinct from v_yo then return jsonb_build_object\('resultado', 'no_es_tuyo'\)/);
});

test('HU-06.7 · el rojo del pedido queda a nombre de quien lo pidió, y nadie llama a las funciones internas', () => {
  const aplicar = funcion11('aplicar_pedido_rojo');
  assert.match(aplicar, /perform set_config\('entrevistas\.decide_por', v\.pedido_por::text, true\);\s+update public\.candidatos set decision = 'no_entrevistar'/);
  assert.match(aplicar, /perform set_config\('entrevistas\.decide_por', '', true\);/);
  assert.match(funcion11('proteger_candidato'), /new\.decidido_por := coalesce\(nullif\(current_setting\('entrevistas\.decide_por', true\), ''\)::uuid, yo\);/);
  assert.ok(aplicar.indexOf('from public.pedidos_rojo where id = p_pedido for update') < aplicar.indexOf('from public.entrevistas i'));
  for (const nombre of ['guardar_entrevista', 'marcar_salio']) {
    const cuerpo = funcion11(nombre);
    assert.ok(cuerpo.indexOf("from public.pedidos_rojo where entrevista_id = p_id and estado = 'pendiente' for update")
      < cuerpo.indexOf('from public.entrevistas where id = p_id'), nombre);
  }
  for (const [nombre, firma] of [['aplicar_pedido_rojo', 'bigint, text, uuid'], ['anular_pedidos', 'bigint, uuid, text']]) {
    assert.ok(SQL11.includes(`revoke execute on function public.${nombre}(${firma}) from public, anon, authenticated, service_role;`), nombre);
    assert.ok(!SQL11.includes(`grant execute on function public.${nombre}(`), `${nombre}: nadie la llama directo`);
  }
  assert.match(funcion11('resolver_pedidos_vencidos'), /where estado = 'pendiente' and vence_en <= now\(\)\s+order by id\s+for update skip locked/);
});

test('HU-10 · Salió y Deshacer por sus funciones; Deshacer solo hasta 3 días', () => {
  assert.match(funcion11('se_puede_deshacer'), /p_salio_en is not null and p_salio_en > now\(\) - interval '3 days'/);
  assert.match(funcion11('deshacer_salio'), /if not public\.se_puede_deshacer\(v_salio_en\) then\s+return jsonb_build_object\('resultado', 'vencido'\)/);
  assert.match(funcion11('marcar_salio'), /update public\.entrevistas set estado = 'salio' where id = p_id;\s+perform public\.anular_pedidos\(p_id, v_yo, 'salio'\);/);
  assert.match(funcion11('entrevistas_del_dia'), /'puede_deshacer', public\.se_puede_deshacer\(i\.salio_en\)/);
  for (const nombre of ['marcar_salio', 'deshacer_salio', 'responder_pedido_rojo', 'retirar_pedido_rojo', 'resolver_pedidos_vencidos']) {
    const cuerpo = funcion11(nombre);
    assert.match(cuerpo, /security definer\s+set search_path = ''/, nombre);
    assert.match(cuerpo, /begin\s+if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/, `${nombre}: lo primero que hace`);
  }
  for (const nombre of ['pedido_rojo', 'estado_de_entrevista', 'ver_entrevista', 'revision_del_censo']) {
    const cuerpo = funcion11(nombre);
    assert.match(cuerpo, /security invoker/, nombre);
    assert.doesNotMatch(cuerpo, /security definer|insert |update |delete /, `${nombre} solo lee`);
  }
});

const SQL12 = leer('database', '12-proteger-el-pedido-de-rojo.sql');
const SQL12_SIN_COMENTARIOS = SQL12.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');
const funcion12 = (nombre) => new RegExp(`create or replace function public\\.${nombre}\\([\\s\\S]*?\\$\\$;`).exec(SQL12_SIN_COMENTARIOS)?.[0] ?? '';

test('HU-06.6 · HU-09.9 · "Abrir igual" guarda a quién se le quitó, y el rojo se le sigue pidiendo a esa persona', () => {
  const otra = funcion12('otra_persona_en_curso');
  assert.match(otra, /when p_por is not null and p_por is distinct from p_yo and public\.en_curso_vigente\(p_desde\) then p_por/);
  assert.match(otra, /when p_previo_por is not null and p_previo_por is distinct from p_yo and public\.en_curso_vigente\(p_previo_desde\) then p_previo_por/);
  const abrir = funcion12('abrir_entrevista');
  assert.match(abrir, /en_curso_previo_por = v_por, en_curso_previo_desde = v_desde/);
  assert.match(abrir, /elsif v_previo_por = v_yo then\s+update public\.entrevistas set en_curso_por = v_yo, en_curso_desde = now\(\),\s+en_curso_previo_por = null/);
  assert.match(funcion12('proteger_entrevista'), /if new\.estado is distinct from old\.estado then\s+new\.en_curso_por := null; new\.en_curso_desde := null;\s+new\.en_curso_previo_por := null; new\.en_curso_previo_desde := null;/);
  assert.match(funcion12('soltar_entrevista'), /where id = p_id and en_curso_previo_por = \(select auth\.uid\(\)\) and en_curso_previo_desde = p_desde;/);
  assert.match(funcion12('soltar_mis_entrevistas'), /where en_curso_previo_por = \(select auth\.uid\(\)\) and estado = 'pendiente';/);
  const decidir = funcion12('decidir_candidato');
  assert.match(decidir, /v_otra := public\.otra_persona_en_curso\(v_en_curso_por, v_en_curso_desde, v_previo_por, v_previo_desde, v_yo\);\s+if p_decision = 'no_entrevistar' and v_estado = 'pendiente' and v_otra is not null then/);
  assert.match(decidir, /values \(v_entrevista, p_candidato, v_yo, v_otra, now\(\) \+ interval '3 minutes'\)/);
  assert.match(decidir, /'para', \(select nombre from public\.perfiles where id = v_pedido_para\)/);
  assert.match(funcion12('revision_del_censo'), /where id = public\.otra_persona_en_curso\(i\.en_curso_por, i\.en_curso_desde, i\.en_curso_previo_por, i\.en_curso_previo_desde, v_yo\)/);
});

test('Martín 2026-11-17 · solo quien la hace marca Salió; un Salió de más de 3 días no se cambia; no se insiste', () => {
  assert.match(funcion12('marcar_salio'), /v_otra := public\.otra_persona_en_curso\([^)]*\);\s+if v_otra is not null then\s+return jsonb_build_object\('resultado', 'en_curso'/);
  const decidir = funcion12('decidir_candidato');
  assert.match(decidir, /if v_estado = 'salio' and not public\.se_puede_deshacer\(v_salio_en\) then\s+return jsonb_build_object\('resultado', 'salio_bloqueado'\);/);
  assert.match(funcion12('revision_del_censo'), /'salio_bloqueado', coalesce\(i\.candidato_id = c\.id and i\.estado = 'salio' and not public\.se_puede_deshacer\(i\.salio_en\), false\)/);
  assert.match(decidir, /p\.pedido_por = v_yo and p\.estado = 'cancelado'\s+and p\.respondido_por = v_otra and public\.en_curso_vigente\(p\.respondido_en\)\) then\s+return jsonb_build_object\('resultado', 'pedido_cancelado'/);
  assert.ok(decidir.indexOf("'pedido_cancelado'") < decidir.indexOf("'resultado', 'en_curso'"));
});

test('HU-06.7 · el rojo sale a nombre de otra persona solo con su pedido pendiente, y con la hora del vencimiento', () => {
  const guardia = funcion12('proteger_candidato');
  assert.match(guardia, /if v_por is not null and new\.decision = 'no_entrevistar' and exists \(\s+select 1 from public\.pedidos_rojo p\s+where p\.candidato_id = new\.id and p\.estado = 'pendiente' and p\.pedido_por = v_por\) then/);
  assert.match(guardia, /new\.decidido_en := coalesce\(v_en, now\(\)\);/);
  const aplicar = funcion12('aplicar_pedido_rojo');
  assert.match(aplicar, /v_en := case when p_estado = 'vencido' then v\.vence_en else now\(\) end;/);
  assert.match(aplicar, /perform set_config\('entrevistas\.decide_en', v_en::text, true\);/);
  assert.match(aplicar, /if not exists \(select 1 from public\.perfiles where id = v\.pedido_por and activo\) then\s+perform public\.anular_pedidos\(v\.entrevista_id, p_por, 'cuenta_inactiva'\);/);
  assert.match(funcion12('anotar_decision'), /insert into public\.historial \(accion, por, en, candidato_id, entrevista_id, detalle\)[\s\S]*new\.decidido_por, new\.decidido_en, new\.id/);
  assert.match(funcion12('anular_pedidos'), /set estado = 'sin_efecto', respondido_en = now\(\), motivo = p_motivo/);
  assert.match(funcion12('pedido_rojo'), /'motivo', p\.motivo/);
  assert.match(funcion12('decidir_candidato'), /perform set_config\('entrevistas\.decide_por', '', true\);\s+perform set_config\('entrevistas\.decide_en', '', true\);/);
});

test('PYA tanda 10 · siempre en el mismo orden (paciente, pedido, entrevista), y cada función resuelve solo su pedido', () => {
  const decidir = funcion12('decidir_candidato');
  const paciente = decidir.indexOf('from public.estancias where id = v_estancia for update');
  const resolver = decidir.indexOf('perform public.resolver_pedido_de(v_entrevista)');
  const pedido = decidir.indexOf("from public.pedidos_rojo p where p.entrevista_id = v_entrevista and p.estado = 'pendiente'\n    for update");
  const entrevista = decidir.indexOf('from public.entrevistas where estancia_id = v_estancia\n  for update');
  assert.ok(paciente > 0 && paciente < resolver && resolver < pedido && pedido < entrevista, 'decidir: el orden');
  for (const nombre of ['decidir_candidato', 'guardar_entrevista', 'marcar_salio', 'responder_pedido_rojo', 'retirar_pedido_rojo', 'abrir_entrevista']) {
    assert.doesNotMatch(funcion12(nombre), /resolver_pedidos_vencidos/, `${nombre}: no aplica los vencidos de todos`);
  }
  for (const nombre of ['guardar_entrevista', 'marcar_salio', 'abrir_entrevista']) {
    const cuerpo = funcion12(nombre);
    assert.ok(cuerpo.indexOf('perform public.resolver_pedido_de(p_id)') > 0
      && cuerpo.indexOf('perform public.resolver_pedido_de(p_id)') < cuerpo.indexOf('from public.entrevistas where id = p_id'), nombre);
  }
  for (const nombre of ['responder_pedido_rojo', 'retirar_pedido_rojo']) {
    assert.match(funcion12(nombre), /if v\.vence_en <= now\(\) then\s+return jsonb_build_object\('resultado', public\.aplicar_pedido_rojo\(p_pedido, 'vencido', null\)\);/, nombre);
  }
  assert.ok(SQL12.includes('revoke execute on function public.resolver_pedido_de(bigint) from public, anon, authenticated, service_role;'));
  assert.ok(!SQL12.includes('grant execute on function public.resolver_pedido_de('), 'nadie la llama directo');
  assert.match(funcion12('resolver_pedido_de'), /where entrevista_id = p_entrevista and estado = 'pendiente' and vence_en <= now\(\)\s+for update;/);
});

test('RN-14 · el historial tampoco se vacía, ni la llave del servidor lo escribe; la limpieza no borra el de pacientes de verdad', () => {
  assert.match(SQL12_SIN_COMENTARIOS, /create trigger proteger_historial_vaciar\s+before truncate on public\.historial\s+for each statement execute function public\.proteger_historial\(\);/);
  const revoke = 'revoke insert, update, delete, truncate, references, trigger on public.historial from service_role;';
  assert.ok(SQL12.includes(revoke) && GLOBAL.includes(revoke));
  const limpiar = funcion12('limpiar_pruebas');
  assert.doesNotMatch(limpiar, /h\.por = any\(pruebas\)/, 'no borra por autor: solo los pacientes de las pruebas');
  assert.match(limpiar, /delete from public\.historial h\s+where h\.candidato_id in \(select c\.id from public\.candidatos c join public\.censos z on z\.id = c\.censo_id where z\.subido_por = any\(pruebas\)\);/);
  assert.ok(limpiar.indexOf("raise exception 'Las pruebas dejaron historial") < limpiar.indexOf('delete from public.entrevistas'));
  // El archivo para vaciar la base de desarrollo prende el permiso de la limpieza antes del truncate
  // (vive en docs/, que no se sube: en una copia del repositorio no está y no se revisa).
  if (!fs.existsSync(path.join(RAIZ, 'docs', 'vaciar-base-desarrollo.sql'))) return;
  const vaciar = leer('docs', 'vaciar-base-desarrollo.sql');
  assert.ok(vaciar.indexOf("set_config('entrevistas.limpiando_pruebas', 'si', true)") > 0
    && vaciar.indexOf("set_config('entrevistas.limpiando_pruebas', 'si', true)") < vaciar.indexOf('truncate table'));
});

test('RN-02 · RN-10 · la base exige una estancia por cédula y fecha, y los 5 datos para "entrevistado"', () => {
  assert.match(SQL, /unique \(cedula, fecha_ingreso\)/);
  assert.match(SQL, /check \(estado <> 'entrevistado' or \(/);
  for (const dato of ['edad is not null', 'fecha_accidente is not null', 'tipo_declaracion is not null', "coalesce(lugar, '')", "coalesce(relato, '')"]) {
    assert.ok(SQL.includes(dato), dato);
  }
});

const SQL13 = leer('database', '13-corregir-la-entrevista.sql');
const SQL13_SIN_COMENTARIOS = SQL13.split('\n').map((linea) => linea.replace(/--.*$/, '')).join('\n');
const funcion13 = (nombre) => new RegExp(`create or replace function public\\.${nombre}\\([\\s\\S]*?\\$\\$;`).exec(SQL13_SIN_COMENTARIOS)?.[0] ?? '';

test('HU-11.1 · enmienda 9 · corregir es por una sola puerta: solo una Entrevistado, 3 días, gana la primera', () => {
  const corregir = funcion13('corregir_entrevista');
  assert.match(corregir, /security definer\s+set search_path = ''/);
  assert.match(corregir, /begin\s+if not \(select public\.es_cuenta_activa\(\)\) then\s+raise exception/, 'lo primero que hace');
  assert.match(corregir, /from public\.entrevistas where id = p_id\s+for update;/, 'CB-17: en fila');
  assert.match(corregir, /if v_estado <> 'entrevistado' then\s+return jsonb_build_object\('resultado', 'no_entrevistado'\);/);
  assert.match(corregir, /if not public\.se_puede_corregir\(v_entrevistado_en\) then\s+return jsonb_build_object\('resultado', 'vencido'\);/);
  assert.match(corregir, /if v_version is distinct from p_version then\s+return jsonb_build_object\('resultado', 'ya_corregida'/);
  assert.match(corregir, /if v_fecha > public\.hoy_colombia\(\) then/);
  const [igual, vencido, version] = ['if v_igual then', "'vencido'", "'ya_corregida'"].map((x) => corregir.indexOf(x));
  assert.ok(igual > 0 && igual < vencido && vencido < version, 'igual, después el plazo, después la versión');
  assert.match(corregir, /v_lugar := public\.texto_limpio\(p_datos ->> 'lugar'\);/);
  assert.match(corregir, /v_direccion := public\.texto_limpio\(p_datos ->> 'direccion'\);/);
  assert.match(corregir, /v_relato := public\.texto_limpio\(p_datos ->> 'relato', true\);/);
  assert.doesNotMatch(corregir, /estado = '|entrevistado_en =|entrevistado_por =/, 'no cambia el estado ni quién y cuándo la hizo');
  assert.match(funcion13('se_puede_corregir'), /p_entrevistado_en is not null and p_entrevistado_en > now\(\) - interval '3 days'/);
  for (const linea of [
    'revoke execute on function public.corregir_entrevista(bigint, jsonb, integer) from public, anon;',
    'grant execute on function public.corregir_entrevista(bigint, jsonb, integer) to authenticated;',
  ]) {
    assert.ok(SQL13.includes(linea), linea);
    assert.ok(GLOBAL.includes(linea), `global.sql: ${linea}`);
  }
});

test('RN-14 · CL-02 · cada corrección queda en el historial con los NOMBRES de los campos, nunca sus datos', () => {
  assert.match(SQL13_SIN_COMENTARIOS, /alter table public\.historial drop constraint historial_accion_check;/);
  assert.match(SQL13_SIN_COMENTARIOS, /alter table public\.historial add constraint historial_accion_check check \(accion in \([^)]*'pedido_sin_efecto', 'corregir'\)\);/);
  const anotar = funcion13('anotar_estado');
  const CAMPOS = ['edad', 'fecha_accidente', 'hora_accidente', 'lugar', 'direccion', 'telefono', 'tipo_declaracion', 'relato', 'placa', 'placa_no_sabe'];
  assert.match(anotar, /elsif old\.estado = 'entrevistado' and new\.estado = 'entrevistado' and \(\s+new\.edad, new\.fecha_accidente,[\s\S]*?\) is distinct from \(\s+old\.edad,/);
  assert.match(anotar, /values \('corregir', \(select auth\.uid\(\)\), now\(\), new\.candidato_id, new\.id,/);
  assert.match(anotar, /values \('salio', \(select auth\.uid\(\)\), new\.candidato_id, new\.id\);/);
  assert.doesNotMatch(anotar, /new\.(corregido_por|corregido_en|salio_por)\b/);

  const valores = anotar.slice(anotar.indexOf("values ('corregir'"), anotar.indexOf('end if;', anotar.indexOf("values ('corregir'")));
  assert.match(valores, /jsonb_build_object\('campos', \(\s+select coalesce\(jsonb_agg\(c\.campo order by c\.orden\), '\[\]'::jsonb\)/);
  const tuplas = [...valores.matchAll(/\((\d+), '(\w+)', old\.(\w+) is distinct from new\.(\w+)\)/g)];
  assert.deepEqual(tuplas.map((t) => [Number(t[1]), t[2], t[3], t[4]]), CAMPOS.map((c, i) => [i + 1, c, c, c]), 'los 10 campos, cada uno comparado consigo mismo');
  const sinComparaciones = valores.replace(/old\.(\w+) is distinct from new\.\1/g, '');
  assert.deepEqual([...new Set([...sinComparaciones.matchAll(/\b(?:old|new)\.(\w+)/g)].map((m) => m[1]))].sort(), ['candidato_id', 'id']);
  assert.doesNotMatch(valores, /to_jsonb|row_to_json|hstore|jsonb_populate|json_build_object\(\s*'antes'/i);
  assert.equal((valores.match(/jsonb_build_object\(/g) ?? []).length, 1, 'una sola llave: "campos"');
});

test('HU-11.2 · las pantallas leen quién la hizo y quién la corrigió, la versión y si se puede corregir', () => {
  const ver = funcion13('ver_entrevista');
  assert.match(ver, /'version', i\.version/);
  assert.match(ver, /'entrevistado_por', pe\.nombre, 'entrevistado_en', i\.entrevistado_en,\s+'corregido_por', pco\.nombre, 'corregido_en', i\.corregido_en,/);
  assert.match(ver, /'puede_corregir', i\.estado = 'entrevistado' and public\.se_puede_corregir\(i\.entrevistado_en\)/);
  assert.match(ver, /security invoker/);
  assert.match(funcion13('entrevistas_del_dia'), /'puede_corregir', public\.se_puede_corregir\(i\.entrevistado_en\)/);
  for (const nombre of ['ver_entrevista', 'entrevistas_del_dia']) assert.doesNotMatch(funcion13(nombre), /security definer|insert |update |delete /, `${nombre} solo lee`);
});

test('HU-14.5 · ver_entrevista trae quién marcó Salió y cuándo, y sigue solo leyendo', () => {
  const SQL14 = leer('database', '14-ver-la-entrevista.sql').split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
  const ver = /create or replace function public\.ver_entrevista\([\s\S]*?\$\$;/.exec(SQL14)?.[0] ?? '';
  assert.match(ver, /'salio_por', ps\.nombre, 'salio_en', i\.salio_en,/);
  assert.match(ver, /left join public\.perfiles ps on ps\.id = i\.salio_por/);
  assert.match(ver, /security invoker/);
  assert.match(ver, /begin\s+if not \(select public\.es_cuenta_activa\(\)\) then/);
  assert.doesNotMatch(ver, /security definer|insert |update |delete /, 'solo lee');
  assert.match(ver, /'corregido_por', pco\.nombre, 'corregido_en', i\.corregido_en,/);
  assert.match(ver, /'puede_corregir', i\.estado = 'entrevistado' and public\.se_puede_corregir\(i\.entrevistado_en\)/);
  assert.ok(SQL14.includes('grant execute on function public.ver_entrevista(bigint) to authenticated;'));
});

test('HU-13 · CB-15 · enmienda 10 · buscar_entrevistas solo lee, sin LIKE (los comodines son texto), 50 y si hay más', () => {
  const SQL15 = leer('database', '15-buscar-entrevistas.sql').split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
  const buscar = /create or replace function public\.buscar_entrevistas\([\s\S]*?\$\$;/.exec(SQL15)?.[0] ?? '';
  assert.ok(buscar, 'la función existe');
  assert.match(buscar, /security invoker/);
  assert.match(buscar, /set search_path = ''/);
  assert.match(buscar, /begin\s+if not \(select public\.es_cuenta_activa\(\)\) then/, 'lo primero: la cuenta activa');
  assert.doesNotMatch(buscar, /security definer|insert |update |delete /, 'solo lee');
  // Nada que interprete "%" o "_": ni LIKE, ni ILIKE, ni SIMILAR TO, ni expresiones regulares.
  assert.doesNotMatch(buscar, /\blike\b|\bilike\b|similar to|~|regexp_/i);
  assert.match(buscar, /\(char_length\(p_cedula\) >= 1 and starts_with\(e\.cedula, p_cedula\)\)\s+or strpos\(e\.nombre_busqueda, p_texto\) > 0/);
  assert.match(buscar, /if char_length\(coalesce\(p_texto, ''\)\) < 3 or char_length\(p_texto\) > 100\s+or char_length\(coalesce\(p_cedula, ''\)\) > 100 then/);
  assert.match(buscar, /order by z\.fecha desc, i\.id desc\s+limit 51/);
  assert.match(buscar, /order by r\.fecha desc, r\.id desc\)/);
  assert.match(buscar, /where n <= 50\)/);
  assert.match(buscar, /'hay_mas', jsonb_array_length\(v_filas\) > 50/);
  assert.match(buscar, /'id', r\.id, 'estado', r\.estado, 'nombre', r\.nombre, 'cedula', r\.cedula,\s+'piso', r\.piso, 'cama', r\.cama, 'censo_fecha', r\.fecha/);
  assert.ok(SQL15.includes('revoke execute on function public.buscar_entrevistas(text, text) from public, anon;'));
  assert.ok(SQL15.includes('grant execute on function public.buscar_entrevistas(text, text) to authenticated;'));
});
