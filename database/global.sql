-- =====================================================================
-- Entrevistas · GLOBAL: la base completa en un solo archivo
--
-- Para una base NUEVA o vacía (por ejemplo, si se borró o al pasar al Supabase de la
-- clínica): se pega este archivo entero en el SQL Editor y se corre UNA vez.
-- Para una base que ya existe: NO se usa este archivo; se corren solo los archivos
-- numerados que falten (01-esquema.sql, 02-proteger-registros.sql…), en orden.
--
-- Es la suma limpia de: 01-esquema.sql + 02-proteger-registros.sql + 03-limpiar-pruebas.sql
-- + 04-limpiar-solo-pruebas-automaticas.sql + 05-guardar-censo.sql + 06-revision.sql
-- + 07-decidir-por-una-sola-puerta.sql + 08-recordar-rojo-anterior.sql + 09-entrevistas-por-estado.sql
-- + 10-llenar-la-entrevista.sql + 11-pedir-el-rojo-salio-e-historial.sql (CL-11).
-- test/sql-global.test.js comprueba que no le falte nada de esos archivos.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Tablas (SRS §5.4). Del censo solo se guarda lo mínimo (CL-02).
-- ---------------------------------------------------------------------

-- Perfiles: una fila por cuenta de Supabase Auth (HU-01, HU-02). El rol vive aquí y no en
-- los metadatos del usuario, porque esos los puede cambiar él mismo.
create table public.perfiles (
  id        uuid primary key references auth.users (id) on delete cascade,
  nombre    text not null check (char_length(nombre) between 1 and 120),
  correo    text not null check (char_length(correo) between 3 and 254),
  rol       text not null default 'usuario' check (rol in ('administrador', 'usuario')),
  activo    boolean not null default true,
  creado_en timestamptz not null default now()
);
create unique index perfiles_correo_unico on public.perfiles (lower(correo));

-- Censos: un día de censo (HU-04). El archivo NO se guarda, solo la fecha y quién lo subió.
create table public.censos (
  id         bigint generated always as identity primary key,
  fecha      date not null unique,
  subido_por uuid not null references public.perfiles (id),
  subido_en  timestamptz not null default now()
);

-- Estancias: misma cédula + misma fecha de ingreso = misma estancia (RN-02).
create table public.estancias (
  id              bigint generated always as identity primary key,
  cedula          text not null check (char_length(cedula) between 1 and 20),
  fecha_ingreso   date not null,
  nombre          text not null default '' check (char_length(nombre) <= 200),
  nombre_busqueda text not null default '' check (char_length(nombre_busqueda) <= 200), -- sin tildes ni ñ (HU-13)
  unique (cedula, fecha_ingreso)
);
create index estancias_cedula_inicio on public.estancias (cedula text_pattern_ops);

-- Candidatos: una estancia en un censo, con día 0 o 1 (RN-01) y su decisión (HU-05, HU-06).
create table public.candidatos (
  id           bigint generated always as identity primary key,
  censo_id     bigint not null references public.censos (id),
  estancia_id  bigint not null references public.estancias (id),
  piso         text not null check (char_length(piso) <= 80),
  cama         text not null check (char_length(cama) <= 80),
  dias         smallint not null check (dias in (0, 1)),
  orden        integer not null check (orden > 0),
  decision     text check (decision in ('entrevistar', 'no_entrevistar')),
  decidido_por uuid references public.perfiles (id),
  decidido_en  timestamptz,
  unique (censo_id, estancia_id),
  check ((decision is null) = (decidido_por is null) and (decision is null) = (decidido_en is null)),
  -- para que una entrevista solo pueda apuntar al candidato de su estancia (PYA tanda 5)
  constraint candidatos_id_estancia unique (id, estancia_id)
);
create index candidatos_estancia on public.candidatos (estancia_id);

