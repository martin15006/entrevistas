-- =====================================================================
-- Entrevistas · 11 · Pedir el rojo, Salió y Deshacer, e historial (enmienda 6, tanda 10)
-- Historial: undécimo paso, se aplica DESPUÉS de 10-llenar-la-entrevista.sql.
-- Para una base NUEVA no se usa este archivo: se pega database/global.sql (CL-11).
--
-- 1. historial (RN-14): de solo agregar. Lo escriben los guardias y las funciones de la base;
--    nadie lo cambia ni lo borra (solo la limpieza de las pruebas automáticas).
-- 2. pedidos_rojo (HU-06.6, 06.7): pasar a rojo una entrevista que otra persona está haciendo se
--    le pide a esa persona; si no responde en 3 minutos, pasa a rojo a nombre de quien lo pidió.
-- 3. Guardias: anotan cada decisión y cada Salió y Deshacer en el historial, y el de candidatos
--    deja que el rojo de un pedido quede a nombre de quien lo pidió.
-- 4. Las funciones del pedido: aplicar y anular (internas), resolver los vencidos, responder,
--    retirar y leer. No hay un reloj aparte: los vencidos se aplican cada vez que alguien mira o
--    actúa (resolver_pedidos_vencidos), y la hora que queda guardada es la del vencimiento.
-- 5. decidir_candidato: el rojo sobre una Pendiente "En curso" por otra persona se pide (p_pedir).
-- 6. revision_del_censo: "En curso" y el pedido de cada paciente.
-- 7. guardar_entrevista: si había un pedido, al guardar ya no sigue.
-- 8. HU-10: marcar_salio y deshacer_salio (hasta 3 días); entrevistas_del_dia dice qué se puede
--    deshacer; ver_entrevista y estado_de_entrevista traen el pedido para quien la está haciendo.
-- 9. limpiar_pruebas también borra el historial y los pedidos de las cuentas tst-.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1 y 2. Las tablas nuevas. Ninguna guarda datos del censo ni de la entrevista (CL-02): solo
--        qué se hizo, quién y cuándo.
-- ---------------------------------------------------------------------
create table public.historial (
  id            bigint generated always as identity primary key,
  en            timestamptz not null default now(),
  accion        text not null check (accion in ('verde', 'rojo', 'salio', 'deshacer_salio', 'pedir_rojo', 'confirmar_rojo', 'cancelar_rojo', 'retirar_rojo', 'rojo_vencido', 'pedido_sin_efecto')),
  por           uuid references public.perfiles (id),
  candidato_id  bigint not null references public.candidatos (id),
  entrevista_id bigint,
  detalle       jsonb
);
create index historial_candidato on public.historial (candidato_id);

create table public.pedidos_rojo (
  id             bigint generated always as identity primary key,
  entrevista_id  bigint not null,
  candidato_id   bigint not null references public.candidatos (id),
  pedido_por     uuid not null references public.perfiles (id),
  para           uuid not null references public.perfiles (id),
  pedido_en      timestamptz not null default now(),
  vence_en       timestamptz not null,
  estado         text not null default 'pendiente' check (estado in ('pendiente', 'confirmado', 'cancelado', 'retirado', 'vencido', 'sin_efecto')),
  respondido_por uuid references public.perfiles (id),
  respondido_en  timestamptz
);
create unique index pedidos_rojo_uno_por_entrevista on public.pedidos_rojo (entrevista_id) where estado = 'pendiente';
create index pedidos_rojo_pendientes on public.pedidos_rojo (vence_en) where estado = 'pendiente';

-- RLS (CL-03): solo las cuentas activas las leen; nadie las escribe directo (solo la base).
alter table public.historial    enable row level security;
alter table public.pedidos_rojo enable row level security;
revoke all on public.historial, public.pedidos_rojo from anon, authenticated;
grant select on public.historial, public.pedidos_rojo to authenticated;
create policy "cuentas activas leen el historial" on public.historial
  for select to authenticated using ((select public.es_cuenta_activa()));
create policy "cuentas activas leen los pedidos" on public.pedidos_rojo
  for select to authenticated using ((select public.es_cuenta_activa()));

