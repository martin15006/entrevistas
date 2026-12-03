-- 16 · Cuentas: la pantalla Usuarios (solo el servidor, con la llave secreta).

-- Una cuenta tiene actividad si la base guarda algo hecho por ella: esa no se borra, se desactiva.
create or replace function public.cuenta_con_actividad(p_cuenta uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.censos where subido_por = p_cuenta)
      or exists (select 1 from public.candidatos where decidido_por = p_cuenta)
      or exists (select 1 from public.entrevistas
                 where p_cuenta in (creado_por, entrevistado_por, corregido_por, salio_por, en_curso_por, en_curso_previo_por))
      or exists (select 1 from public.historial where por = p_cuenta)
      or exists (select 1 from public.pedidos_rojo where p_cuenta in (pedido_por, para, respondido_por));
$$;
revoke execute on function public.cuenta_con_actividad(uuid) from public, anon, authenticated;
grant execute on function public.cuenta_con_actividad(uuid) to service_role;

-- p_cuenta null = todas.
create or replace function public.lista_de_cuentas(p_cuenta uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'nombre', p.nombre, 'correo', p.correo, 'rol', p.rol, 'activo', p.activo,
           'con_actividad', public.cuenta_con_actividad(p.id)
         ) order by lower(p.nombre), p.id), '[]'::jsonb)
  from public.perfiles p
  where p_cuenta is null or p.id = p_cuenta;
$$;
revoke execute on function public.lista_de_cuentas(uuid) from public, anon, authenticated;
grant execute on function public.lista_de_cuentas(uuid) to service_role;

-- La cuenta de Supabase Auth ya la creó el servidor; si esto no da 'ok', el servidor la borra.
create or replace function public.crear_perfil(p_por uuid, p_cuenta uuid, p_nombre text, p_correo text, p_rol text)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (select 1 from public.perfiles where id = p_por and rol = 'administrador' and activo) then
    return 'sin_permiso';
  end if;
  insert into public.perfiles (id, nombre, correo, rol, activo) values (p_cuenta, p_nombre, p_correo, p_rol, true);
  return 'ok';
exception
  when unique_violation then return 'correo_repetido';
end;
$$;
revoke execute on function public.crear_perfil(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.crear_perfil(uuid, uuid, text, text, text) to service_role;

-- Nombre, rol o activa (null = no cambia).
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
  if not exists (select 1 from public.perfiles where id = p_por and rol = 'administrador' and activo) then
    return 'sin_permiso';
  end if;
  select * into v_actual from public.perfiles where id = p_cuenta for update;
  if not found then return 'no_existe'; end if;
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
revoke execute on function public.cambiar_cuenta(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.cambiar_cuenta(uuid, uuid, text, text, boolean) to service_role;

-- Borra la cuenta de Supabase Auth; su perfil se va con ella.
create or replace function public.borrar_cuenta(p_por uuid, p_cuenta uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.perfiles where rol = 'administrador' and activo order by id for update;
  if not exists (select 1 from public.perfiles where id = p_por and rol = 'administrador' and activo) then
    return 'sin_permiso';
  end if;
  if p_cuenta = p_por then return 'propia'; end if;
  -- Apartarla impide que alguien le agregue actividad mientras se revisa.
  perform 1 from public.perfiles where id = p_cuenta for update;
  if not found then return 'no_existe'; end if;
  if public.cuenta_con_actividad(p_cuenta) then return 'con_actividad'; end if;
  delete from auth.users where id = p_cuenta;
  return 'ok';
exception
  when foreign_key_violation then return 'con_actividad';
end;
$$;
revoke execute on function public.borrar_cuenta(uuid, uuid) from public, anon, authenticated;
grant execute on function public.borrar_cuenta(uuid, uuid) to service_role;

-- Al cambiar una contraseña: cierra las sesiones de esa cuenta menos p_conservar (la de este equipo, o null = todas).
create or replace function public.cerrar_otras_sesiones(p_cuenta uuid, p_conservar uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.sessions where user_id = p_cuenta and id is distinct from p_conservar;
$$;
revoke execute on function public.cerrar_otras_sesiones(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cerrar_otras_sesiones(uuid, uuid) to service_role;
