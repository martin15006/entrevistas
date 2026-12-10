-- 18 · La entidad del censo (se guarda solo para mostrarla en Revisión) y la placa obligatoria al guardar o corregir una entrevista.

alter table public.candidatos add column if not exists entidad text check (char_length(entidad) <= 120);

create or replace function public.proteger_candidato()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  yo uuid := (select auth.uid());
  v_por uuid;
  v_en timestamptz;
begin
  if yo is null then return new; end if;

  if tg_op = 'INSERT' then
    new.decision := null; new.decidido_por := null; new.decidido_en := null;
    return new;
  end if;

  new.censo_id := old.censo_id;   new.estancia_id := old.estancia_id;
  new.piso := old.piso;           new.cama := old.cama;
  new.dias := old.dias;           new.orden := old.orden;
  new.entidad := old.entidad;

  -- Se puede cambiar de color, pero una decisión no vuelve a quedar sin decidir.
  if new.decision is distinct from old.decision then
    if new.decision is null then
      raise exception 'Una decisión no vuelve a quedar sin decidir' using errcode = 'check_violation';
    end if;
    v_por := nullif(current_setting('entrevistas.decide_por', true), '')::uuid;
    v_en := nullif(current_setting('entrevistas.decide_en', true), '')::timestamptz;
    if v_por is not null and new.decision = 'no_entrevistar' and exists (
         select 1 from public.pedidos_rojo p
         where p.candidato_id = new.id and p.estado = 'pendiente' and p.pedido_por = v_por) then
      new.decidido_por := v_por;
      new.decidido_en := coalesce(v_en, now());
    else
      new.decidido_por := yo;
      new.decidido_en := now();
    end if;
  else
    new.decidido_por := old.decidido_por; new.decidido_en := old.decidido_en;
  end if;
  return new;
end;
$$;