-- HU-10.2 · Un Salió se puede deshacer hasta 3 días después de marcarlo.
create or replace function public.se_puede_deshacer(p_salio_en timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_salio_en is not null and p_salio_en > now() - interval '3 days'
$$;
revoke execute on function public.se_puede_deshacer(timestamptz) from public, anon;
grant execute on function public.se_puede_deshacer(timestamptz) to authenticated;


-- ---------------------------------------------------------------------
-- 3. Guardias.
-- ---------------------------------------------------------------------

-- RN-14 · El historial no se cambia ni se borra (solo la limpieza de las pruebas automáticas).
create or replace function public.proteger_historial()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('entrevistas.limpiando_pruebas', true), '') = 'si' then
    return old;
  end if;
  raise exception 'El historial no se cambia ni se borra' using errcode = 'check_violation';
end;
$$;

create trigger proteger_historial
  before update or delete on public.historial
  for each row execute function public.proteger_historial();

-- El guardia de candidatos: igual que en 02, salvo que el rojo de un pedido (HU-06.7) queda a
-- nombre de quien lo pidió. Ese nombre solo lo pone aplicar_pedido_rojo, dentro de su transacción.
create or replace function public.proteger_candidato()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  yo uuid := (select auth.uid());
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
    new.decidido_por := coalesce(nullif(current_setting('entrevistas.decide_por', true), '')::uuid, yo);
    new.decidido_en := now();
  else
    new.decidido_por := old.decidido_por; new.decidido_en := old.decidido_en;
  end if;
  return new;
end;
$$;

-- RN-14 · Cada decisión (verde, rojo o cambio) queda en el historial, con quién decidió.
create or replace function public.anotar_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.decision is distinct from old.decision and new.decision is not null then
    insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
    values (case new.decision when 'entrevistar' then 'verde' else 'rojo' end, new.decidido_por, new.id,
            (select i.id from public.entrevistas i where i.estancia_id = new.estancia_id and i.candidato_id = new.id),
            jsonb_build_object('antes', old.decision));
  end if;
  return null;
end;
$$;

create trigger anotar_decision
  after update on public.candidatos
  for each row execute function public.anotar_decision();

-- RN-14 · Cada Salió y cada Deshacer quedan en el historial (Deshacer guarda quién había marcado Salió).
create or replace function public.anotar_estado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado = 'salio' and old.estado <> 'salio' then
    insert into public.historial (accion, por, candidato_id, entrevista_id)
    values ('salio', new.salio_por, new.candidato_id, new.id);
  elsif old.estado = 'salio' and new.estado = 'pendiente' then
    insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
    values ('deshacer_salio', (select auth.uid()), new.candidato_id, new.id,
            jsonb_build_object('salio_por', old.salio_por, 'salio_en', old.salio_en));
  end if;
  return null;
end;
$$;

create trigger anotar_estado
  after update on public.entrevistas
  for each row execute function public.anotar_estado();


-- ---------------------------------------------------------------------
-- 4. El pedido de rojo (HU-06.6, 06.7).
-- ---------------------------------------------------------------------