-- Entrevistas: una por estancia en verde (RN-05).
create table public.entrevistas (
  id               bigint generated always as identity primary key,
  estancia_id      bigint not null unique references public.estancias (id),
  candidato_id     bigint not null references public.candidatos (id),
  estado           text not null default 'pendiente' check (estado in ('pendiente', 'entrevistado', 'salio')),

  edad             smallint check (edad between 0 and 120),
  fecha_accidente  date,
  hora_accidente   time,
  lugar            text check (char_length(lugar) <= 200),
  direccion        text check (char_length(direccion) <= 200),
  telefono         text check (telefono ~ '^[0-9]{7,10}$'),
  tipo_declaracion text check (tipo_declaracion in ('C/M', 'P/M', 'C/A', 'P/A', 'PEATON', 'CICLISTA', 'OTRO')),
  relato           text check (char_length(relato) <= 500),
  placa            text check (placa ~ '^[A-Z0-9]{1,7}$'),
  placa_no_sabe    boolean not null default false,

  piso_actual      text check (char_length(piso_actual) <= 80),
  cama_actual      text check (char_length(cama_actual) <= 80),
  visto_en_censo   date,

  en_curso_por     uuid references public.perfiles (id),
  en_curso_desde   timestamptz,
  en_curso_previo_por   uuid references public.perfiles (id), -- HU-09.9: a quién se le quitó con "Abrir igual"
  en_curso_previo_desde timestamptz,

  creado_por       uuid not null references public.perfiles (id),
  creado_en        timestamptz not null default now(),
  entrevistado_por uuid references public.perfiles (id),
  entrevistado_en  timestamptz,
  corregido_por    uuid references public.perfiles (id),
  corregido_en     timestamptz,
  salio_por        uuid references public.perfiles (id),
  salio_en         timestamptz,
  version          integer not null default 1,

  check (estado <> 'entrevistado' or (
    edad is not null and fecha_accidente is not null and tipo_declaracion is not null
    and char_length(coalesce(lugar, '')) > 0 and char_length(coalesce(relato, '')) > 0
  )),
  check (not (placa_no_sabe and placa is not null)),
  check ((en_curso_por is null) = (en_curso_desde is null)),
  -- el candidato de la entrevista es de su MISMA estancia (PYA tanda 5)
  constraint entrevistas_candidato_de_su_estancia foreign key (candidato_id, estancia_id) references public.candidatos (id, estancia_id),
  constraint entrevistas_previo_completo check ((en_curso_previo_por is null) = (en_curso_previo_desde is null))
);
create index entrevistas_estado on public.entrevistas (estado);
create index entrevistas_candidato on public.entrevistas (candidato_id);

-- Historial (RN-14, tanda 10): de solo agregar; y los pedidos de rojo (HU-06.6, 06.7).
create table public.historial (
  id            bigint generated always as identity primary key,
  en            timestamptz not null default now(),
  accion        text not null,
  por           uuid references public.perfiles (id),
  candidato_id  bigint not null references public.candidatos (id),
  entrevista_id bigint,
  detalle       jsonb,
  constraint historial_accion_check check (accion in ('verde', 'rojo', 'salio', 'deshacer_salio', 'pedir_rojo', 'confirmar_rojo', 'cancelar_rojo', 'retirar_rojo', 'rojo_vencido', 'pedido_sin_efecto', 'corregir'))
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
  respondido_en  timestamptz,
  motivo         text check (motivo in ('rojo', 'guardada', 'salio', 'cambio', 'cuenta_inactiva')) -- por qué no siguió
);
create unique index pedidos_rojo_uno_por_entrevista on public.pedidos_rojo (entrevista_id) where estado = 'pendiente';
create index pedidos_rojo_pendientes on public.pedidos_rojo (vence_en) where estado = 'pendiente';


