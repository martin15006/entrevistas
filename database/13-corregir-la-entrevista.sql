-- 13 · Corregir una entrevista (hasta 3 días después).

alter table public.historial drop constraint historial_accion_check;
alter table public.historial add constraint historial_accion_check check (accion in ('verde', 'rojo', 'salio', 'deshacer_salio', 'pedir_rojo', 'confirmar_rojo', 'cancelar_rojo', 'retirar_rojo', 'rojo_vencido', 'pedido_sin_efecto', 'corregir'));

create or replace function public.anotar_estado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado = 'salio' and old.estado <> 'salio' then
    insert into public.historial (accion, por, candidato_id, entrevista_id)
    values ('salio', (select auth.uid()), new.candidato_id, new.id);
  elsif old.estado = 'salio' and new.estado = 'pendiente' then
    insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
    values ('deshacer_salio', (select auth.uid()), new.candidato_id, new.id,
            jsonb_build_object('salio_por', old.salio_por, 'salio_en', old.salio_en));
  elsif old.estado = 'entrevistado' and new.estado = 'entrevistado' and (
          new.edad, new.fecha_accidente, new.hora_accidente, new.lugar, new.direccion, new.telefono,
          new.tipo_declaracion, new.relato, new.placa, new.placa_no_sabe
        ) is distinct from (
          old.edad, old.fecha_accidente, old.hora_accidente, old.lugar, old.direccion, old.telefono,
          old.tipo_declaracion, old.relato, old.placa, old.placa_no_sabe
        ) then
    insert into public.historial (accion, por, en, candidato_id, entrevista_id, detalle)
    values ('corregir', (select auth.uid()), now(), new.candidato_id, new.id,
            jsonb_build_object('campos', (
              select coalesce(jsonb_agg(c.campo order by c.orden), '[]'::jsonb)
              from (values
                (1, 'edad', old.edad is distinct from new.edad),
                (2, 'fecha_accidente', old.fecha_accidente is distinct from new.fecha_accidente),
                (3, 'hora_accidente', old.hora_accidente is distinct from new.hora_accidente),
                (4, 'lugar', old.lugar is distinct from new.lugar),
                (5, 'direccion', old.direccion is distinct from new.direccion),
                (6, 'telefono', old.telefono is distinct from new.telefono),
                (7, 'tipo_declaracion', old.tipo_declaracion is distinct from new.tipo_declaracion),
                (8, 'relato', old.relato is distinct from new.relato),
                (9, 'placa', old.placa is distinct from new.placa),
                (10, 'placa_no_sabe', old.placa_no_sabe is distinct from new.placa_no_sabe)
              ) as c(orden, campo, cambio)
              where c.cambio)));
  end if;
  return null;
end;
$$;

