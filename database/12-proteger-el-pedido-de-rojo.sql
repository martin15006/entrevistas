-- =====================================================================
-- Entrevistas · 12 · Proteger el pedido de rojo (PYA tanda 10 y decisiones de Martín, 2026-11-17)
-- Historial: duodécimo paso, se aplica DESPUÉS de 11-pedir-el-rojo-salio-e-historial.sql.
-- Para una base NUEVA no se usa este archivo: se pega database/global.sql (CL-11).
--
-- 1. Nadie se salta el permiso de quien está haciendo la entrevista (HU-06.6, 06.7):
--    - "Abrir igual" guarda a quién se le quitó: mientras su "En curso" siga vigente, el rojo se le
--      sigue pidiendo a esa persona (en_curso_previo_por / en_curso_previo_desde).
--    - Mientras otra persona la está haciendo, solo ella marca "Salió" (Martín, 2026-11-17).
--    - Si esa persona canceló el pedido, quien lo pidió no lo vuelve a pedir en los 15 minutos
--      siguientes (Martín, 2026-11-17).
-- 2. Un "Salió" de hace más de 3 días tampoco se cambia en Revisión (Martín, 2026-11-17): así
--    queda bloqueado de verdad (antes, rojo y después verde lo devolvían a Pendientes).
-- 3. El rojo de un pedido sale a nombre de quien lo pidió SOLO si de verdad hay un pedido pendiente
--    suyo, y si venció, con la hora del vencimiento (también en el historial). Si su cuenta ya no
--    está activa, el pedido no sigue. Cada pedido que no siguió guarda por qué (motivo).
-- 4. Siempre se aparta en el mismo orden: el paciente, el pedido de rojo y la entrevista. Las
--    funciones que cambian algo ya no aplican los vencidos de todos (eso lo hace el servidor antes
--    de mostrar una pantalla): solo el de su entrevista. Así dos personas a la vez no se traban.
-- 5. El historial tampoco se vacía (truncate) y la llave del servidor ya no lo escribe.
-- 6. limpiar_pruebas borra el historial y los pedidos solo de los pacientes de prueba; si una cuenta
--    de prueba dejó algo en un paciente de verdad, no borra nada y avisa.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Columnas nuevas.
-- ---------------------------------------------------------------------
-- HU-09.9 · A quién se le quitó la entrevista con "Abrir igual", y desde cuándo la estaba haciendo.
alter table public.entrevistas add column en_curso_previo_por uuid references public.perfiles (id);
alter table public.entrevistas add column en_curso_previo_desde timestamptz;
alter table public.entrevistas add constraint entrevistas_previo_completo check ((en_curso_previo_por is null) = (en_curso_previo_desde is null));

-- HU-06.7 · Por qué un pedido no siguió (estado sin_efecto).
alter table public.pedidos_rojo add column motivo text check (motivo in ('rojo', 'guardada', 'salio', 'cambio', 'cuenta_inactiva'));

