-- =====================================================================
-- Entrevistas · 13 · Corregir una entrevista guardada (HU-11, enmienda 9, tanda 11)
-- Historial: decimotercer paso, se aplica DESPUÉS de 12-proteger-el-pedido-de-rojo.sql.
-- Para una base NUEVA no se usa este archivo: se pega database/global.sql (CL-11).
--
-- 1. El historial gana la acción "corregir" (RN-14): con los NOMBRES de los campos que cambiaron,
--    nunca sus datos (CL-02).
-- 2. se_puede_corregir: hasta 3 días después de hecha la entrevista (enmienda 9). Corregirla no
--    reinicia el plazo: se cuenta desde entrevistado_en, que no cambia.
-- 3. corregir_entrevista: la única puerta para corregir (las cuentas no tienen UPDATE en
--    entrevistas desde el 10). El guardia ya pone "corregida por" y cuándo (RN-08).
-- 4. Lo que leen las pantallas: ver_entrevista (quién la hizo y la corrigió, la versión y si se
--    puede corregir) y entrevistas_del_dia (si cada Entrevistado se puede corregir).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. La acción "corregir" en el historial. La regla de la columna se reemplaza por una con nombre.
-- ---------------------------------------------------------------------
alter table public.historial drop constraint historial_accion_check;
alter table public.historial add constraint historial_accion_check check (accion in ('verde', 'rojo', 'salio', 'deshacer_salio', 'pedir_rojo', 'confirmar_rojo', 'cancelar_rojo', 'retirar_rojo', 'rojo_vencido', 'pedido_sin_efecto', 'corregir'));

-- RN-14 · Cada Salió, Deshacer y corrección quedan en el historial. Deshacer guarda quién había
-- marcado Salió; corregir, qué campos cambiaron (solo sus nombres).
-- Quién y cuándo salen de la sesión y del reloj de la base, no de la fila: así la llave del servidor
-- (que no tiene sesión) no puede anotar una acción a nombre de otra persona ni con otra hora, y si
-- cambia los datos de una hecha igual queda la fila, sin persona (PYA tanda 11).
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


-- ---------------------------------------------------------------------
-- 2. Enmienda 9 · Una entrevista se puede corregir hasta 3 días después de hecha.
-- ---------------------------------------------------------------------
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


-- ---------------------------------------------------------------------
-- 3. HU-11.1 · Corregir: una Entrevistado, dentro del plazo, si nadie la corrigió mientras tanto.
--    p_version: la que tenía la pantalla al abrirse. Devuelve también el día en que se hizo (para
--    volver a "Entrevistados" de ese día).
-- ---------------------------------------------------------------------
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
  -- Corre con permisos de dueño: esta revisión es la que deja afuera a quien no debe entrar.
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  if jsonb_typeof(p_datos) is distinct from 'object' then
    raise exception 'Datos de la entrevista no válidos' using errcode = '22023';
  end if;

  -- Los datos como quedarían guardados (igual que guardar_entrevista).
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

  -- Se aparta la entrevista: dos correcciones a la vez se hacen en fila (CB-17).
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
  -- CB-24 · El mismo guardado otra vez, o sin cambios: no hay nada que corregir.
  if v_igual then
    return jsonb_build_object('resultado', 'ok', 'dia', (v_entrevistado_en at time zone 'America/Bogota')::date);
  end if;
  -- Enmienda 9 · Pasados 3 días desde que se hizo, ya no se corrige.
  if not public.se_puede_corregir(v_entrevistado_en) then
    return jsonb_build_object('resultado', 'vencido');
  end if;
  -- CB-17 · Otra persona la corrigió mientras tanto: gana la primera y no se pisa nada.
  if v_version is distinct from p_version then
    return jsonb_build_object('resultado', 'ya_corregida',
      'por', (select nombre from public.perfiles where id = v_ultimo_por));
  end if;
  if v_fecha > public.hoy_colombia() then
    raise exception 'La fecha del accidente es posterior a hoy' using errcode = '22023';
  end if;

  -- El guardia pone "corregida por" y cuándo (RN-08); otro guardia lo anota en el historial.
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


-- ---------------------------------------------------------------------
-- 4. Lo que leen las pantallas.
-- ---------------------------------------------------------------------

-- 4.1 Las entrevistas por estado (HU-08): igual que en 11, y cada Entrevistado dice si se puede corregir.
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

  -- El día elegido va de las 00:00 a las 24:00 de Colombia (RNF-15).
  v_dia := coalesce(p_fecha, v_hoy);
  v_desde := v_dia::timestamp at time zone 'America/Bogota';
  v_hasta := (v_dia + 1)::timestamp at time zone 'America/Bogota';

  return jsonb_build_object(
    'hoy', v_hoy,
    'dia', v_dia,

    -- Los días con censo, del más nuevo al más viejo: para "Desde el" (HU-08.2) y el aviso de HU-08.4.
    'dias_censo', coalesce((
      select jsonb_agg(d.fecha order by d.fecha desc)
      from (select fecha from public.censos order by fecha desc limit 60) d
    ), '[]'::jsonb),

    -- HU-08.3 · Los días del selector: hoy y los días en que se hizo o se marcó algo.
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

    -- HU-08.2 · Todas las pendientes. La cama y el servicio son los del último censo si ya se
    -- conocen (HU-12) y, si no, los del censo donde se decidió. Van primero las más viejas.
    'pendientes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha,
        -- RN-13 · Quién la está haciendo: solo si es OTRA persona y no pasaron 15 minutos.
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

    -- HU-08.3 · Las que se hicieron ese día, cada una con su censo (RN-05), y si todavía se pueden
    -- corregir (HU-11.1, enmienda 9).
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

    -- HU-08.3 · Las que se marcaron "Salió" ese día, cada una con su censo, y si se puede deshacer (HU-10.2).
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

-- 4.2 El formulario (HU-09.1, 09.9, HU-11): igual que en 11, más quién la hizo y quién la corrigió
--     (HU-11.2), la versión (para CB-17 al corregir) y si todavía se puede corregir (enmienda 9).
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