create or replace function public.se_puede_corregir(p_entrevistado_en timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_entrevistado_en is not null and p_entrevistado_en > now() - interval '3 days'
$$;
revoke execute on function public.se_puede_corregir(timestamptz) from public, anon;
grant execute on function public.se_puede_corregir(timestamptz) to authenticated;

create or replace function public.corregir_entrevista(p_id bigint, p_datos jsonb, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_version integer;
  v_entrevistado_en timestamptz;
  v_ultimo_por uuid;
  v_igual boolean;
  v_edad smallint;
  v_fecha date;
  v_hora time;
  v_lugar text;
  v_direccion text;
  v_telefono text;
  v_tipo text;
  v_relato text;
  v_placa text;
  v_no_sabe boolean;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  if jsonb_typeof(p_datos) is distinct from 'object' then
    raise exception 'Datos de la entrevista no válidos' using errcode = '22023';
  end if;

  v_edad := (p_datos ->> 'edad')::smallint;
  v_fecha := (p_datos ->> 'fecha_accidente')::date;
  v_hora := nullif(p_datos ->> 'hora_accidente', '')::time;
  v_lugar := public.texto_limpio(p_datos ->> 'lugar');
  v_direccion := public.texto_limpio(p_datos ->> 'direccion');
  v_telefono := nullif(p_datos ->> 'telefono', '');
  v_tipo := p_datos ->> 'tipo_declaracion';
  v_relato := public.texto_limpio(p_datos ->> 'relato', true);
  v_placa := nullif(p_datos ->> 'placa', '');
  v_no_sabe := coalesce((p_datos ->> 'placa_no_sabe')::boolean, false);

  select estado, version, entrevistado_en, coalesce(corregido_por, entrevistado_por),
         (edad, fecha_accidente, hora_accidente, lugar, direccion, telefono, tipo_declaracion, relato, placa, placa_no_sabe)
           is not distinct from (v_edad, v_fecha, v_hora, v_lugar, v_direccion, v_telefono, v_tipo, v_relato, v_placa, v_no_sabe)
  into v_estado, v_version, v_entrevistado_en, v_ultimo_por, v_igual
  from public.entrevistas where id = p_id
  for update;
  if not found then
    return jsonb_build_object('resultado', 'no_existe');
  end if;
  if v_estado <> 'entrevistado' then
    return jsonb_build_object('resultado', 'no_entrevistado');
  end if;
  if v_igual then
    return jsonb_build_object('resultado', 'ok', 'dia', (v_entrevistado_en at time zone 'America/Bogota')::date);
  end if;
  if not public.se_puede_corregir(v_entrevistado_en) then
    return jsonb_build_object('resultado', 'vencido');
  end if;
  if v_version is distinct from p_version then
    return jsonb_build_object('resultado', 'ya_corregida',
      'por', (select nombre from public.perfiles where id = v_ultimo_por));
  end if;
  if v_fecha > public.hoy_colombia() then
    raise exception 'La fecha del accidente es posterior a hoy' using errcode = '22023';
  end if;

  update public.entrevistas set
    edad = v_edad,
    fecha_accidente = v_fecha,
    hora_accidente = v_hora,
    lugar = v_lugar,
    direccion = v_direccion,
    telefono = v_telefono,
    tipo_declaracion = v_tipo,
    relato = v_relato,
    placa = v_placa,
    placa_no_sabe = v_no_sabe
  where id = p_id;

  return jsonb_build_object('resultado', 'ok', 'dia', (v_entrevistado_en at time zone 'America/Bogota')::date);
end;
$$;
revoke execute on function public.corregir_entrevista(bigint, jsonb, integer) from public, anon;
grant execute on function public.corregir_entrevista(bigint, jsonb, integer) to authenticated;

create or replace function public.entrevistas_del_dia(p_fecha date default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v_hoy date := public.hoy_colombia();
  v_dia date;
  v_desde timestamptz;
  v_hasta timestamptz;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  v_dia := coalesce(p_fecha, v_hoy);
  v_desde := v_dia::timestamp at time zone 'America/Bogota';
  v_hasta := (v_dia + 1)::timestamp at time zone 'America/Bogota';

  return jsonb_build_object(
    'hoy', v_hoy,
    'dia', v_dia,

    'dias_censo', coalesce((
      select jsonb_agg(d.fecha order by d.fecha desc)
      from (select fecha from public.censos order by fecha desc limit 60) d
    ), '[]'::jsonb),

    'dias', coalesce((
      select jsonb_agg(d.dia order by d.dia desc)
      from (
        select u.dia from (
          select v_hoy as dia
          union
          select (i.entrevistado_en at time zone 'America/Bogota')::date
          from public.entrevistas i where i.estado = 'entrevistado' and i.entrevistado_en is not null
          union
          select (i.salio_en at time zone 'America/Bogota')::date
          from public.entrevistas i where i.estado = 'salio' and i.salio_en is not null
        ) u
        order by u.dia desc
        limit 60
      ) d
    ), '[]'::jsonb),

    'pendientes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha,
        'en_curso_por', case when i.en_curso_por is distinct from v_yo and public.en_curso_vigente(i.en_curso_desde)
                             then pc.nombre end
      ) order by z.fecha, c.orden)
      from public.entrevistas i
      join public.candidatos c on c.id = i.candidato_id
      join public.censos z on z.id = c.censo_id
      join public.estancias e on e.id = i.estancia_id
      left join public.perfiles pc on pc.id = i.en_curso_por
      where i.estado = 'pendiente'
    ), '[]'::jsonb),

    'entrevistados', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'por', pe.nombre, 'en', i.entrevistado_en,
        'puede_corregir', public.se_puede_corregir(i.entrevistado_en)
      ) order by z.fecha, c.orden)
      from public.entrevistas i
      join public.candidatos c on c.id = i.candidato_id
      join public.censos z on z.id = c.censo_id
      join public.estancias e on e.id = i.estancia_id
      left join public.perfiles pe on pe.id = i.entrevistado_por
      where i.estado = 'entrevistado' and i.entrevistado_en >= v_desde and i.entrevistado_en < v_hasta
    ), '[]'::jsonb),

    'salieron', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'por', ps.nombre, 'en', i.salio_en,
        'puede_deshacer', public.se_puede_deshacer(i.salio_en)
      ) order by z.fecha, c.orden)
      from public.entrevistas i
      join public.candidatos c on c.id = i.candidato_id
      join public.censos z on z.id = c.censo_id
      join public.estancias e on e.id = i.estancia_id
      left join public.perfiles ps on ps.id = i.salio_por
      where i.estado = 'salio' and i.salio_en >= v_desde and i.salio_en < v_hasta
    ), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.entrevistas_del_dia(date) from public, anon;