create or replace function public.guardar_censo(p_fecha date, p_filas jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_censo bigint;
  v_nuevo boolean := false;
  v_total integer;
  v_agregados integer;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  if p_fecha is null or jsonb_typeof(p_filas) is distinct from 'array' then
    raise exception 'Datos del censo no válidos' using errcode = '22023';
  end if;
  v_total := jsonb_array_length(p_filas);
  if v_total > 10000 then
    raise exception 'Demasiadas filas' using errcode = '22023';
  end if;

  insert into public.censos (fecha) values (p_fecha)
  on conflict (fecha) do nothing
  returning id into v_censo;
  if v_censo is null then
    select id into v_censo from public.censos where fecha = p_fecha;
  else
    v_nuevo := true;
  end if;

  insert into public.estancias (cedula, fecha_ingreso, nombre, nombre_busqueda)
  select f.cedula, f.fecha_ingreso, f.nombre, f.nombre_busqueda
  from jsonb_to_recordset(p_filas) as f(cedula text, fecha_ingreso date, nombre text, nombre_busqueda text)
  on conflict (cedula, fecha_ingreso) do nothing;

  -- Los candidatos de este censo: los que ya estaban (con su decisión) no se tocan.
  with nuevos as (
    insert into public.candidatos (censo_id, estancia_id, piso, cama, dias, orden, entidad)
    select v_censo, e.id, f.piso, f.cama, f.dias, f.orden, nullif(f.entidad, '')
    from jsonb_to_recordset(p_filas) as f(cedula text, fecha_ingreso date, piso text, cama text, dias smallint, orden integer, entidad text)
    join public.estancias e on e.cedula = f.cedula and e.fecha_ingreso = f.fecha_ingreso
    on conflict (censo_id, estancia_id) do nothing
    returning 1
  )
  select count(*) into v_agregados from nuevos;

  return jsonb_build_object(
    'censo_id', v_censo,
    'censo_nuevo', v_nuevo,
    'agregados', v_agregados,
    'ya_estaban', v_total - v_agregados
  );
end;
$$;
revoke execute on function public.guardar_censo(date, jsonb) from public, anon;
grant execute on function public.guardar_censo(date, jsonb) to authenticated;

create or replace function public.revision_del_censo(p_fecha date default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v_id bigint;
  v_fecha date;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  if p_fecha is null then
    select id, fecha into v_id, v_fecha from public.censos order by fecha desc limit 1;
  else
    select id, fecha into v_id, v_fecha from public.censos where fecha = p_fecha;
  end if;

  return jsonb_build_object(
    'dias', coalesce((
      select jsonb_agg(d.fecha order by d.fecha desc)
      from (select fecha from public.censos order by fecha desc limit 60) d
    ), '[]'::jsonb),

    'censo', case when v_id is null then null
                  else jsonb_build_object('id', v_id, 'fecha', v_fecha) end,

    'candidatos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'piso', c.piso, 'cama', c.cama, 'dias', c.dias, 'orden', c.orden,
        'cedula', e.cedula, 'nombre', e.nombre, 'entidad', c.entidad,
        'por_revisar', public.por_revisar(c.estancia_id, v_fecha, c.decision),
        'decision', c.decision, 'decidido_por', pd.nombre, 'decidido_en', c.decidido_en,
        'entrevista_hecha', coalesce(i.candidato_id = c.id and i.estado = 'entrevistado', false),
        'salio_bloqueado', coalesce(i.candidato_id = c.id and i.estado = 'salio' and not public.se_puede_deshacer(i.salio_en), false),
        'otra', case
          when i.id is not null and (c.decision is null or i.candidato_id <> c.id) then
            jsonb_build_object('decision', 'entrevistar', 'por', origen.nombre,
                               'en', origen.decidido_en, 'fecha', origen.fecha)
          when despues.fecha is not null then
            jsonb_build_object('decision', despues.decision, 'por', despues.nombre,
                               'en', despues.decidido_en, 'fecha', despues.fecha)
        end,
        'rojo_anterior', case when rojo.fecha is not null
          then jsonb_build_object('fecha', rojo.fecha, 'por', rojo.nombre) end,
        'en_curso', case when i.candidato_id = c.id and i.estado = 'pendiente' then (
                           select nombre from public.perfiles
                           where id = public.otra_persona_en_curso(i.en_curso_por, i.en_curso_desde, i.en_curso_previo_por, i.en_curso_previo_desde, v_yo)) end,
        'pedido', case when pedido.id is not null then jsonb_build_object(
          'id', pedido.id, 'vence_en', pedido.vence_en, 'mio', pedido.pedido_por = v_yo,
          'por', (select nombre from public.perfiles where id = pedido.pedido_por),
          'para', (select nombre from public.perfiles where id = pedido.para)) end
      ) order by c.orden)
      from public.candidatos c
      join public.estancias e on e.id = c.estancia_id
      left join public.perfiles pd on pd.id = c.decidido_por
      left join public.entrevistas i on i.estancia_id = c.estancia_id
      left join lateral (
        select p.id, p.vence_en, p.pedido_por, p.para
        from public.pedidos_rojo p
        where p.entrevista_id = i.id and p.candidato_id = c.id and p.estado = 'pendiente'
      ) pedido on true
      left join lateral (
        select z.fecha, o.decidido_en, po.nombre
        from public.candidatos o
        join public.censos z on z.id = o.censo_id
        left join public.perfiles po on po.id = o.decidido_por
        where o.id = i.candidato_id
      ) origen on true
      left join lateral (
        select z.fecha, d.decision, d.decidido_en, pp.nombre
        from public.candidatos d
        join public.censos z on z.id = d.censo_id
        left join public.perfiles pp on pp.id = d.decidido_por
        where d.estancia_id = c.estancia_id and d.decision is not null and z.fecha > v_fecha
        order by z.fecha desc
        limit 1
      ) despues on true
      left join lateral (
        select z.fecha, pr.nombre
        from public.candidatos r
        join public.censos z on z.id = r.censo_id
        left join public.perfiles pr on pr.id = r.decidido_por
        where r.estancia_id = c.estancia_id and r.decision = 'no_entrevistar' and z.fecha < v_fecha
        order by z.fecha desc
        limit 1
      ) rojo on true
      where c.censo_id = v_id
    ), '[]'::jsonb),

    'pendientes', coalesce((
      select jsonb_agg(jsonb_build_object('fecha', t.fecha, 'pendientes', t.n) order by t.fecha desc)
      from (
        select z.fecha, count(*) as n
        from public.candidatos c
        join public.censos z on z.id = c.censo_id
        where z.fecha < v_fecha and c.decision is null
          and public.por_revisar(c.estancia_id, z.fecha, c.decision)
        group by z.fecha
      ) t
    ), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.revision_del_censo(date) from public, anon;
grant execute on function public.revision_del_censo(date) to authenticated;

-- "not valid": las entrevistas ya guardadas sin placa no se revisan, pero sí al corregirlas.
alter table public.entrevistas add constraint entrevistas_placa_o_no_sabe check (estado <> 'entrevistado' or placa is not null or placa_no_sabe) not valid;
