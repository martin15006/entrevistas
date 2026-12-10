-- 19 · Entrevistar a un paciente que no está en el censo: su candidato queda sin censo, en verde, y se corrige con sus datos.

alter table public.candidatos alter column censo_id drop not null;

alter table public.historial drop constraint historial_accion_check;
alter table public.historial add constraint historial_accion_check check (accion in ('verde', 'rojo', 'salio', 'deshacer_salio', 'pedir_rojo', 'confirmar_rojo', 'cancelar_rojo', 'retirar_rojo', 'rojo_vencido', 'pedido_sin_efecto', 'corregir', 'sin_censo'));

create or replace function public.proteger_estancia()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Solo al corregir una entrevista sin censo se arreglan la cédula y el nombre escritos a mano.
  if coalesce(current_setting('entrevistas.corrigiendo_paciente', true), '') = 'si' then
    new.fecha_ingreso := old.fecha_ingreso;
    return new;
  end if;
  new.cedula := old.cedula;
  new.fecha_ingreso := old.fecha_ingreso;
  return new;
end;
$$;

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
  new.dias := old.dias;           new.orden := old.orden;
  new.entidad := old.entidad;
  -- El servicio y la cama solo cambian en un candidato sin censo, al corregir su entrevista.
  if not (old.censo_id is null and coalesce(current_setting('entrevistas.corrigiendo_paciente', true), '') = 'si') then
    new.piso := old.piso;         new.cama := old.cama;
  end if;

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

  -- Solo dentro de esta transacción: los guardias dejan borrar entrevistas hechas y el historial.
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
revoke execute on function public.limpiar_pruebas() from public, anon, authenticated;
grant execute on function public.limpiar_pruebas() to service_role;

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

  -- El día va de las 00:00 a las 24:00 de Colombia.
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
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'sin_censo', c.censo_id is null,
        'en_curso_por', case when i.en_curso_por is distinct from v_yo and public.en_curso_vigente(i.en_curso_desde)
                             then pc.nombre end
      ) order by z.fecha, c.orden)
      from public.entrevistas i
      join public.candidatos c on c.id = i.candidato_id
      left join public.censos z on z.id = c.censo_id
      join public.estancias e on e.id = i.estancia_id
      left join public.perfiles pc on pc.id = i.en_curso_por
      where i.estado = 'pendiente'
    ), '[]'::jsonb),

    'entrevistados', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'sin_censo', c.censo_id is null,
        'por', pe.nombre, 'en', i.entrevistado_en,
        'puede_corregir', public.se_puede_corregir(i.entrevistado_en)
      ) order by z.fecha, c.orden)
      from public.entrevistas i
      join public.candidatos c on c.id = i.candidato_id
      left join public.censos z on z.id = c.censo_id
      join public.estancias e on e.id = i.estancia_id
      left join public.perfiles pe on pe.id = i.entrevistado_por
      where i.estado = 'entrevistado' and i.entrevistado_en >= v_desde and i.entrevistado_en < v_hasta
    ), '[]'::jsonb),

    'salieron', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'sin_censo', c.censo_id is null,
        'por', ps.nombre, 'en', i.salio_en,
        'puede_deshacer', public.se_puede_deshacer(i.salio_en)
      ) order by z.fecha, c.orden)
      from public.entrevistas i
      join public.candidatos c on c.id = i.candidato_id
      left join public.censos z on z.id = c.censo_id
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
    'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'sin_censo', c.censo_id is null,
    'edad', i.edad, 'fecha_accidente', i.fecha_accidente, 'hora_accidente', to_char(i.hora_accidente, 'HH24:MI'),
    'lugar', i.lugar, 'direccion', i.direccion, 'telefono', i.telefono,
    'tipo_declaracion', i.tipo_declaracion, 'relato', i.relato,
    'placa', i.placa, 'placa_no_sabe', i.placa_no_sabe,
    'en_curso_por', case when i.en_curso_por is distinct from v_yo and public.en_curso_vigente(i.en_curso_desde)
                         then pc.nombre end,
    'entrevistado_por', pe.nombre, 'entrevistado_en', i.entrevistado_en,
    'corregido_por', pco.nombre, 'corregido_en', i.corregido_en,
    'salio_por', ps.nombre, 'salio_en', i.salio_en,
    'puede_corregir', i.estado = 'entrevistado' and public.se_puede_corregir(i.entrevistado_en),
    'puede_deshacer', i.estado = 'salio' and public.se_puede_deshacer(i.salio_en),
    'pedido', (select jsonb_build_object('id', p.id, 'vence_en', p.vence_en, 'para_mi', p.para = v_yo,
                 'por', (select nombre from public.perfiles where id = p.pedido_por))
               from public.pedidos_rojo p where p.entrevista_id = i.id and p.estado = 'pendiente')
  ) into v_resultado
  from public.entrevistas i
  join public.candidatos c on c.id = i.candidato_id
  left join public.censos z on z.id = c.censo_id
  join public.estancias e on e.id = i.estancia_id
  left join public.perfiles pc on pc.id = i.en_curso_por
  left join public.perfiles pe on pe.id = i.entrevistado_por
  left join public.perfiles pco on pco.id = i.corregido_por
  left join public.perfiles ps on ps.id = i.salio_por
  where i.id = p_id;

  return v_resultado;
