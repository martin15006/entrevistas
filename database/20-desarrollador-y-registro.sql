-- 20 · El rol Desarrollador y el registro de movimientos (enmienda 21: RN-16, HU-17, CB-31). Va después del 19.

-- La cuenta Desarrollador se crea y se cambia solo aquí, en Supabase (perfiles.rol y perfiles.activo).
alter table public.perfiles drop constraint perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('administrador', 'usuario', 'desarrollador'));

-- Nadie lee el rol ni la marca de temporal de otra cuenta: cada quien lee los suyos con mi_perfil().
revoke select (rol, contrasena_temporal) on public.perfiles from authenticated;

create or replace function public.mi_perfil()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', p.id, 'nombre', p.nombre, 'rol', p.rol, 'activo', p.activo, 'contrasena_temporal', p.contrasena_temporal)
  from public.perfiles p
  where p.id = (select auth.uid());
$$;
revoke execute on function public.mi_perfil() from public, anon;
grant execute on function public.mi_perfil() to authenticated;

create or replace function public.es_desarrollador()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.es_cuenta_activa())
     and exists (select 1 from public.perfiles p where p.id = (select auth.uid()) and p.rol = 'desarrollador');
$$;
revoke execute on function public.es_desarrollador() from public, anon;
grant execute on function public.es_desarrollador() to authenticated;

-- Sin llaves foráneas: el registro queda aunque se borre la cuenta, con su nombre y su rol de ese momento.
create table public.movimientos (
  id            bigint generated always as identity primary key,
  en            timestamptz not null default now(),
  accion        text not null,
  por           uuid,
  por_nombre    text,
  por_rol       text,
  cuenta        uuid,
  cuenta_nombre text,
  correo        text check (char_length(correo) <= 254),
  candidato_id  bigint,
  entrevista_id bigint,
  ip            text check (char_length(ip) <= 64),
  detalle       jsonb,
  constraint movimientos_accion_check check (accion in ('entrar', 'contrasena_equivocada', 'bloqueo', 'salir', 'sesion_vencida', 'subir_censo', 'guardar_entrevista', 'crear_cuenta', 'editar_cuenta', 'desactivar_cuenta', 'reactivar_cuenta', 'borrar_cuenta', 'restablecer_contrasena', 'cambiar_mi_contrasena', 'sin_permiso', 'descargar_registro', 'cambio_en_base'))
);
create index movimientos_en on public.movimientos (en);
alter table public.movimientos enable row level security;
revoke all on public.movimientos from anon, authenticated;
-- Ni la llave del servidor lo cambia: lo escriben solo las funciones de la base.
revoke insert, update, delete, truncate, references, trigger on public.movimientos from service_role;

create or replace function public.proteger_movimientos()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('entrevistas.limpiando_pruebas', true), '') = 'si' then
    return old;
  end if;
  raise exception 'El registro no se cambia ni se borra' using errcode = 'check_violation';
end;
$$;

create trigger proteger_movimientos
  before update or delete on public.movimientos
  for each row execute function public.proteger_movimientos();
create trigger proteger_movimientos_vaciar
  before truncate on public.movimientos
  for each statement execute function public.proteger_movimientos();

-- El servidor manda la IP de quien usa la app en la cabecera x-entrevistas-ip.
create or replace function public.ip_de_la_peticion()
returns text
language sql
stable
set search_path = ''
as $$
  select left(nullif(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb ->> 'x-entrevistas-ip', ''), 64)
$$;
revoke execute on function public.ip_de_la_peticion() from public, anon, authenticated;

