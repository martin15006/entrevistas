-- 23 · Abrir una entrevista queda anotado («ver_entrevista», «ver_frenado»). Va después del 22.
alter table public.movimientos drop constraint movimientos_accion_check;
alter table public.movimientos add constraint movimientos_accion_check check (accion
in ('entrar', 'contrasena_equivocada', 'bloqueo', 'salir', 'sesion_vencida', 'subir_censo', 'guardar_entrevista', 'crear_cuenta', 'editar_cuenta',
'desactivar_cuenta', 'reactivar_cuenta', 'borrar_cuenta', 'restablecer_contrasena', 'cambiar_mi_contrasena', 'sin_permiso',
'descargar_registro', 'cambio_en_base', 'descargar_excel', 'ver_entrevista', 'ver_frenado'));

drop function public.anotar_movimiento(text, uuid, uuid, text, text, text, jsonb);

create or replace function public.anotar_movimiento(p_accion text, p_por uuid, p_cuenta uuid, p_cuenta_nombre text, p_correo text, p_ip text, p_detalle jsonb, p_entrevista bigint default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.movimientos (accion, por, por_nombre, por_rol, cuenta, cuenta_nombre, correo, ip, detalle, entrevista_id, candidato_id)
  select p_accion, p_por, yo.nombre, yo.rol, p_cuenta, coalesce(p_cuenta_nombre, otra.nombre), left(p_correo, 254), left(p_ip, 64), p_detalle, i.id, i.candidato_id
  from (select 1) as x
  left join public.perfiles yo on yo.id = p_por
  left join public.perfiles otra on otra.id = p_cuenta
  left join public.entrevistas i on i.id = p_entrevista;
$$;
revoke execute on function public.anotar_movimiento(text, uuid, uuid, text, text, text, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.anotar_movimiento(text, uuid, uuid, text, text, text, jsonb, bigint) to service_role;