-- ---------------------------------------------------------------------
-- 2. Permisos: RLS en TODAS las tablas (CL-03) y nada para visitantes sin sesión.
-- ---------------------------------------------------------------------
alter table public.perfiles    enable row level security;
alter table public.censos      enable row level security;
alter table public.estancias   enable row level security;
alter table public.candidatos  enable row level security;
alter table public.entrevistas enable row level security;
alter table public.historial    enable row level security;
alter table public.pedidos_rojo enable row level security;

revoke all on public.perfiles, public.censos, public.estancias, public.candidatos, public.entrevistas from anon;
alter default privileges in schema public revoke all on tables from anon;

-- Los compañeros ven nombre y rol, no el correo (el correo solo lo ve el servidor).
revoke select on public.perfiles from authenticated;
grant select (id, nombre, rol, activo, creado_en) on public.perfiles to authenticated;

-- Decidir y crear o borrar entrevistas, solo por decidir_candidato (sección 7, PYA tanda 5).
-- Llenar una entrevista, solo por las funciones de la sección 9 (HU-09, tanda 9): nadie cambia
-- la tabla entrevistas directo. "Salió" (HU-10) y "Corregir" (HU-11) tendrán las suyas.
revoke update on public.candidatos from authenticated;
revoke insert, delete on public.entrevistas from authenticated;
revoke update on public.entrevistas from authenticated;
-- Vaciar tablas (truncate) no pasa por el RLS ni por los guardias: las cuentas no lo pueden hacer (PYA tanda 9).
revoke truncate, references, trigger on public.perfiles, public.censos, public.estancias, public.candidatos, public.entrevistas from authenticated;

-- Cuenta activa = perfil activo + una sesión que todavía existe (al cerrar las sesiones
-- de alguien, su token deja de servir enseguida).
create or replace function public.es_cuenta_activa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles p
    where p.id = (select auth.uid()) and p.activo
  )
  and exists (
    select 1 from auth.sessions s
    where s.id = nullif((select auth.jwt()) ->> 'session_id', '')::uuid
      and s.user_id = (select auth.uid())
  );
$$;
revoke execute on function public.es_cuenta_activa() from public, anon;
grant execute on function public.es_cuenta_activa() to authenticated;

-- Un solo reloj (tanda 9): la base dice qué día es hoy en Colombia (RNF-15) y si un "En curso"
-- sigue vigente (RN-13, CB-27: 15 minutos desde que se abrió).
create or replace function public.hoy_colombia()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/Bogota')::date
$$;
revoke execute on function public.hoy_colombia() from public, anon;
grant execute on function public.hoy_colombia() to authenticated;

