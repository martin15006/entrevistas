-- 17 · La contraseña temporal: hasta cambiarla, la cuenta solo usa «Mi cuenta» (solo el servidor la cambia).

alter table public.perfiles add column if not exists contrasena_temporal boolean not null default false;

-- Cada quien la lee al pedir su perfil; nadie la puede cambiar desde la página.
grant select (contrasena_temporal) on public.perfiles to authenticated;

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
  -- La contraseña la puso el administrador: es temporal hasta que la persona la cambie.
  insert into public.perfiles (id, nombre, correo, rol, activo, contrasena_temporal)
  values (p_cuenta, p_nombre, p_correo, p_rol, true, true);
  return 'ok';
exception
  when unique_violation then return 'correo_repetido';
end;
$$;
revoke execute on function public.crear_perfil(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.crear_perfil(uuid, uuid, text, text, text) to service_role;

create or replace function public.marcar_contrasena_temporal(p_cuenta uuid, p_temporal boolean)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.perfiles set contrasena_temporal = p_temporal where id = p_cuenta;
$$;
revoke execute on function public.marcar_contrasena_temporal(uuid, boolean) from public, anon, authenticated;
grant execute on function public.marcar_contrasena_temporal(uuid, boolean) to service_role;
