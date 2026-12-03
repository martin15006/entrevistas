-- 11 · Pedir el rojo, Salió y Deshacer, e historial.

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

alter table public.historial    enable row level security;
alter table public.pedidos_rojo enable row level security;
revoke all on public.historial, public.pedidos_rojo from anon, authenticated;
grant select on public.historial, public.pedidos_rojo to authenticated;
create policy "cuentas activas leen el historial" on public.historial
  for select to authenticated using ((select public.es_cuenta_activa()));
create policy "cuentas activas leen los pedidos" on public.pedidos_rojo
  for select to authenticated using ((select public.es_cuenta_activa()));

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

  perform 1 from public.estancias where id = v_estancia for update;
  if not found then
    raise exception 'No se pudo apartar al paciente' using errcode = '55P03';
  end if;

  select decision, decidido_por, decidido_en into v_decision, v_por, v_en
  from public.candidatos where id = p_candidato;
  select id, candidato_id, estado, en_curso_por, en_curso_desde
  into v_entrevista, v_entrevista_de, v_estado, v_en_curso_por, v_en_curso_desde
  from public.entrevistas where estancia_id = v_estancia
  for update;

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

  if v_decision is distinct from p_desde
     or (p_desde is not null and v_en is distinct from p_desde_en) then
    if v_decision = p_decision and v_por = v_yo then
      return jsonb_build_object('resultado', 'ok');
    end if;
    return jsonb_build_object('resultado', 'ya_revisado',
      'por', (select nombre from public.perfiles where id = v_por));
  end if;
  if v_decision = p_decision then
    return jsonb_build_object('resultado', 'ok');
  end if;

  if v_estado = 'entrevistado' then
    return jsonb_build_object('resultado', 'ya_entrevistado');
  end if;

  if p_decision = 'no_entrevistar' and v_estado = 'pendiente'
     and v_en_curso_por is distinct from v_yo and public.en_curso_vigente(v_en_curso_desde) then
    select p.id, p.pedido_por, p.vence_en into v_pedido, v_pedido_por, v_vence
    from public.pedidos_rojo p where p.entrevista_id = v_entrevista and p.estado = 'pendiente';
    if v_pedido is not null and v_pedido_por = v_yo then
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

  update public.candidatos set decision = p_decision where id = p_candidato;
  if p_decision = 'entrevistar' then
    insert into public.entrevistas (estancia_id, candidato_id, creado_por)
    values (v_estancia, p_candidato, v_yo);
  elsif v_entrevista is not null then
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
        'cedula', e.cedula, 'nombre', e.nombre,
        'por_revisar', public.por_revisar(c.estancia_id, v_fecha, c.decision),
        'decision', c.decision, 'decidido_por', pd.nombre, 'decidido_en', c.decidido_en,
        'entrevista_hecha', coalesce(i.candidato_id = c.id and i.estado = 'entrevistado', false),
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
        'en_curso', case when i.candidato_id = c.id and i.estado = 'pendiente'
                              and i.en_curso_por is distinct from v_yo and public.en_curso_vigente(i.en_curso_desde)
                         then pc.nombre end,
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
  perform public.resolver_pedidos_vencidos();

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

  perform 1 from public.pedidos_rojo where entrevista_id = p_id and estado = 'pendiente' for update;
  select estado, entrevistado_por, salio_por,
         (edad, fecha_accidente, hora_accidente, lugar, direccion, telefono, tipo_declaracion, relato, placa, placa_no_sabe)
           is not distinct from (v_edad, v_fecha, v_hora, v_lugar, v_direccion, v_telefono, v_tipo, v_relato, v_placa, v_no_sabe)
  into v_estado, v_entrevistado_por, v_salio_por, v_igual
  from public.entrevistas where id = p_id
  for update;
  if not found then
    return jsonb_build_object('resultado', 'no_existe');
  end if;
  if v_estado = 'entrevistado' then
    if v_entrevistado_por = v_yo and v_igual then
      return jsonb_build_object('resultado', 'ok');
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
  perform public.anular_pedidos(p_id, v_yo, 'guardada');

  return jsonb_build_object('resultado', 'ok');
end;
$$;
revoke execute on function public.guardar_entrevista(bigint, jsonb) from public, anon;
grant execute on function public.guardar_entrevista(bigint, jsonb) to authenticated;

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
      return jsonb_build_object('resultado', 'ok');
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
    return jsonb_build_object('resultado', 'ok');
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
        'cedula', e.cedula, 'nombre', e.nombre, 'censo_fecha', z.fecha, 'por', pe.nombre, 'en', i.entrevistado_en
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

  perform set_config('entrevistas.limpiando_pruebas', 'si', true);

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