grant execute on function public.entrevistas_del_dia(date) to authenticated;

create or replace function public.ver_entrevista(p_id bigint)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v_resultado jsonb;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', i.id, 'estado', i.estado, 'hoy', public.hoy_colombia(), 'version', i.version,
    'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
    'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha,
    'edad', i.edad, 'fecha_accidente', i.fecha_accidente, 'hora_accidente', to_char(i.hora_accidente, 'HH24:MI'),
    'lugar', i.lugar, 'direccion', i.direccion, 'telefono', i.telefono,
    'tipo_declaracion', i.tipo_declaracion, 'relato', i.relato,
    'placa', i.placa, 'placa_no_sabe', i.placa_no_sabe,
    'en_curso_por', case when i.en_curso_por is distinct from v_yo and public.en_curso_vigente(i.en_curso_desde)
                         then pc.nombre end,
    'entrevistado_por', pe.nombre, 'entrevistado_en', i.entrevistado_en,
    'corregido_por', pco.nombre, 'corregido_en', i.corregido_en,
    'puede_corregir', i.estado = 'entrevistado' and public.se_puede_corregir(i.entrevistado_en),
    'puede_deshacer', i.estado = 'salio' and public.se_puede_deshacer(i.salio_en),
    'pedido', (select jsonb_build_object('id', p.id, 'vence_en', p.vence_en, 'para_mi', p.para = v_yo,
                 'por', (select nombre from public.perfiles where id = p.pedido_por))
               from public.pedidos_rojo p where p.entrevista_id = i.id and p.estado = 'pendiente')
  ) into v_resultado
  from public.entrevistas i
  join public.candidatos c on c.id = i.candidato_id
  join public.censos z on z.id = c.censo_id
  join public.estancias e on e.id = i.estancia_id
  left join public.perfiles pc on pc.id = i.en_curso_por
  left join public.perfiles pe on pe.id = i.entrevistado_por
  left join public.perfiles pco on pco.id = i.corregido_por
  where i.id = p_id;

  return v_resultado;
end;
$$;
revoke execute on function public.ver_entrevista(bigint) from public, anon;
grant execute on function public.ver_entrevista(bigint) to authenticated;