-- 4.1 Interna · Los pedidos pendientes de una entrevista ya no siguen (se guardó, salió o se borró).
create or replace function public.anular_pedidos(p_entrevista bigint, p_por uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with sin_efecto as (
    update public.pedidos_rojo set estado = 'sin_efecto', respondido_en = now()
    where entrevista_id = p_entrevista and estado = 'pendiente'
    returning id, candidato_id
  )
  insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
  select 'pedido_sin_efecto', p_por, s.candidato_id, p_entrevista, jsonb_build_object('pedido', s.id, 'motivo', p_motivo)
  from sin_efecto s;
end;
$$;
revoke execute on function public.anular_pedidos(bigint, uuid, text) from public, anon, authenticated, service_role;

-- 4.2 Interna · Aplica un pedido: pasa a rojo a nombre de quien lo pidió (RN-07 borra la Pendiente).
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

  perform set_config('entrevistas.decide_por', v.pedido_por::text, true);
  update public.candidatos set decision = 'no_entrevistar' where id = v.candidato_id;
  perform set_config('entrevistas.decide_por', '', true);
  delete from public.entrevistas where id = v.entrevista_id;

  update public.pedidos_rojo set estado = p_estado, respondido_por = p_por,
    respondido_en = case when p_estado = 'vencido' then v.vence_en else now() end
  where id = p_pedido;
  insert into public.historial (accion, por, en, candidato_id, entrevista_id, detalle)
  values (case p_estado when 'confirmado' then 'confirmar_rojo' else 'rojo_vencido' end, p_por,
          case when p_estado = 'vencido' then v.vence_en else now() end,
          v.candidato_id, v.entrevista_id, jsonb_build_object('pedido', p_pedido, 'pedido_por', v.pedido_por));
  return p_estado;
end;
$$;
revoke execute on function public.aplicar_pedido_rojo(bigint, text, uuid) from public, anon, authenticated, service_role;

-- 4.3 Los pedidos que pasaron sus 3 minutos sin respuesta pasan a rojo. Lo llaman el servidor antes de
--     mostrar una pantalla y las funciones que cambian algo, así nadie ve un pedido ya vencido.
create or replace function public.resolver_pedidos_vencidos()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_n integer := 0;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  for v_id in
    select id from public.pedidos_rojo where estado = 'pendiente' and vence_en <= now()
    order by id
    for update skip locked
  loop
    perform public.aplicar_pedido_rojo(v_id, 'vencido', null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.resolver_pedidos_vencidos() from public, anon;
grant execute on function public.resolver_pedidos_vencidos() to authenticated;

-- 4.4 HU-06.7 · La persona que está haciendo la entrevista confirma o cancela el pedido.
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
  perform public.resolver_pedidos_vencidos();

  select * into v from public.pedidos_rojo where id = p_pedido for update;
  if not found then return jsonb_build_object('resultado', 'no_existe'); end if;
  if v.para is distinct from v_yo then return jsonb_build_object('resultado', 'no_es_tuyo'); end if;
  if v.estado <> 'pendiente' then return jsonb_build_object('resultado', v.estado); end if;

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

-- 4.5 HU-06.7 · Quien pidió el rojo lo puede retirar mientras espera.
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
  perform public.resolver_pedidos_vencidos();

  select * into v from public.pedidos_rojo where id = p_pedido for update;
  if not found then return jsonb_build_object('resultado', 'no_existe'); end if;
  if v.pedido_por is distinct from v_yo then return jsonb_build_object('resultado', 'no_es_tuyo'); end if;
  if v.estado <> 'pendiente' then return jsonb_build_object('resultado', v.estado); end if;

  update public.pedidos_rojo set estado = 'retirado', respondido_por = v_yo, respondido_en = now() where id = p_pedido;
  insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
  values ('retirar_rojo', v_yo, v.candidato_id, v.entrevista_id, jsonb_build_object('pedido', p_pedido, 'para', v.para));
  return jsonb_build_object('resultado', 'retirado');
end;
$$;
revoke execute on function public.retirar_pedido_rojo(bigint) from public, anon;
grant execute on function public.retirar_pedido_rojo(bigint) to authenticated;

-- 4.6 Cómo va un pedido (para la pantalla de quien lo pidió). Solo lee. null si no existe.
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
    'id', p.id, 'estado', p.estado, 'vence_en', p.vence_en, 'entrevista_id', p.entrevista_id,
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
-- 5. decidir_candidato con el pedido de rojo (HU-06.6). p_pedir: "Pedir el rojo".
-- ---------------------------------------------------------------------
drop function public.decidir_candidato(bigint, text, text, timestamptz);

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
  v_en_curso_por uuid;
  v_en_curso_desde timestamptz;
  v_otro_por uuid;
  v_pedido bigint;
  v_pedido_por uuid;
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
  perform public.resolver_pedidos_vencidos();

  select c.estancia_id, z.fecha into v_estancia, v_fecha
  from public.candidatos c
  join public.censos z on z.id = c.censo_id
  where c.id = p_candidato;
  if v_estancia is null then
    return jsonb_build_object('resultado', 'no_existe');
  end if;

  -- CB-16 · Las decisiones sobre un mismo paciente (en cualquier censo) se hacen en fila.
  perform 1 from public.estancias where id = v_estancia for update;
  if not found then
    raise exception 'No se pudo apartar al paciente' using errcode = '55P03';
  end if;

  select decision, decidido_por, decidido_en into v_decision, v_por, v_en
  from public.candidatos where id = p_candidato;
  -- La entrevista también se aparta: así nadie la marca hecha mientras se decide.
  select id, candidato_id, estado, en_curso_por, en_curso_desde
  into v_entrevista, v_entrevista_de, v_estado, v_en_curso_por, v_en_curso_desde
  from public.entrevistas where estancia_id = v_estancia
  for update;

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

  -- HU-06.6 · HU-06.7 · El rojo sobre una Pendiente que OTRA persona está haciendo se le pide a ella.
  if p_decision = 'no_entrevistar' and v_estado = 'pendiente'
     and v_en_curso_por is distinct from v_yo and public.en_curso_vigente(v_en_curso_desde) then
    select p.id, p.pedido_por, p.vence_en into v_pedido, v_pedido_por, v_vence
    from public.pedidos_rojo p where p.entrevista_id = v_entrevista and p.estado = 'pendiente';
    if v_pedido is not null and v_pedido_por = v_yo then
      -- CB-24: ya lo había pedido yo.
      return jsonb_build_object('resultado', 'pedido', 'pedido', v_pedido, 'vence_en', v_vence,
        'para', (select nombre from public.perfiles where id = v_en_curso_por));
    end if;
    if v_pedido is not null then
      return jsonb_build_object('resultado', 'pedido_pendiente', 'vence_en', v_vence,
        'por', (select nombre from public.perfiles where id = v_pedido_por));
    end if;
    if not coalesce(p_pedir, false) then
      return jsonb_build_object('resultado', 'en_curso',
        'por', (select nombre from public.perfiles where id = v_en_curso_por));
    end if;
    insert into public.pedidos_rojo (entrevista_id, candidato_id, pedido_por, para, vence_en)
    values (v_entrevista, p_candidato, v_yo, v_en_curso_por, now() + interval '3 minutes')
    returning id, vence_en into v_pedido, v_vence;
    insert into public.historial (accion, por, candidato_id, entrevista_id, detalle)
    values ('pedir_rojo', v_yo, p_candidato, v_entrevista, jsonb_build_object('pedido', v_pedido, 'para', v_en_curso_por));
    return jsonb_build_object('resultado', 'pedido', 'pedido', v_pedido, 'vence_en', v_vence,
      'para', (select nombre from public.perfiles where id = v_en_curso_por));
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
-- 6. La revisión, con "En curso" y el pedido de cada paciente (HU-06.6, 06.7).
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
        -- HU-06.6 · Quién la está haciendo: solo si es OTRA persona y no pasaron 15 minutos (RN-13).
        'en_curso', case when i.candidato_id = c.id and i.estado = 'pendiente'
                              and i.en_curso_por is distinct from v_yo and public.en_curso_vigente(i.en_curso_desde)
                         then pc.nombre end,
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
      left join public.perfiles pc on pc.id = i.en_curso_por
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
-- 7. guardar_entrevista: igual que en 10, más el pedido de rojo (si se guarda, ya no sigue).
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
  -- Si un pedido de rojo ya venció, pasa primero: entonces esta entrevista ya no existe.
  perform public.resolver_pedidos_vencidos();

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

  -- Primero el pedido pendiente (si hay) y después la entrevista: el mismo orden que aplicar_pedido_rojo.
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


-- ---------------------------------------------------------------------
-- 8. HU-10 · Salió y Deshacer, y lo que leen las pantallas.
-- ---------------------------------------------------------------------

-- 8.1 HU-10.1 · Una Pendiente pasa a Salió (el guardia pone quién y cuándo, y suelta "En curso").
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
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;
  perform public.resolver_pedidos_vencidos();

  perform 1 from public.pedidos_rojo where entrevista_id = p_id and estado = 'pendiente' for update;
  select estado, salio_por, entrevistado_por into v_estado, v_salio_por, v_entrevistado_por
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

  update public.entrevistas set estado = 'salio' where id = p_id;
  perform public.anular_pedidos(p_id, v_yo, 'salio');
  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.marcar_salio(bigint) from public, anon;
grant execute on function public.marcar_salio(bigint) to authenticated;

-- 8.2 HU-10.2 · Un Salió vuelve a Pendiente, solo hasta 3 días después de marcarlo.
create or replace function public.deshacer_salio(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_salio_en timestamptz;
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  select estado, salio_en into v_estado, v_salio_en
  from public.entrevistas where id = p_id
  for update;
  if not found then
    return jsonb_build_object('resultado', 'no_existe');
  end if;
  if v_estado = 'pendiente' then
    return jsonb_build_object('resultado', 'ok'); -- ya estaba (CB-24, o alguien la deshizo antes)
  end if;
  if v_estado <> 'salio' then
    return jsonb_build_object('resultado', 'no_salio');
  end if;
  if not public.se_puede_deshacer(v_salio_en) then
    return jsonb_build_object('resultado', 'vencido');
  end if;

  update public.entrevistas set estado = 'pendiente' where id = p_id;
  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.deshacer_salio(bigint) from public, anon;
grant execute on function public.deshacer_salio(bigint) to authenticated;

-- 8.3 Las entrevistas por estado (HU-08): igual que en 10, y cada Salió dice si se puede deshacer.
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

    -- HU-08.3 · Las que se hicieron ese día, cada una con su censo (RN-05).
    'entrevistados', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'por', pe.nombre, 'en', i.entrevistado_en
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

-- 8.4 El formulario (HU-09.1, 09.9): igual que en 10, más el pedido de rojo (HU-06.7) y si se
--     puede deshacer (HU-10.2, para la página de confirmar sin JavaScript).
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
    'id', i.id, 'estado', i.estado, 'hoy', public.hoy_colombia(),
    'piso', coalesce(i.piso_actual, c.piso), 'cama', coalesce(i.cama_actual, c.cama),
    'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha,
    'edad', i.edad, 'fecha_accidente', i.fecha_accidente, 'hora_accidente', to_char(i.hora_accidente, 'HH24:MI'),
    'lugar', i.lugar, 'direccion', i.direccion, 'telefono', i.telefono,
    'tipo_declaracion', i.tipo_declaracion, 'relato', i.relato,
    'placa', i.placa, 'placa_no_sabe', i.placa_no_sabe,
    'en_curso_por', case when i.en_curso_por is distinct from v_yo and public.en_curso_vigente(i.en_curso_desde)
                         then pc.nombre end,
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
  where i.id = p_id;

  return v_resultado;
end;
$$;
revoke execute on function public.ver_entrevista(bigint) from public, anon;
grant execute on function public.ver_entrevista(bigint) to authenticated;

-- 8.5 HU-06.7 · Lo que pregunta el formulario cada 10 segundos: si la entrevista sigue, si hay un
--     pedido de rojo para ella y, si ya no existe, el pedido que la pasó a rojo. Solo lee.
create or replace function public.estado_de_entrevista(p_id bigint)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_yo uuid := (select auth.uid());
begin
  if not (select public.es_cuenta_activa()) then
    raise exception 'La cuenta no está activa' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'estado', (select i.estado from public.entrevistas i where i.id = p_id),
    'pedido', (select jsonb_build_object('id', p.id, 'vence_en', p.vence_en, 'para_mi', p.para = v_yo,
                 'por', (select nombre from public.perfiles where id = p.pedido_por),
                 'paciente', (select e.nombre from public.candidatos c join public.estancias e on e.id = c.estancia_id
                              where c.id = p.candidato_id))
               from public.pedidos_rojo p where p.entrevista_id = p_id and p.estado = 'pendiente'),
    'rojo', (select jsonb_build_object('id', p.id, 'estado', p.estado)
             from public.pedidos_rojo p
             where p.entrevista_id = p_id and p.estado in ('confirmado', 'vencido')
             order by p.id desc
             limit 1)
  );
end;
$$;
revoke execute on function public.estado_de_entrevista(bigint) from public, anon;
grant execute on function public.estado_de_entrevista(bigint) to authenticated;


-- ---------------------------------------------------------------------
-- 9. La limpieza de las pruebas automáticas también borra su historial y sus pedidos.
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

  -- Primero lo que nombra a las cuentas y a los censos de las pruebas (RN-14).
  delete from public.historial h
  where h.por = any(pruebas)
     or h.candidato_id in (select c.id from public.candidatos c join public.censos z on z.id = c.censo_id where z.subido_por = any(pruebas));
  delete from public.pedidos_rojo p
  where p.pedido_por = any(pruebas) or p.para = any(pruebas) or p.respondido_por = any(pruebas)
     or p.candidato_id in (select c.id from public.candidatos c join public.censos z on z.id = c.censo_id where z.subido_por = any(pruebas));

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