end;
$$;
revoke execute on function public.ver_entrevista(bigint) from public, anon;
grant execute on function public.ver_entrevista(bigint) to authenticated;

-- El paciente escrito a mano, su candidato sin censo (en verde, a nombre de quien la hace) y la entrevista, en un solo paso.
create or replace function public.guardar_entrevista_sin_censo(p_paciente jsonb, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hoy date := public.hoy_colombia();
  v_cedula text;
  v_nombre text;
  v_busqueda text;
  v_piso text;
  v_cama text;
  v_otra bigint;
  v_estancia bigint;
  v_candidato bigint;
  v_entrevista bigint;
  v_resultado jsonb;
begin
  -- Corre con permisos de dueño: esta revisión es la que deja afuera a quien no debe entrar.
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  if jsonb_typeof(p_paciente) is distinct from 'object' or jsonb_typeof(p_datos) is distinct from 'object' then
    raise exception 'Datos de la entrevista no válidos' using errcode = '22023';
  end if;

  v_cedula := public.texto_limpio(p_paciente ->> 'cedula');
  v_nombre := public.texto_limpio(p_paciente ->> 'nombre');
  v_busqueda := coalesce(public.texto_limpio(p_paciente ->> 'nombre_busqueda'), '');
  v_piso := public.texto_limpio(p_paciente ->> 'piso');
  v_cama := public.texto_limpio(p_paciente ->> 'cama');
  if v_cedula is null or v_cedula !~ '^[A-Za-z0-9]{1,20}$' or v_nombre is null or v_piso is null or v_cama is null then
    raise exception 'Datos del paciente no válidos' using errcode = '22023';
  end if;

  -- Dos «Nueva entrevista» de la misma cédula a la vez se hacen en fila.
  perform pg_advisory_xact_lock(hashtext('entrevista sin censo ' || v_cedula));

  select i.id into v_otra
  from public.entrevistas i
  join public.estancias e on e.id = i.estancia_id
  where e.cedula = v_cedula and i.estado = 'pendiente'
  order by i.id desc
  limit 1;
  if v_otra is not null then
    return jsonb_build_object('resultado', 'pendiente', 'id', v_otra);
  end if;

  insert into public.estancias (cedula, fecha_ingreso, nombre, nombre_busqueda)
  values (v_cedula, v_hoy, v_nombre, v_busqueda)
  on conflict (cedula, fecha_ingreso) do nothing
  returning id into v_estancia;
  if v_estancia is null then
    select id into v_estancia from public.estancias where cedula = v_cedula and fecha_ingreso = v_hoy;
  end if;

  -- Ya lo entrevistaron (o salió) hoy: no se hace otra.
  select id into v_otra from public.entrevistas where estancia_id = v_estancia;
  if v_otra is not null then
    return jsonb_build_object('resultado', 'ya_tiene', 'id', v_otra);
  end if;

  insert into public.candidatos (censo_id, estancia_id, piso, cama, dias, orden)
  values (null, v_estancia, v_piso, v_cama, 0, 1)
  returning id into v_candidato;
  -- El guardia pone quién y cuándo, y el historial anota el verde.
  update public.candidatos set decision = 'entrevistar' where id = v_candidato;

  insert into public.entrevistas (estancia_id, candidato_id)
  values (v_estancia, v_candidato)
  returning id into v_entrevista;

  v_resultado := public.guardar_entrevista(v_entrevista, p_datos);
  if v_resultado ->> 'resultado' is distinct from 'ok' then
    raise exception 'No se pudo guardar la entrevista nueva' using errcode = 'check_violation';
  end if;

  insert into public.historial (accion, por, candidato_id, entrevista_id)
  values ('sin_censo', (select auth.uid()), v_candidato, v_entrevista);

  return jsonb_build_object('resultado', 'ok', 'id', v_entrevista);
end;
$$;
revoke execute on function public.guardar_entrevista_sin_censo(jsonb, jsonb) from public, anon;
grant execute on function public.guardar_entrevista_sin_censo(jsonb, jsonb) to authenticated;

-- Corregir una entrevista sin censo: además de sus datos, los 4 del paciente, que se escribieron a mano.
create or replace function public.corregir_entrevista_sin_censo(p_id bigint, p_paciente jsonb, p_datos jsonb, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cedula text;
  v_nombre text;
  v_busqueda text;
  v_piso text;
  v_cama text;
  v_candidato bigint;
  v_estancia bigint;
  v_censo bigint;
  v_estado text;
  v_version integer;
  v_entrevistado_en timestamptz;
  v_ultimo_por uuid;
  v_antes record;
  v_campos jsonb;
  v_resultado jsonb;
begin
  -- Corre con permisos de dueño: esta revisión es la que deja afuera a quien no debe entrar.
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  if jsonb_typeof(p_paciente) is distinct from 'object' or jsonb_typeof(p_datos) is distinct from 'object' then
    raise exception 'Datos de la entrevista no válidos' using errcode = '22023';
  end if;

  v_cedula := public.texto_limpio(p_paciente ->> 'cedula');
  v_nombre := public.texto_limpio(p_paciente ->> 'nombre');
  v_busqueda := coalesce(public.texto_limpio(p_paciente ->> 'nombre_busqueda'), '');
  v_piso := public.texto_limpio(p_paciente ->> 'piso');
  v_cama := public.texto_limpio(p_paciente ->> 'cama');
  if v_cedula is null or v_cedula !~ '^[A-Za-z0-9]{1,20}$' or v_nombre is null or v_piso is null or v_cama is null then
    raise exception 'Datos del paciente no válidos' using errcode = '22023';
  end if;

  -- Dos correcciones a la vez se hacen en fila.
  select i.candidato_id, i.estancia_id, c.censo_id, i.estado, i.version, i.entrevistado_en,
         coalesce(i.corregido_por, i.entrevistado_por)
  into v_candidato, v_estancia, v_censo, v_estado, v_version, v_entrevistado_en, v_ultimo_por
  from public.entrevistas i
  join public.candidatos c on c.id = i.candidato_id
  where i.id = p_id
  for update of i;
  if not found then
    return jsonb_build_object('resultado', 'no_existe');
  end if;
  if v_censo is not null then
    raise exception 'Esta entrevista es de un censo: sus datos del paciente no se cambian' using errcode = '42501';
  end if;
  if v_estado <> 'entrevistado' then
    return jsonb_build_object('resultado', 'no_entrevistado');
  end if;

  select e.cedula, e.nombre, c.piso, c.cama into v_antes
  from public.estancias e join public.candidatos c on c.id = v_candidato
  where e.id = v_estancia;
  select coalesce(jsonb_agg(x.campo order by x.orden), '[]'::jsonb) into v_campos
  from (values
    (1, 'servicio', v_antes.piso is distinct from v_piso),
    (2, 'cama', v_antes.cama is distinct from v_cama),
    (3, 'nombre', v_antes.nombre is distinct from v_nombre),
    (4, 'cedula', v_antes.cedula is distinct from v_cedula)
  ) as x(orden, campo, cambio)
  where x.cambio;

  -- Sin cambios en el paciente, es una corrección como cualquier otra.
  if jsonb_array_length(v_campos) = 0 then
    return public.corregir_entrevista(p_id, p_datos, p_version);
  end if;

  if not public.se_puede_corregir(v_entrevistado_en) then
    return jsonb_build_object('resultado', 'vencido');
  end if;
  if v_version is distinct from p_version then
    return jsonb_build_object('resultado', 'ya_corregida',
      'por', (select nombre from public.perfiles where id = v_ultimo_por));
  end if;
  if v_antes.cedula is distinct from v_cedula and exists (
       select 1 from public.estancias o
       where o.cedula = v_cedula and o.id <> v_estancia
         and o.fecha_ingreso = (select fecha_ingreso from public.estancias where id = v_estancia)) then
    return jsonb_build_object('resultado', 'cedula_en_uso');
  end if;

  v_resultado := public.corregir_entrevista(p_id, p_datos, p_version);
  if v_resultado ->> 'resultado' is distinct from 'ok' then
    return v_resultado;
  end if;

  perform set_config('entrevistas.corrigiendo_paciente', 'si', true);
  update public.estancias set cedula = v_cedula, nombre = v_nombre, nombre_busqueda = v_busqueda where id = v_estancia;
  update public.candidatos set piso = v_piso, cama = v_cama where id = v_candidato;
  perform set_config('entrevistas.corrigiendo_paciente', '', true);
  -- La versión sube aunque solo cambie el paciente: así otra corrección abierta antes no lo pisa.
  update public.entrevistas set version = version where id = p_id;

  insert into public.historial (accion, por, en, candidato_id, entrevista_id, detalle)
  values ('corregir', (select auth.uid()), now(), v_candidato, p_id, jsonb_build_object('campos', v_campos));

  return v_resultado;
end;
$$;
revoke execute on function public.corregir_entrevista_sin_censo(bigint, jsonb, jsonb, integer) from public, anon;
grant execute on function public.corregir_entrevista_sin_censo(bigint, jsonb, jsonb, integer) to authenticated;

create or replace function public.buscar_entrevistas(p_texto text, p_cedula text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_filas jsonb;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  if char_length(coalesce(p_texto, '')) < 3 or char_length(p_texto) > 100
     or char_length(coalesce(p_cedula, '')) > 100 then
    raise exception 'Búsqueda no válida' using errcode = '22023';
  end if;

  -- 51 para saber si hay más de 50. Una sin censo cuenta desde el día en que se hizo.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'estado', r.estado, 'nombre', r.nombre, 'cedula', r.cedula,
           'piso', r.piso, 'cama', r.cama, 'censo_fecha', r.censo_fecha, 'sin_censo', r.sin_censo
         ) order by r.fecha desc, r.id desc), '[]'::jsonb)
    into v_filas
  from (
    select i.id, i.estado, e.nombre, e.cedula,
           coalesce(i.piso_actual, c.piso) as piso, coalesce(i.cama_actual, c.cama) as cama,
           z.fecha as censo_fecha, c.censo_id is null as sin_censo, coalesce(z.fecha, e.fecha_ingreso) as fecha
    from public.entrevistas i
    join public.candidatos c on c.id = i.candidato_id
    left join public.censos z on z.id = c.censo_id
    join public.estancias e on e.id = i.estancia_id
    -- Basta 1 carácter de cédula: lo escrito ya tiene 3 ("1.2" busca las que empiezan por 12).
    where (char_length(p_cedula) >= 1 and starts_with(e.cedula, p_cedula))
       or strpos(e.nombre_busqueda, p_texto) > 0
    order by coalesce(z.fecha, e.fecha_ingreso) desc, i.id desc
    limit 51
  ) r;

  return jsonb_build_object(
    'filas', coalesce((select jsonb_agg(f order by n) from jsonb_array_elements(v_filas) with ordinality as x(f, n) where n <= 50), '[]'::jsonb),
    'hay_mas', jsonb_array_length(v_filas) > 50
  );
end;
$$;
revoke execute on function public.buscar_entrevistas(text, text) from public, anon;
grant execute on function public.buscar_entrevistas(text, text) to authenticated;