-- Quién está haciendo la entrevista, si es OTRA persona: quien la tiene "En curso" o, si se la
-- quitaron con "Abrir igual", quien la tenía antes. Las dos, solo mientras su "En curso" siga vigente.
create or replace function public.otra_persona_en_curso(p_por uuid, p_desde timestamptz, p_previo_por uuid, p_previo_desde timestamptz, p_yo uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select case
    when p_por is not null and p_por is distinct from p_yo and public.en_curso_vigente(p_desde) then p_por
    when p_previo_por is not null and p_previo_por is distinct from p_yo and public.en_curso_vigente(p_previo_desde) then p_previo_por
  end
$$;
revoke execute on function public.otra_persona_en_curso(uuid, timestamptz, uuid, timestamptz, uuid) from public, anon;
grant execute on function public.otra_persona_en_curso(uuid, timestamptz, uuid, timestamptz, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 2. Guardias.
-- ---------------------------------------------------------------------

-- El guardia de entrevistas: igual que en 10, más las columnas de "Abrir igual" (nacen vacías y se
-- vacían cuando cambia el estado, como "En curso").
create or replace function public.proteger_entrevista()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  yo uuid := (select auth.uid()); -- null cuando es el servidor con la llave secreta
begin
  if tg_op = 'DELETE' then
    if old.estado = 'entrevistado'
       and coalesce(current_setting('entrevistas.limpiando_pruebas', true), '') <> 'si' then
      raise exception 'Una entrevista hecha no se borra' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.estado = 'entrevistado' and new.estado <> 'entrevistado' then
    raise exception 'Una entrevista hecha no vuelve atrás' using errcode = 'check_violation';
  end if;

  if tg_op = 'UPDATE' then new.version := old.version + 1; end if;

  if yo is null then return new; end if;

  if tg_op = 'INSERT' then
    new.estado := 'pendiente';
    new.creado_por := yo;              new.creado_en := now();
    new.entrevistado_por := null;      new.entrevistado_en := null;
    new.corregido_por := null;         new.corregido_en := null;
    new.salio_por := null;             new.salio_en := null;
    new.en_curso_por := null;          new.en_curso_desde := null;
    new.en_curso_previo_por := null;   new.en_curso_previo_desde := null;
    new.version := 1;
    return new;
  end if;

  new.estancia_id := old.estancia_id;
  new.candidato_id := old.candidato_id;
  new.creado_por := old.creado_por;
  new.creado_en := old.creado_en;

  if new.estado = 'entrevistado' and old.estado <> 'entrevistado' then
    new.entrevistado_por := yo; new.entrevistado_en := now();
  else
    new.entrevistado_por := old.entrevistado_por; new.entrevistado_en := old.entrevistado_en;
  end if;

  if old.estado = 'entrevistado' and (
       new.edad, new.fecha_accidente, new.hora_accidente, new.lugar, new.direccion, new.telefono,
       new.tipo_declaracion, new.relato, new.placa, new.placa_no_sabe
     ) is distinct from (
       old.edad, old.fecha_accidente, old.hora_accidente, old.lugar, old.direccion, old.telefono,
       old.tipo_declaracion, old.relato, old.placa, old.placa_no_sabe
     ) then
    new.corregido_por := yo; new.corregido_en := now();
  else
    new.corregido_por := old.corregido_por; new.corregido_en := old.corregido_en;
  end if;

  if new.estado = 'salio' and old.estado <> 'salio' then
    new.salio_por := yo; new.salio_en := now();
  elsif new.estado <> 'salio' then
    new.salio_por := null; new.salio_en := null;
  else
    new.salio_por := old.salio_por; new.salio_en := old.salio_en;
  end if;

  if new.en_curso_por is distinct from old.en_curso_por or new.en_curso_desde is distinct from old.en_curso_desde then
    if new.en_curso_por is null then
      new.en_curso_desde := null;
    else
      new.en_curso_por := yo; new.en_curso_desde := now();
    end if;
  end if;

  -- RN-13 · Al guardarse o marcarse "Salió", ya nadie la está haciendo (PYA tanda 8 y 10).
  if new.estado is distinct from old.estado then
    new.en_curso_por := null; new.en_curso_desde := null;
    new.en_curso_previo_por := null; new.en_curso_previo_desde := null;
  end if;

  return new;
end;
$$;

-- El guardia de candidatos: el rojo de un pedido (HU-06.7) queda a nombre de quien lo pidió y, si
-- venció, con la hora del vencimiento. Solo lo pide aplicar_pedido_rojo, y solo cuenta si de verdad
-- hay un pedido pendiente de esa persona para este paciente (PYA tanda 10).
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

  -- Se puede cambiar de color (RN-07), pero una decisión no vuelve a quedar sin decidir (RN-08).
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

-- RN-14 · Cada decisión queda en el historial con quién decidió y a qué hora (la del vencimiento,
-- si fue un pedido que nadie respondió).
create or replace function public.anotar_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.decision is distinct from old.decision and new.decision is not null then
    insert into public.historial (accion, por, en, candidato_id, entrevista_id, detalle)
    values (case new.decision when 'entrevistar' then 'verde' else 'rojo' end, new.decidido_por, new.decidido_en, new.id,
            (select i.id from public.entrevistas i where i.estancia_id = new.estancia_id and i.candidato_id = new.id),
            jsonb_build_object('antes', old.decision));
  end if;
  return null;
end;
$$;

-- RN-14 · El historial tampoco se vacía de una vez (truncate no pasa por el guardia de cada fila).
create trigger proteger_historial_vaciar
  before truncate on public.historial
  for each statement execute function public.proteger_historial();

-- Lo escriben solo las funciones de la base: ni la llave del servidor lo cambia (PYA tanda 10).
revoke insert, update, delete, truncate, references, trigger on public.historial from service_role;


-- ---------------------------------------------------------------------
-- 3. El pedido de rojo por dentro.
-- ---------------------------------------------------------------------

-- 3.1 Interna · Los pedidos pendientes de una entrevista ya no siguen, y se guarda por qué.
create or replace function public.anular_pedidos(p_entrevista bigint, p_por uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with sin_efecto as (
    update public.pedidos_rojo set estado = 'sin_efecto', respondido_en = now(), motivo = p_motivo
    where entrevista_id = p_entrevista and estado = 'pendiente'
    returning id, candidato_id
  )
  insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
  select 'pedido_sin_efecto', p_por, s.candidato_id, p_entrevista, jsonb_build_object('pedido', s.id, 'motivo', p_motivo)
  from sin_efecto s;
end;
$$;
revoke execute on function public.anular_pedidos(bigint, uuid, text) from public, anon, authenticated, service_role;

-- 3.2 Interna · Aplica un pedido: pasa a rojo a nombre de quien lo pidió (RN-07 borra la Pendiente).
--     p_estado 'confirmado' (lo confirmó p_por) o 'vencido' (nadie respondió: p_por es null).
create or replace function public.aplicar_pedido_rojo(p_pedido bigint, p_estado text, p_por uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.pedidos_rojo%rowtype;
  v_estado_entrevista text;
  v_en timestamptz;
begin
  -- Primero el pedido y después la entrevista: siempre en ese orden, para que nadie se trabe.
  select * into v from public.pedidos_rojo where id = p_pedido for update;
  if not found then return 'no_existe'; end if;
  if v.estado <> 'pendiente' then return v.estado; end if;

  select i.estado into v_estado_entrevista
  from public.entrevistas i where i.id = v.entrevista_id and i.candidato_id = v.candidato_id
  for update;
  if v_estado_entrevista is distinct from 'pendiente' then
    perform public.anular_pedidos(v.entrevista_id, p_por, 'cambio');
    return 'sin_efecto';
  end if;
  -- Si a quien lo pidió le desactivaron la cuenta, su pedido no sigue (PYA tanda 10).
  if not exists (select 1 from public.perfiles where id = v.pedido_por and activo) then
    perform public.anular_pedidos(v.entrevista_id, p_por, 'cuenta_inactiva');
    return 'sin_efecto';
  end if;

  v_en := case when p_estado = 'vencido' then v.vence_en else now() end;
  perform set_config('entrevistas.decide_por', v.pedido_por::text, true);
  perform set_config('entrevistas.decide_en', v_en::text, true);
  update public.candidatos set decision = 'no_entrevistar' where id = v.candidato_id;
  perform set_config('entrevistas.decide_por', '', true);
  perform set_config('entrevistas.decide_en', '', true);
  delete from public.entrevistas where id = v.entrevista_id;

  update public.pedidos_rojo set estado = p_estado, respondido_por = p_por, respondido_en = v_en where id = p_pedido;
  insert into public.historial (accion, por, en, candidato_id, entrevista_id, detalle)
  values (case p_estado when 'confirmado' then 'confirmar_rojo' else 'rojo_vencido' end, p_por, v_en,
          v.candidato_id, v.entrevista_id, jsonb_build_object('pedido', p_pedido, 'pedido_por', v.pedido_por));
  return p_estado;
end;
$$;
revoke execute on function public.aplicar_pedido_rojo(bigint, text, uuid) from public, anon, authenticated, service_role;

-- 3.3 Interna · Si el pedido pendiente de UNA entrevista ya pasó sus 3 minutos, pasa a rojo ahora.
--     La llaman las funciones que cambian algo, antes de apartar la entrevista (el orden de siempre).
create or replace function public.resolver_pedido_de(p_entrevista bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  select id into v_id from public.pedidos_rojo
  where entrevista_id = p_entrevista and estado = 'pendiente' and vence_en <= now()
  for update;
  if v_id is not null then
    perform public.aplicar_pedido_rojo(v_id, 'vencido', null);
  end if;
end;
$$;
revoke execute on function public.resolver_pedido_de(bigint) from public, anon, authenticated, service_role;

-- 3.4 HU-06.7 · La persona que está haciendo la entrevista confirma o cancela el pedido.
create or replace function public.responder_pedido_rojo(p_pedido bigint, p_confirmar boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v public.pedidos_rojo%rowtype;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  select * into v from public.pedidos_rojo where id = p_pedido for update;
  if not found then return jsonb_build_object('resultado', 'no_existe'); end if;
  if v.para is distinct from v_yo then return jsonb_build_object('resultado', 'no_es_tuyo'); end if;
  if v.estado <> 'pendiente' then return jsonb_build_object('resultado', v.estado); end if;
  -- Ya pasaron los 3 minutos: pasó a rojo, se responda lo que se responda.
  if v.vence_en <= now() then
    return jsonb_build_object('resultado', public.aplicar_pedido_rojo(p_pedido, 'vencido', null));
  end if;

  if coalesce(p_confirmar, false) then
    return jsonb_build_object('resultado', public.aplicar_pedido_rojo(p_pedido, 'confirmado', v_yo));
  end if;

  update public.pedidos_rojo set estado = 'cancelado', respondido_por = v_yo, respondido_en = now() where id = p_pedido;
  insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
  values ('cancelar_rojo', v_yo, v.candidato_id, v.entrevista_id, jsonb_build_object('pedido', p_pedido, 'pedido_por', v.pedido_por));
  return jsonb_build_object('resultado', 'cancelado');
end;
$$;
revoke execute on function public.responder_pedido_rojo(bigint, boolean) from public, anon;
grant execute on function public.responder_pedido_rojo(bigint, boolean) to authenticated;

-- 3.5 HU-06.7 · Quien pidió el rojo lo puede retirar mientras espera.
create or replace function public.retirar_pedido_rojo(p_pedido bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v public.pedidos_rojo%rowtype;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  select * into v from public.pedidos_rojo where id = p_pedido for update;
  if not found then return jsonb_build_object('resultado', 'no_existe'); end if;
  if v.pedido_por is distinct from v_yo then return jsonb_build_object('resultado', 'no_es_tuyo'); end if;
  if v.estado <> 'pendiente' then return jsonb_build_object('resultado', v.estado); end if;
  -- Ya pasaron los 3 minutos: llegó tarde, el pedido ya pasó a rojo.
  if v.vence_en <= now() then
    return jsonb_build_object('resultado', public.aplicar_pedido_rojo(p_pedido, 'vencido', null));
  end if;

  update public.pedidos_rojo set estado = 'retirado', respondido_por = v_yo, respondido_en = now() where id = p_pedido;
  insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
  values ('retirar_rojo', v_yo, v.candidato_id, v.entrevista_id, jsonb_build_object('pedido', p_pedido, 'para', v.para));
  return jsonb_build_object('resultado', 'retirado');
end;
$$;
revoke execute on function public.retirar_pedido_rojo(bigint) from public, anon;
grant execute on function public.retirar_pedido_rojo(bigint) to authenticated;

-- 3.6 Cómo va un pedido (para la pantalla de quien lo pidió), con el motivo si no siguió. Solo lee.
create or replace function public.pedido_rojo(p_pedido bigint)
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
    'id', p.id, 'estado', p.estado, 'motivo', p.motivo, 'vence_en', p.vence_en, 'entrevista_id', p.entrevista_id,
    'pedido_por', pp.nombre, 'para', pa.nombre, 'respondido_por', pr.nombre, 'paciente', e.nombre,
    'mio', p.pedido_por = v_yo, 'para_mi', p.para = v_yo
  ) into v_resultado
  from public.pedidos_rojo p
  join public.candidatos c on c.id = p.candidato_id
  join public.estancias e on e.id = c.estancia_id
  left join public.perfiles pp on pp.id = p.pedido_por
  left join public.perfiles pa on pa.id = p.para
  left join public.perfiles pr on pr.id = p.respondido_por
  where p.id = p_pedido;

  return v_resultado;
end;
$$;
revoke execute on function public.pedido_rojo(bigint) from public, anon;
grant execute on function public.pedido_rojo(bigint) to authenticated;


-- ---------------------------------------------------------------------
-- 4. decidir_candidato: el orden de siempre, la otra persona, los 3 días y no insistir.
-- ---------------------------------------------------------------------
create or replace function public.decidir_candidato(p_candidato bigint, p_decision text, p_desde text default null, p_desde_en timestamptz default null, p_pedir boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v_estancia bigint;
  v_fecha date;
  v_decision text;
  v_por uuid;
  v_en timestamptz;
  v_entrevista bigint;
  v_entrevista_de bigint;
  v_estado text;
  v_salio_en timestamptz;
  v_en_curso_por uuid;
  v_en_curso_desde timestamptz;
  v_previo_por uuid;
  v_previo_desde timestamptz;
  v_otra uuid;
  v_otro_por uuid;
  v_pedido bigint;
  v_pedido_por uuid;
  v_pedido_para uuid;
  v_vence timestamptz;
begin
  -- Corre con permisos de dueño: esta revisión es la que deja afuera a quien no debe entrar.
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('entrevistar', 'no_entrevistar')
     or (p_desde is not null and p_desde not in ('entrevistar', 'no_entrevistar')) then
    raise exception 'Decisión no válida' using errcode = '22023';
  end if;
  -- Lo que se decide aquí queda a nombre de quien decide (solo un pedido sale a nombre de otra persona).
  perform set_config('entrevistas.decide_por', '', true);
  perform set_config('entrevistas.decide_en', '', true);

  select c.estancia_id, z.fecha into v_estancia, v_fecha
  from public.candidatos c
  join public.censos z on z.id = c.censo_id
  where c.id = p_candidato;
  if v_estancia is null then
    return jsonb_build_object('resultado', 'no_existe');
  end if;

  -- CB-16 · Las decisiones sobre un mismo paciente (en cualquier censo) se hacen en fila. Siempre en
  -- este orden: el paciente, el pedido de rojo y la entrevista (PYA tanda 10: así nadie se traba).
  perform 1 from public.estancias where id = v_estancia for update;
  if not found then
    raise exception 'No se pudo apartar al paciente' using errcode = '55P03';
  end if;

  select id into v_entrevista from public.entrevistas where estancia_id = v_estancia;
  if v_entrevista is not null then
    -- HU-06.7 · Si su pedido de rojo ya pasó los 3 minutos, pasa ahora, antes de mirar nada.
    perform public.resolver_pedido_de(v_entrevista);
    select p.id, p.pedido_por, p.para, p.vence_en into v_pedido, v_pedido_por, v_pedido_para, v_vence
    from public.pedidos_rojo p where p.entrevista_id = v_entrevista and p.estado = 'pendiente'
    for update;
  end if;
  -- La entrevista también se aparta: así nadie la marca hecha mientras se decide.
  select id, candidato_id, estado, salio_en, en_curso_por, en_curso_desde, en_curso_previo_por, en_curso_previo_desde
  into v_entrevista, v_entrevista_de, v_estado, v_salio_en, v_en_curso_por, v_en_curso_desde, v_previo_por, v_previo_desde
  from public.entrevistas where estancia_id = v_estancia
  for update;

  select decision, decidido_por, decidido_en into v_decision, v_por, v_en
  from public.candidatos where id = p_candidato;

  -- Ya se decidió en otro censo (RN-03, o uno posterior): se cambia allá, no aquí.
  if v_entrevista is not null and v_entrevista_de <> p_candidato then
    select decidido_por into v_otro_por from public.candidatos where id = v_entrevista_de;
    return jsonb_build_object('resultado', 'ya_revisado',
      'por', (select nombre from public.perfiles where id = v_otro_por));
  end if;
  select d.decidido_por into v_otro_por
  from public.candidatos d
  join public.censos z on z.id = d.censo_id
  where d.estancia_id = v_estancia and d.decision is not null and z.fecha > v_fecha
  order by z.fecha desc
  limit 1;
  if v_otro_por is not null then
    return jsonb_build_object('resultado', 'ya_revisado',
      'por', (select nombre from public.perfiles where id = v_otro_por));
  end if;

  -- La pantalla mostraba otra cosa: alguien decidió un momento antes (HU-06.5, CB-16). Al cambiar
  -- una decisión se compara también su hora: A→B→A deja el mismo color, pero no la misma decisión.
  if v_decision is distinct from p_desde
     or (p_desde is not null and v_en is distinct from p_desde_en) then
    if v_decision = p_decision and v_por = v_yo then
      return jsonb_build_object('resultado', 'ok'); -- CB-24: el mismo toque llegó dos veces
    end if;
    return jsonb_build_object('resultado', 'ya_revisado',
      'por', (select nombre from public.perfiles where id = v_por));
  end if;
  if v_decision = p_decision then
    return jsonb_build_object('resultado', 'ok'); -- ya estaba así: nada que cambiar
  end if;

  -- RN-07 · CB-11 · Con la entrevista hecha, la decisión ya no cambia.
  if v_estado = 'entrevistado' then
    return jsonb_build_object('resultado', 'ya_entrevistado');
  end if;
  -- HU-10.2 · Un Salió de hace más de 3 días queda así: tampoco se cambia aquí (Martín, 2026-11-17).
  if v_estado = 'salio' and not public.se_puede_deshacer(v_salio_en) then
    return jsonb_build_object('resultado', 'salio_bloqueado');
  end if;

  -- HU-06.6 · HU-06.7 · El rojo sobre una Pendiente que OTRA persona está haciendo se le pide a ella
  -- (a quien la tiene "En curso" o, si se la quitaron con "Abrir igual", a quien la tenía).
  v_otra := public.otra_persona_en_curso(v_en_curso_por, v_en_curso_desde, v_previo_por, v_previo_desde, v_yo);
  if p_decision = 'no_entrevistar' and v_estado = 'pendiente' and v_otra is not null then
    if v_pedido is not null and v_pedido_por = v_yo then
      -- CB-24: ya lo había pedido yo.
      return jsonb_build_object('resultado', 'pedido', 'pedido', v_pedido, 'vence_en', v_vence,
        'para', (select nombre from public.perfiles where id = v_pedido_para));
    end if;
    if v_pedido is not null then
      return jsonb_build_object('resultado', 'pedido_pendiente', 'vence_en', v_vence,
        'por', (select nombre from public.perfiles where id = v_pedido_por));
    end if;
    -- Si esa persona ya dijo que no, no se le vuelve a pedir en los 15 minutos siguientes: así nadie
    -- insiste hasta que no alcance a responder (Martín, 2026-11-17).
    if exists (select 1 from public.pedidos_rojo p
               where p.entrevista_id = v_entrevista and p.pedido_por = v_yo and p.estado = 'cancelado'
                 and p.respondido_por = v_otra and public.en_curso_vigente(p.respondido_en)) then
      return jsonb_build_object('resultado', 'pedido_cancelado',
        'por', (select nombre from public.perfiles where id = v_otra));
    end if;
    if not coalesce(p_pedir, false) then
      return jsonb_build_object('resultado', 'en_curso',
        'por', (select nombre from public.perfiles where id = v_otra));
    end if;
    insert into public.pedidos_rojo (entrevista_id, candidato_id, pedido_por, para, vence_en)
    values (v_entrevista, p_candidato, v_yo, v_otra, now() + interval '3 minutes')
    returning id, vence_en into v_pedido, v_vence;
    insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
    values ('pedir_rojo', v_yo, p_candidato, v_entrevista, jsonb_build_object('pedido', v_pedido, 'para', v_otra));
    return jsonb_build_object('resultado', 'pedido', 'pedido', v_pedido, 'vence_en', v_vence,
      'para', (select nombre from public.perfiles where id = v_otra));
  end if;

  -- El guardia de candidatos pone quién y cuándo (RN-08); otro guardia lo anota en el historial.
  update public.candidatos set decision = p_decision where id = p_candidato;
  if p_decision = 'entrevistar' then
    -- RN-05 · Verde crea la entrevista Pendiente, ligada a este censo.
    insert into public.entrevistas (estancia_id, candidato_id, creado_por)
    values (v_estancia, p_candidato, v_yo);
  elsif v_entrevista is not null then
    -- RN-07 · De verde a rojo se borra la entrevista Pendiente o Salió (y su pedido, si había, no sigue).
    delete from public.entrevistas where id = v_entrevista;
    if not found then
      raise exception 'La entrevista cambió mientras se decidía' using errcode = '40001';
    end if;
    perform public.anular_pedidos(v_entrevista, v_yo, 'rojo');
  end if;

  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.decidir_candidato(bigint, text, text, timestamptz, boolean) from public, anon;
grant execute on function public.decidir_candidato(bigint, text, text, timestamptz, boolean) to authenticated;


-- ---------------------------------------------------------------------
-- 5. La revisión: "En curso" con la misma regla que el pedido, y los Salió que ya no se cambian.
-- ---------------------------------------------------------------------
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
    -- Los días para el selector (HU-05.1), del más nuevo al más viejo.
    'dias', coalesce((
      select jsonb_agg(d.fecha order by d.fecha desc)
      from (select fecha from public.censos order by fecha desc limit 60) d
    ), '[]'::jsonb),

    'censo', case when v_id is null then null
                  else jsonb_build_object('id', v_id, 'fecha', v_fecha) end,

    -- Los candidatos, en el orden de las filas del censo (RN-09).
    'candidatos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'piso', c.piso, 'cama', c.cama, 'dias', c.dias, 'orden', c.orden,
        'cedula', e.cedula, 'nombre', e.nombre,
        'por_revisar', public.por_revisar(c.estancia_id, v_fecha, c.decision),
        'decision', c.decision, 'decidido_por', pd.nombre, 'decidido_en', c.decidido_en,
        'entrevista_hecha', coalesce(i.candidato_id = c.id and i.estado = 'entrevistado', false),
        -- HU-10.2 · Salió hace más de 3 días: ya no se cambia (Martín, 2026-11-17).
        'salio_bloqueado', coalesce(i.candidato_id = c.id and i.estado = 'salio' and not public.se_puede_deshacer(i.salio_en), false),
        -- La decisión que manda y se tomó en OTRO censo: ahí es donde se cambia.
        'otra', case
          when i.id is not null and (c.decision is null or i.candidato_id <> c.id) then
            jsonb_build_object('decision', 'entrevistar', 'por', origen.nombre,
                               'en', origen.decidido_en, 'fecha', origen.fecha)
          when despues.fecha is not null then
            jsonb_build_object('decision', despues.decision, 'por', despues.nombre,
                               'en', despues.decidido_en, 'fecha', despues.fecha)
        end,
        -- HU-07 · El rojo más reciente de esta MISMA estancia en un censo ANTERIOR (RN-04),
        -- con la fecha de ese censo (Martín, 2026-11-12) y quién lo marcó.
        'rojo_anterior', case when rojo.fecha is not null
          then jsonb_build_object('fecha', rojo.fecha, 'por', rojo.nombre) end,
        -- HU-06.6 · Quién la está haciendo, si es OTRA persona (RN-13): la misma a quien se le pide el rojo.
        'en_curso', case when i.candidato_id = c.id and i.estado = 'pendiente' then (
                           select nombre from public.perfiles
                           where id = public.otra_persona_en_curso(i.en_curso_por, i.en_curso_desde, i.en_curso_previo_por, i.en_curso_previo_desde, v_yo)) end,
        -- HU-06.7 · El pedido de rojo que está esperando respuesta, si hay.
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

    -- HU-05.5 · Los censos ANTERIORES que todavía tienen pacientes por revisar.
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


-- ---------------------------------------------------------------------
-- 6. Abrir y soltar, con "Abrir igual" (HU-09.9).
-- ---------------------------------------------------------------------

-- 6.1 RN-13 · Al abrir una pendiente queda "En curso" a mi nombre. Si OTRA persona la está haciendo,
--     no se le quita sin "Abrir igual" (p_igual); y si se le quita, queda anotado a quién (PYA tanda 10).
create or replace function public.abrir_entrevista(p_id bigint, p_igual boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v_estado text;
  v_por uuid;
  v_desde timestamptz;
  v_previo_por uuid;
begin
  -- Corre con permisos de dueño: esta revisión es la que deja afuera a quien no debe entrar.
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  -- HU-06.7 · Si su pedido de rojo ya pasó los 3 minutos, pasa primero: entonces ya no hay qué abrir.
  perform public.resolver_pedido_de(p_id);

  select estado, en_curso_por, en_curso_desde, en_curso_previo_por into v_estado, v_por, v_desde, v_previo_por
  from public.entrevistas where id = p_id
  for update;
  if not found then
    return jsonb_build_object('resultado', 'no_existe');
  end if;
  if v_estado <> 'pendiente' then
    return jsonb_build_object('resultado', 'no_pendiente');
  end if;
  if not coalesce(p_igual, false) and v_por is distinct from v_yo and public.en_curso_vigente(v_desde) then
    return jsonb_build_object('resultado', 'en_curso',
      'por', (select nombre from public.perfiles where id = v_por));
  end if;

  if v_por is distinct from v_yo and public.en_curso_vigente(v_desde) then
    -- "Abrir igual": mientras el "En curso" de esa persona siga vigente, el rojo se le sigue pidiendo
    -- a ella y solo ella marca "Salió" (Martín, 2026-11-17).
    update public.entrevistas set en_curso_por = v_yo, en_curso_desde = now(),
      en_curso_previo_por = v_por, en_curso_previo_desde = v_desde
    where id = p_id;
  elsif v_previo_por = v_yo then
    -- Vuelve quien la tenía antes: ya no se le quitó a nadie.
    update public.entrevistas set en_curso_por = v_yo, en_curso_desde = now(),
      en_curso_previo_por = null, en_curso_previo_desde = null
    where id = p_id;
  else
    update public.entrevistas set en_curso_por = v_yo, en_curso_desde = now() where id = p_id;
  end if;
  return jsonb_build_object('resultado', 'ok', 'desde', now());
end;
$$;
revoke execute on function public.abrir_entrevista(bigint, boolean) from public, anon;
grant execute on function public.abrir_entrevista(bigint, boolean) to authenticated;

-- 6.2 RN-13 · Al salir del formulario se suelta MI apertura (p_desde). Si otra persona me la quitó
--     con "Abrir igual", también deja de contar que yo la estaba haciendo.
create or replace function public.soltar_entrevista(p_id bigint, p_desde timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  update public.entrevistas set en_curso_por = null, en_curso_desde = null
  where id = p_id and en_curso_por = (select auth.uid()) and en_curso_desde = p_desde;
  update public.entrevistas set en_curso_previo_por = null, en_curso_previo_desde = null
  where id = p_id and en_curso_previo_por = (select auth.uid()) and en_curso_previo_desde = p_desde;
  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.soltar_entrevista(bigint, timestamptz) from public, anon;
grant execute on function public.soltar_entrevista(bigint, timestamptz) to authenticated;

-- 6.3 RN-13 · Al cerrar sesión se suelta todo lo que yo estaba haciendo.
create or replace function public.soltar_mis_entrevistas()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  update public.entrevistas set en_curso_por = null, en_curso_desde = null
  where en_curso_por = (select auth.uid()) and estado = 'pendiente';
  update public.entrevistas set en_curso_previo_por = null, en_curso_previo_desde = null
  where en_curso_previo_por = (select auth.uid()) and estado = 'pendiente';
  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.soltar_mis_entrevistas() from public, anon;
grant execute on function public.soltar_mis_entrevistas() to authenticated;


-- ---------------------------------------------------------------------
-- 7. Guardar y marcar Salió: el pedido vencido de esa entrevista primero, y Salió solo de quien la hace.
-- ---------------------------------------------------------------------
create or replace function public.guardar_entrevista(p_id bigint, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v_estado text;
  v_entrevistado_por uuid;
  v_salio_por uuid;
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

  -- Los datos como quedarían guardados.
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

  -- Si su pedido de rojo ya venció, pasa primero: entonces esta entrevista ya no existe.
  perform public.resolver_pedido_de(p_id);
  -- Primero el pedido pendiente (si hay) y después la entrevista: el orden de siempre.
  perform 1 from public.pedidos_rojo where entrevista_id = p_id and estado = 'pendiente' for update;
  -- Se aparta la entrevista: dos guardados a la vez se hacen en fila (CB-17).
  select estado, entrevistado_por, salio_por,
         (edad, fecha_accidente, hora_accidente, lugar, direccion, telefono, tipo_declaracion, relato, placa, placa_no_sabe)
           is not distinct from (v_edad, v_fecha, v_hora, v_lugar, v_direccion, v_telefono, v_tipo, v_relato, v_placa, v_no_sabe)
  into v_estado, v_entrevistado_por, v_salio_por, v_igual
  from public.entrevistas where id = p_id
  for update;
  if not found then
    return jsonb_build_object('resultado', 'no_existe'); -- alguien la pasó a rojo (RN-07)
  end if;
  if v_estado = 'entrevistado' then
    if v_entrevistado_por = v_yo and v_igual then
      return jsonb_build_object('resultado', 'ok'); -- CB-24: el mismo guardado llegó dos veces
    end if;
    return jsonb_build_object('resultado', 'ya_entrevistado',
      'por', (select nombre from public.perfiles where id = v_entrevistado_por));
  end if;
  if v_estado = 'salio' then
    return jsonb_build_object('resultado', 'salio',
      'por', (select nombre from public.perfiles where id = v_salio_por));
  end if;

  if v_fecha > public.hoy_colombia() then
    raise exception 'La fecha del accidente es posterior a hoy' using errcode = '22023';
  end if;

  -- El guardia pone quién y cuándo (RN-08) y suelta "En curso".
  update public.entrevistas set
    estado = 'entrevistado',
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
  -- HU-06.7 · Si alguien había pedido pasarla a rojo, ya no sigue: la entrevista quedó hecha.
  perform public.anular_pedidos(p_id, v_yo, 'guardada');

  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.guardar_entrevista(bigint, jsonb) from public, anon;
grant execute on function public.guardar_entrevista(bigint, jsonb) to authenticated;

-- HU-10.1 · Una Pendiente pasa a Salió (el guardia pone quién y cuándo, y suelta "En curso"). Mientras
-- otra persona la está haciendo, solo ella la marca: así nadie se salta su permiso para el rojo
-- (Martín, 2026-11-17).
create or replace function public.marcar_salio(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
  v_estado text;
  v_salio_por uuid;
  v_entrevistado_por uuid;
  v_en_curso_por uuid;
  v_en_curso_desde timestamptz;
  v_previo_por uuid;
  v_previo_desde timestamptz;
  v_otra uuid;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  perform public.resolver_pedido_de(p_id);

  perform 1 from public.pedidos_rojo where entrevista_id = p_id and estado = 'pendiente' for update;
  select estado, salio_por, entrevistado_por, en_curso_por, en_curso_desde, en_curso_previo_por, en_curso_previo_desde
  into v_estado, v_salio_por, v_entrevistado_por, v_en_curso_por, v_en_curso_desde, v_previo_por, v_previo_desde
  from public.entrevistas where id = p_id
  for update;
  if not found then
    return jsonb_build_object('resultado', 'no_existe');
  end if;
  if v_estado = 'entrevistado' then
    return jsonb_build_object('resultado', 'ya_entrevistado',
      'por', (select nombre from public.perfiles where id = v_entrevistado_por));
  end if;
  if v_estado = 'salio' then
    if v_salio_por = v_yo then
      return jsonb_build_object('resultado', 'ok'); -- CB-24: el mismo toque llegó dos veces
    end if;
    return jsonb_build_object('resultado', 'ya_salio',
      'por', (select nombre from public.perfiles where id = v_salio_por));
  end if;
  v_otra := public.otra_persona_en_curso(v_en_curso_por, v_en_curso_desde, v_previo_por, v_previo_desde, v_yo);
  if v_otra is not null then
    return jsonb_build_object('resultado', 'en_curso',
      'por', (select nombre from public.perfiles where id = v_otra));
  end if;

  update public.entrevistas set estado = 'salio' where id = p_id;
  perform public.anular_pedidos(p_id, v_yo, 'salio');
  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.marcar_salio(bigint) from public, anon;
grant execute on function public.marcar_salio(bigint) to authenticated;


-- ---------------------------------------------------------------------
-- 8. La limpieza de las pruebas automáticas: el historial y los pedidos, solo de sus pacientes.
-- ---------------------------------------------------------------------
create or replace function public.limpiar_pruebas()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pruebas uuid[];
  estancias_de_prueba bigint[];
begin
  select coalesce(array_agg(id), '{}') into pruebas
  from public.perfiles where lower(correo) like 'tst-%@prueba.test';
  if cardinality(pruebas) = 0 then return; end if;

  -- Solo dentro de esta transacción: los guardias dejan borrar entrevistas hechas y el historial.
  perform set_config('entrevistas.limpiando_pruebas', 'si', true);

  -- Primero lo de los pacientes de los censos de las pruebas (RN-14).
  delete from public.historial h
  where h.candidato_id in (select c.id from public.candidatos c join public.censos z on z.id = c.censo_id where z.subido_por = any(pruebas));
  delete from public.pedidos_rojo p
  where p.candidato_id in (select c.id from public.candidatos c join public.censos z on z.id = c.censo_id where z.subido_por = any(pruebas));
  -- Si una cuenta de prueba dejó algo en un paciente de verdad, no se borra su historial: se avisa
  -- y no se borra nada (PYA tanda 10).
  if exists (select 1 from public.historial where por = any(pruebas))
     or exists (select 1 from public.pedidos_rojo where pedido_por = any(pruebas) or para = any(pruebas) or respondido_por = any(pruebas)) then
    raise exception 'Las pruebas dejaron historial en pacientes que no son de prueba: no se borró nada' using errcode = 'check_violation';
  end if;

  delete from public.entrevistas where creado_por = any(pruebas);

  with borrados as (
    delete from public.candidatos c
    using public.censos z
    where z.id = c.censo_id and z.subido_por = any(pruebas)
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