create or replace function public.en_curso_vigente(p_desde timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_desde is not null and p_desde > now() - interval '15 minutes'
$$;
revoke execute on function public.en_curso_vigente(timestamptz) from public, anon;
grant execute on function public.en_curso_vigente(timestamptz) to authenticated;

-- HU-10.2 · Un Salió se puede deshacer hasta 3 días después de marcarlo (tanda 10).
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

-- HU-11.1 · Una entrevista se puede corregir hasta 3 días después de hecha (enmienda 9, tanda 11).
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

-- Quién está haciendo la entrevista, si es OTRA persona: quien la tiene "En curso" o, si se la
-- quitaron con "Abrir igual", quien la tenía antes (las dos, mientras su "En curso" siga vigente).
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

-- Perfiles: cada quien ve el suyo y las cuentas activas ven los de sus compañeros.
-- Nadie los cambia con su sesión: eso lo hace el servidor con la llave secreta (HU-02).
create policy "cada quien ve su perfil" on public.perfiles
  for select to authenticated using (id = (select auth.uid()));
create policy "las cuentas activas ven los perfiles" on public.perfiles
  for select to authenticated using ((select public.es_cuenta_activa()));

-- Censos, estancias y candidatos: toda cuenta activa lee, crea y cambia. Nadie borra.
create policy "cuentas activas leen censos" on public.censos
  for select to authenticated using ((select public.es_cuenta_activa()));
create policy "cuentas activas crean censos" on public.censos
  for insert to authenticated with check ((select public.es_cuenta_activa()));

create policy "cuentas activas leen estancias" on public.estancias
  for select to authenticated using ((select public.es_cuenta_activa()));
create policy "cuentas activas crean estancias" on public.estancias
  for insert to authenticated with check ((select public.es_cuenta_activa()));
create policy "cuentas activas cambian estancias" on public.estancias
  for update to authenticated using ((select public.es_cuenta_activa())) with check ((select public.es_cuenta_activa()));

create policy "cuentas activas leen candidatos" on public.candidatos
  for select to authenticated using ((select public.es_cuenta_activa()));
create policy "cuentas activas crean candidatos" on public.candidatos
  for insert to authenticated with check ((select public.es_cuenta_activa()));
create policy "cuentas activas deciden candidatos" on public.candidatos
  for update to authenticated using ((select public.es_cuenta_activa())) with check ((select public.es_cuenta_activa()));

-- Entrevistas: igual, y se puede borrar solo una que no se ha hecho (RN-07, CB-11).
create policy "cuentas activas leen entrevistas" on public.entrevistas
  for select to authenticated using ((select public.es_cuenta_activa()));
create policy "cuentas activas crean entrevistas" on public.entrevistas
  for insert to authenticated with check ((select public.es_cuenta_activa()));
create policy "cuentas activas cambian entrevistas" on public.entrevistas
  for update to authenticated using ((select public.es_cuenta_activa())) with check ((select public.es_cuenta_activa()));
create policy "se borra solo una entrevista no hecha" on public.entrevistas
  for delete to authenticated using ((select public.es_cuenta_activa()) and estado <> 'entrevistado');

-- Historial y pedidos de rojo: solo los leen las cuentas activas; nadie los escribe directo (tanda 10).
revoke all on public.historial, public.pedidos_rojo from anon, authenticated;
grant select on public.historial, public.pedidos_rojo to authenticated;
-- Ni la llave del servidor cambia el historial: lo escriben solo las funciones de la base (PYA tanda 10).
revoke insert, update, delete, truncate, references, trigger on public.historial from service_role;
create policy "cuentas activas leen el historial" on public.historial
  for select to authenticated using ((select public.es_cuenta_activa()));
create policy "cuentas activas leen los pedidos" on public.pedidos_rojo
  for select to authenticated using ((select public.es_cuenta_activa()));


-- ---------------------------------------------------------------------
-- 3. Guardias (triggers): la base pone quién hizo cada cosa (RN-08) y no deja que una
--    entrevista hecha vuelva atrás ni se borre (RN-06, CB-11), aunque alguien le hable
--    a la base sin pasar por el servidor.
-- ---------------------------------------------------------------------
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

create trigger proteger_entrevista
  before insert or update or delete on public.entrevistas
  for each row execute function public.proteger_entrevista();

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

create trigger proteger_candidato
  before insert or update on public.candidatos
  for each row execute function public.proteger_candidato();

create or replace function public.proteger_censo()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  yo uuid := (select auth.uid());
begin
  if yo is not null then
    -- HU-04.8 (enmienda 2) también en la base: un censo de un día que no ha llegado no se crea.
    if new.fecha > public.hoy_colombia() then
      raise exception 'La fecha del censo es posterior a hoy' using errcode = '22023';
    end if;
    new.subido_por := yo;
    new.subido_en := now();
  end if;
  return new;
end;
$$;

create trigger proteger_censo
  before insert on public.censos
  for each row execute function public.proteger_censo();

create or replace function public.proteger_estancia()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.cedula := old.cedula;
  new.fecha_ingreso := old.fecha_ingreso;
  return new;
end;
$$;

create trigger proteger_estancia
  before update on public.estancias
  for each row execute function public.proteger_estancia();

-- RN-14 · El historial no se cambia ni se borra; cada decisión, Salió y Deshacer se anota ahí (tanda 10).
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
create trigger proteger_historial_vaciar
  before truncate on public.historial
  for each statement execute function public.proteger_historial();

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

create trigger anotar_estado
  after update on public.entrevistas
  for each row execute function public.anotar_estado();


-- ---------------------------------------------------------------------
-- 4. Cerrar las sesiones de una cuenta (HU-02.6 y 02.9). Solo la usa el servidor.
-- ---------------------------------------------------------------------
create or replace function public.cerrar_sesiones(p_usuario uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.sessions where user_id = p_usuario;
$$;
revoke execute on function public.cerrar_sesiones(uuid) from public, anon, authenticated;
grant execute on function public.cerrar_sesiones(uuid) to service_role;


-- ---------------------------------------------------------------------
-- 5. Limpiar lo que crearon las cuentas de las pruebas automáticas (tst-…@prueba.test), para
--    las pruebas en vivo (npm run test:vivo). Las cuentas de desarrollo de las personas
--    (otros …@prueba.test) no se tocan. Es la única forma de borrar una entrevista hecha, y
--    solo la puede usar el servidor.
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


-- ---------------------------------------------------------------------
-- 6. Guardar el censo de un día en un solo paso (HU-04): el censo, sus estancias y sus
--    candidatos en UNA transacción. Corre con los permisos de quien la llama (security
--    invoker): el RLS y los guardias siguen aplicando. Si el censo de ese día ya existe,
--    agrega solo los pacientes nuevos y no toca lo que ya se revisó (HU-04.7, CB-03).
-- ---------------------------------------------------------------------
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

  -- El censo del día: se crea, o se usa el que ya existe.
  insert into public.censos (fecha) values (p_fecha)
  on conflict (fecha) do nothing
  returning id into v_censo;
  if v_censo is null then
    select id into v_censo from public.censos where fecha = p_fecha;
  else
    v_nuevo := true;
  end if;

  -- Las estancias (misma cédula + misma fecha de ingreso, RN-02): las que ya existen se dejan igual.
  insert into public.estancias (cedula, fecha_ingreso, nombre, nombre_busqueda)
  select f.cedula, f.fecha_ingreso, f.nombre, f.nombre_busqueda
  from jsonb_to_recordset(p_filas) as f(cedula text, fecha_ingreso date, nombre text, nombre_busqueda text)
  on conflict (cedula, fecha_ingreso) do nothing;

  -- Los candidatos de este censo: los que ya estaban (con su decisión) no se tocan.
  with nuevos as (
    insert into public.candidatos (censo_id, estancia_id, piso, cama, dias, orden)
    select v_censo, e.id, f.piso, f.cama, f.dias, f.orden
    from jsonb_to_recordset(p_filas) as f(cedula text, fecha_ingreso date, piso text, cama text, dias smallint, orden integer)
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


-- ---------------------------------------------------------------------
-- 7. La revisión del censo y la decisión en verde o rojo (HU-05, HU-06). Corren con los
--    permisos de quien las llama (security invoker). ¿Cuándo un candidato ya está revisado?
--    Si se decidió en este censo, si su estancia ya tiene entrevista (RN-03) o si se decidió
--    en un censo POSTERIOR. Un rojo de un censo anterior vuelve a "Por revisar" (RN-04).
--    7.1 La regla de "Por revisar", en un solo lugar.
-- ---------------------------------------------------------------------
create or replace function public.por_revisar(p_estancia bigint, p_fecha date, p_decision text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_decision is null
    and not exists (select 1 from public.entrevistas i where i.estancia_id = p_estancia)
    and not exists (
      select 1
      from public.candidatos d
      join public.censos z on z.id = d.censo_id
      where d.estancia_id = p_estancia and d.decision is not null and z.fecha > p_fecha
    );
$$;
revoke execute on function public.por_revisar(bigint, date, text) from public, anon;
grant execute on function public.por_revisar(bigint, date, text) to authenticated;


-- ---------------------------------------------------------------------
-- 7.2 Todo lo que muestra la pantalla de revisión, en una sola consulta (HU-05).
--    p_fecha null = el censo más reciente (HU-05.1). Supabase entrega máximo 1.000 filas por
--    consulta: por eso los pendientes de los días anteriores se cuentan aquí y no en el servidor.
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
-- 7.3 Decidir en verde o rojo, o cambiar la decisión (HU-06, RN-05, RN-07, RN-08). Es la ÚNICA
--    puerta para decidir y para crear o borrar entrevistas (security definer, PYA tanda 5): igual
--    exige una cuenta activa y auth.uid() sigue siendo quien la llama. p_desde y p_desde_en son la
--    decisión que la pantalla mostraba y su hora: si ya no es esa, alguien decidió antes (CB-16).
--    Respuesta: { resultado: ok | ya_revisado | ya_entrevistado | no_existe, por }.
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
-- 8. Las entrevistas por estado (HU-08): pendientes (todas, con "En curso"), y entrevistados y
--    salieron del DÍA elegido, cada una con su censo (enmienda 5). Solo lee (security invoker).
--    p_fecha: el día de trabajo (null = hoy en Colombia).
-- ---------------------------------------------------------------------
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


-- ---------------------------------------------------------------------
-- 9. Llenar la entrevista (HU-09). Ver solo lee; abrir, soltar y guardar son la única puerta
--    para cambiar una entrevista pendiente (las cuentas no tienen UPDATE en la tabla).
-- ---------------------------------------------------------------------
-- 9.1 Lo que muestra el formulario (HU-09.1) y quién la está haciendo (HU-09.9). Solo lee.
--     null si no existe (o si la cuenta no la puede ver).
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
    -- HU-14.5 · Quién marcó "Salió" y cuándo.
    'salio_por', ps.nombre, 'salio_en', i.salio_en,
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
  left join public.perfiles ps on ps.id = i.salio_por
  where i.id = p_id;

  return v_resultado;
end;
$$;
revoke execute on function public.ver_entrevista(bigint) from public, anon;
grant execute on function public.ver_entrevista(bigint) to authenticated;

-- 9.2 RN-13 · Al abrir una pendiente queda "En curso" a mi nombre (el guardia pone quién y cuándo).
--     HU-09.9 · Si OTRA persona la está haciendo, no se le quita: hace falta "Abrir igual" (p_igual).
--     Así el aviso se decide aquí, en el mismo momento en que se marca (PYA tanda 9).
--     Devuelve 'desde' (la hora de esta apertura): solo con ella se puede soltar después.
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

-- 9.3 RN-13 · Al salir del formulario se suelta, pero solo si es MI apertura, la de esa pantalla
--     (p_desde): así recargar u otra pestaña no sueltan una que se sigue llenando (PYA tanda 9).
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

-- 9.4 RN-13 · Al cerrar sesión se sueltan todas las que yo tenía abiertas.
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

-- 9.5 El texto como lo deja el servidor (limpiarEscrito, lib/reglas.js): los espacios de cualquier
--     tipo, juntos, cuentan como uno; los caracteres invisibles se quitan; y nada en los bordes.
--     Con p_varias_lineas (el relato) se respetan los saltos de línea. Vacío = null (PYA tanda 9).
create or replace function public.texto_limpio(p_texto text, p_varias_lineas boolean default false)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(regexp_replace(regexp_replace(regexp_replace(
    replace(p_texto, chr(13) || chr(10), chr(10)),
    '[\x01-\x08\x0b-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]', '', 'g'),
    case when p_varias_lineas then '[\t \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+'
         else '[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+' end,
    ' ', 'g'),
    '^\s+|\s+$', '', 'g'), '')
$$;
revoke execute on function public.texto_limpio(text, boolean) from public, anon;
grant execute on function public.texto_limpio(text, boolean) to authenticated;

-- 9.6 HU-09.4 · Guardar: la entrevista pendiente pasa a Entrevistado con sus datos. El servidor ya
--     revisó los datos (HU-09.5 a 09.7); la base igual los limpia como él (texto_limpio), exige los 5
--     obligatorios y los formatos (RN-10, reglas de la tabla) y que la fecha no sea posterior a hoy.
--     CB-17 · Gana el primero: si otra persona ya la guardó, no se pisa nada.
--     CB-24 · El MISMO guardado que llega dos veces es un ok; uno con OTROS datos no pisa lo guardado
--     (corregir es HU-11) y se avisa (PYA tanda 9).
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

-- 9.7 HU-11.1 · Corregir: una Entrevistado, dentro del plazo de 3 días (enmienda 9), si nadie la corrigió
--     mientras tanto (p_version, CB-17). El guardia pone "corregida por" y el historial lo anota.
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
-- 10. El pedido de rojo (HU-06.6, 06.7), Salió y Deshacer (HU-10) y lo que pregunta el formulario
--     (tanda 10, enmienda 6). Los pedidos vencidos (3 minutos) se aplican cada vez que alguien mira
--     (el servidor llama resolver_pedidos_vencidos antes de cada pantalla) y, en las funciones que
--     cambian algo, el de su entrevista (resolver_pedido_de). Siempre se aparta en el mismo orden:
--     el paciente, el pedido y la entrevista (PYA tanda 10: así dos personas a la vez no se traban).
-- ---------------------------------------------------------------------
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

-- Si el pedido pendiente de UNA entrevista ya pasó sus 3 minutos, pasa a rojo ahora. La llaman las
-- funciones que cambian algo, antes de apartar la entrevista (el orden de siempre: paciente, pedido, entrevista).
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
-- 11. Buscar por cédula o nombre (HU-13, tanda 13, enmienda 10). Solo lee: las entrevistas (en
--     cualquier estado) cuya cédula empieza por lo escrito o cuyo nombre lo contiene, las 50 más
--     recientes y si hay más. El servidor manda el nombre ya normalizado (como nombre_busqueda) y la
--     cédula sin puntos ni espacios (lib/buscar.js). CB-15: sin LIKE, "%" y "_" son texto normal.
-- ---------------------------------------------------------------------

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
  -- HU-13.4 · Al menos 3 caracteres, también aquí (el servidor ya lo mira); y un tope de largo.
  if char_length(coalesce(p_texto, '')) < 3 or char_length(p_texto) > 100
     or char_length(coalesce(p_cedula, '')) > 100 then
    raise exception 'Búsqueda no válida' using errcode = '22023';
  end if;

  -- 51 para saber si hay más de 50 (enmienda 10). Del censo más reciente al más antiguo (HU-13.2).
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'estado', r.estado, 'nombre', r.nombre, 'cedula', r.cedula,
           'piso', r.piso, 'cama', r.cama, 'censo_fecha', r.fecha
         ) order by r.fecha desc, r.id desc), '[]'::jsonb)
    into v_filas
  from (
    select i.id, i.estado, e.nombre, e.cedula,
           coalesce(i.piso_actual, c.piso) as piso, coalesce(i.cama_actual, c.cama) as cama, z.fecha
    from public.entrevistas i
    join public.candidatos c on c.id = i.candidato_id
    join public.censos z on z.id = c.censo_id
    join public.estancias e on e.id = i.estancia_id
    -- HU-13.1 · Basta 1 carácter de cédula: lo escrito ya tiene 3 ("1.2" busca las que empiezan por 12; PYA tanda 13).
    where (char_length(p_cedula) >= 1 and starts_with(e.cedula, p_cedula))
       or strpos(e.nombre_busqueda, p_texto) > 0
    order by z.fecha desc, i.id desc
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