-- Lo que anota el servidor: entrar, salir, intentos, cuentas y contraseñas.
create or replace function public.anotar_movimiento(p_accion text, p_por uuid, p_cuenta uuid, p_cuenta_nombre text, p_correo text, p_ip text, p_detalle jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.movimientos (accion, por, por_nombre, por_rol, cuenta, cuenta_nombre, correo, ip, detalle)
  select p_accion, p_por, yo.nombre, yo.rol, p_cuenta, coalesce(p_cuenta_nombre, otra.nombre), left(p_correo, 254), left(p_ip, 64), p_detalle
  from (select 1) as x
  left join public.perfiles yo on yo.id = p_por
  left join public.perfiles otra on otra.id = p_cuenta;
$$;
revoke execute on function public.anotar_movimiento(text, uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.anotar_movimiento(text, uuid, uuid, text, text, text, jsonb) to service_role;

create or replace function public.anotar_entrevista_guardada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_por uuid;
begin
  if new.estado <> 'entrevistado' or (tg_op = 'UPDATE' and old.estado = 'entrevistado') then
    return null;
  end if;
  v_por := coalesce(new.entrevistado_por, (select auth.uid()));
  insert into public.movimientos (accion, por, por_nombre, por_rol, candidato_id, entrevista_id, ip)
  select 'guardar_entrevista', v_por, p.nombre, p.rol, new.candidato_id, new.id, public.ip_de_la_peticion()
  from (select v_por as id) as yo
  left join public.perfiles p on p.id = yo.id;
  return null;
end;
$$;

create trigger anotar_entrevista_guardada
  after insert or update of estado on public.entrevistas
  for each row execute function public.anotar_entrevista_guardada();

-- Un censo que agrega candidatos (por la app o directo por la API).
create or replace function public.anotar_censo_subido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.movimientos (accion, por, por_nombre, por_rol, ip, detalle)
  select 'subir_censo', yo.id, p.nombre, p.rol, public.ip_de_la_peticion(),
         jsonb_build_object('fecha', z.fecha, 'candidatos_nuevos', n.cuantos)
  from (select censo_id, count(*) as cuantos from nuevos where censo_id is not null group by censo_id) as n
  join public.censos z on z.id = n.censo_id
  cross join (select (select auth.uid()) as id) as yo
  left join public.perfiles p on p.id = yo.id;
  return null;
end;
$$;

create trigger anotar_censo_subido
  after insert on public.candidatos
  referencing new table as nuevos
  for each statement execute function public.anotar_censo_subido();

-- Un cambio de rol o de "activo" hecho directo en Supabase. Los de la app (authenticator) los anota el servidor.
create or replace function public.anotar_cambio_en_base()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila public.perfiles%rowtype;
  v_antes jsonb;
  v_despues jsonb;
begin
  if session_user = 'authenticator' then
    return null;
  end if;
  if tg_op = 'DELETE' then
    v_fila := old;
  else
    v_fila := new;
    v_despues := jsonb_build_object('rol', new.rol, 'activo', new.activo);
  end if;
  if tg_op <> 'INSERT' then
    v_antes := jsonb_build_object('rol', old.rol, 'activo', old.activo);
  end if;
  if v_antes is not distinct from v_despues then
    return null;
  end if;
  insert into public.movimientos (accion, cuenta, cuenta_nombre, correo, detalle)
  values ('cambio_en_base', v_fila.id, v_fila.nombre, v_fila.correo,
          jsonb_build_object('operacion', lower(tg_op), 'antes', v_antes, 'despues', v_despues));
  return null;
end;
$$;

create trigger anotar_cambio_en_base
  after insert or delete or update of rol, activo on public.perfiles
  for each row execute function public.anotar_cambio_en_base();

-- Los movimientos y el historial (RN-14) juntos, con la cédula y el nombre del paciente.
create or replace function public.filas_del_registro(p_desde timestamptz, p_hasta timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(f.fila order by f.en desc, f.orden desc), '[]'::jsonb)
  from (
    select m.en, m.id as orden, jsonb_build_object(
      'en', m.en, 'origen', 'registro', 'accion', m.accion, 'quien', m.por_nombre, 'rol', m.por_rol,
      'cuenta', m.cuenta_nombre, 'correo', m.correo, 'cedula', e.cedula, 'paciente', e.nombre,
      'ip', m.ip, 'detalle', m.detalle) as fila
    from public.movimientos m
    left join public.candidatos c on c.id = m.candidato_id
    left join public.estancias e on e.id = c.estancia_id
    where m.en >= p_desde and m.en < p_hasta
    union all
    select h.en, h.id, jsonb_build_object(
      'en', h.en, 'origen', 'historial', 'accion', h.accion, 'quien', p.nombre, 'rol', p.rol,
      'cuenta', null, 'correo', null, 'cedula', e.cedula, 'paciente', e.nombre,
      'ip', null, 'detalle', h.detalle)
    from public.historial h
    left join public.perfiles p on p.id = h.por
    left join public.candidatos c on c.id = h.candidato_id
    left join public.estancias e on e.id = c.estancia_id
    where h.en >= p_desde and h.en < p_hasta
  ) as f;
$$;
revoke execute on function public.filas_del_registro(timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.registro_del_dia(p_fecha date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dia date := coalesce(p_fecha, public.hoy_colombia());
begin
  if not (select public.es_desarrollador()) then
    raise exception 'Solo el Desarrollador ve el registro' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dia', v_dia,
    'hoy', public.hoy_colombia(),
    'dias', (select coalesce(jsonb_agg(d.dia order by d.dia desc), '[]'::jsonb)
             from (select distinct (t.en at time zone 'America/Bogota')::date as dia
                   from (select en from public.movimientos union all select en from public.historial) as t
                   order by 1 desc
                   limit 60) as d),
    'filas', public.filas_del_registro(v_dia::timestamp at time zone 'America/Bogota', (v_dia + 1)::timestamp at time zone 'America/Bogota'));
end;
$$;
revoke execute on function public.registro_del_dia(date) from public, anon;
grant execute on function public.registro_del_dia(date) to authenticated;

-- 30 días (último mes) o 365 (último año), hasta hoy. La descarga queda anotada.
create or replace function public.descargar_registro(p_dias integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hasta date := public.hoy_colombia();
  v_desde date;
begin
  if not (select public.es_desarrollador()) then
    raise exception 'Solo el Desarrollador descarga el registro' using errcode = '42501';
  end if;
  if p_dias is null or p_dias not in (30, 365) then
    raise exception 'Periodo no válido' using errcode = '22023';
  end if;
  v_desde := v_hasta - (p_dias - 1);
  insert into public.movimientos (accion, por, por_nombre, por_rol, ip, detalle)
  select 'descargar_registro', p.id, p.nombre, p.rol, public.ip_de_la_peticion(), jsonb_build_object('desde', v_desde, 'hasta', v_hasta)
  from public.perfiles p
  where p.id = (select auth.uid());
  return jsonb_build_object(
    'desde', v_desde,
    'hasta', v_hasta,
    'filas', public.filas_del_registro(v_desde::timestamp at time zone 'America/Bogota', (v_hasta + 1)::timestamp at time zone 'America/Bogota'));
end;
$$;
revoke execute on function public.descargar_registro(integer) from public, anon;
grant execute on function public.descargar_registro(integer) to authenticated;

-- Cuentas: también actúa el Desarrollador; nadie toca una cuenta Desarrollador ni da ese rol desde la app (CB-31).
create or replace function public.crear_perfil(p_por uuid, p_cuenta uuid, p_nombre text, p_correo text, p_rol text)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (select 1 from public.perfiles where id = p_por and rol in ('administrador', 'desarrollador') and activo) then
    return 'sin_permiso';
  end if;
  if coalesce(p_rol, '') not in ('administrador', 'usuario') then
    return 'sin_permiso';
  end if;
  -- La contraseña la puso el administrador: es temporal hasta que la persona la cambie.
  insert into public.perfiles (id, nombre, correo, rol, activo, contrasena_temporal)
  values (p_cuenta, p_nombre, p_correo, p_rol, true, true);
  return 'ok';
exception
  when unique_violation then return 'correo_repetido';
end;
$$;

create or replace function public.cambiar_cuenta(p_por uuid, p_cuenta uuid, p_nombre text, p_rol text, p_activo boolean)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actual public.perfiles%rowtype;
begin
  -- Se apartan los administradores activos, siempre en el mismo orden: dos cambios a la vez no dejan la base sin ninguno.
  perform 1 from public.perfiles where rol = 'administrador' and activo order by id for update;
  if not exists (select 1 from public.perfiles where id = p_por and rol in ('administrador', 'desarrollador') and activo) then
    return 'sin_permiso';
  end if;
  select * into v_actual from public.perfiles where id = p_cuenta for update;
  if not found then return 'no_existe'; end if;
  if v_actual.rol = 'desarrollador' or p_rol = 'desarrollador' then return 'sin_permiso'; end if;
  if p_cuenta = p_por and p_activo is false then return 'propia'; end if;
  if v_actual.rol = 'administrador' and v_actual.activo
     and (coalesce(p_rol, v_actual.rol) <> 'administrador' or not coalesce(p_activo, v_actual.activo))
     and (select count(*) from public.perfiles where rol = 'administrador' and activo) <= 1 then
    return 'ultimo_admin';
  end if;
  update public.perfiles
     set nombre = coalesce(p_nombre, nombre), rol = coalesce(p_rol, rol), activo = coalesce(p_activo, activo)
   where id = p_cuenta;
  return 'ok';
end;
$$;

create or replace function public.borrar_cuenta(p_por uuid, p_cuenta uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.perfiles where rol = 'administrador' and activo order by id for update;
  if not exists (select 1 from public.perfiles where id = p_por and rol in ('administrador', 'desarrollador') and activo) then
    return 'sin_permiso';
  end if;
  if p_cuenta = p_por then return 'propia'; end if;
  -- Apartarla impide que alguien le agregue actividad mientras se revisa.
  perform 1 from public.perfiles where id = p_cuenta for update;
  if not found then return 'no_existe'; end if;
  if exists (select 1 from public.perfiles where id = p_cuenta and rol = 'desarrollador') then return 'sin_permiso'; end if;
  if public.cuenta_con_actividad(p_cuenta) then return 'con_actividad'; end if;
  delete from auth.users where id = p_cuenta;
  return 'ok';
exception
  when foreign_key_violation then return 'con_actividad';
end;
$$;

-- La limpieza de las pruebas borra también sus movimientos (se va con OB-48).
create or replace function public.limpiar_pruebas()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pruebas uuid[];
  candidatos_de_prueba bigint[];
  estancias_de_prueba bigint[];
begin
  select coalesce(array_agg(id), '{}') into pruebas
  from public.perfiles where lower(correo) like 'tst-%@prueba.test';
  if cardinality(pruebas) = 0 then return; end if;

  -- Solo dentro de esta transacción: los guardias dejan borrar entrevistas hechas, el historial y el registro.
  perform set_config('entrevistas.limpiando_pruebas', 'si', true);

  -- Los de los censos que subieron y los que crearon sin censo.
  select coalesce(array_agg(c.id), '{}') into candidatos_de_prueba
  from public.candidatos c
  left join public.censos z on z.id = c.censo_id
  where z.subido_por = any(pruebas) or (c.censo_id is null and c.decidido_por = any(pruebas));

  delete from public.historial h where h.candidato_id = any(candidatos_de_prueba);
  delete from public.pedidos_rojo p where p.candidato_id = any(candidatos_de_prueba);
  -- Si una cuenta de prueba dejó algo en un paciente de verdad, no se borra su historial: se avisa y no se borra nada.
  if exists (select 1 from public.historial where por = any(pruebas))
     or exists (select 1 from public.pedidos_rojo where pedido_por = any(pruebas) or para = any(pruebas) or respondido_por = any(pruebas)) then
    raise exception 'Las pruebas dejaron historial en pacientes que no son de prueba: no se borró nada' using errcode = 'check_violation';
  end if;

  delete from public.movimientos m
  where m.por = any(pruebas) or m.cuenta = any(pruebas) or lower(m.correo) like 'tst-%@prueba.test';

  delete from public.entrevistas where creado_por = any(pruebas);

  with borrados as (
    delete from public.candidatos c
    where c.id = any(candidatos_de_prueba)
    returning c.estancia_id
  )
  select coalesce(array_agg(distinct estancia_id), '{}') into estancias_de_prueba from borrados;

  delete from public.censos where subido_por = any(pruebas);

  delete from public.estancias e
  where e.id = any(estancias_de_prueba)
    and not exists (select 1 from public.candidatos c where c.estancia_id = e.id)
    and not exists (select 1 from public.entrevistas i where i.estancia_id = e.id);

  perform set_config('entrevistas.limpiando_pruebas', '', true);
end;
$$;
