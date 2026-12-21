-- 24 · Lo que pasa de 365 días se borra solo: borrar_lo_viejo(). Va después del 23.
alter table public.movimientos drop constraint movimientos_accion_check;
alter table public.movimientos add constraint movimientos_accion_check check (accion
in ('entrar', 'contrasena_equivocada', 'bloqueo', 'salir', 'sesion_vencida', 'subir_censo', 'guardar_entrevista', 'crear_cuenta', 'editar_cuenta',
'desactivar_cuenta', 'reactivar_cuenta', 'borrar_cuenta', 'restablecer_contrasena', 'cambiar_mi_contrasena', 'sin_permiso',
'descargar_registro', 'cambio_en_base', 'descargar_excel', 'ver_entrevista', 'ver_frenado', 'borro_datos_viejos'));

create or replace function public.borrar_lo_viejo()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_corte date := public.hoy_colombia() - 365;
  v_viejos bigint[];
  v_estancias bigint[];
  v_censos bigint;
  v_pacientes bigint;
  v_entrevistas bigint;
  v_movimientos bigint;
begin
  perform pg_advisory_xact_lock(hashtext('borrar_lo_viejo'));

  select coalesce(array_agg(c.id), '{}') into v_viejos
  from public.candidatos c
  left join public.censos z on z.id = c.censo_id
  left join public.entrevistas i on i.candidato_id = c.id
  where z.fecha < v_corte
     or (c.censo_id is null and i.creado_en < v_corte::timestamp at time zone 'America/Bogota');

  select coalesce(array_agg(distinct c.estancia_id), '{}') into v_estancias
  from public.candidatos c where c.id = any(v_viejos);

  perform set_config('entrevistas.limpiando_pruebas', 'si', true);

  delete from public.historial h where h.candidato_id = any(v_viejos);
  delete from public.pedidos_rojo p where p.candidato_id = any(v_viejos);
  delete from public.entrevistas i where i.candidato_id = any(v_viejos);
  get diagnostics v_entrevistas = row_count;
  delete from public.candidatos c where c.id = any(v_viejos);
  delete from public.censos z where z.fecha < v_corte;
  get diagnostics v_censos = row_count;
  delete from public.estancias e
  where e.id = any(v_estancias)
    and not exists (select 1 from public.candidatos c where c.estancia_id = e.id)
    and not exists (select 1 from public.entrevistas i where i.estancia_id = e.id);
  get diagnostics v_pacientes = row_count;
  delete from public.movimientos where en < v_corte::timestamp at time zone 'America/Bogota';
  get diagnostics v_movimientos = row_count;

  perform set_config('entrevistas.limpiando_pruebas', '', true);

  if v_censos + v_pacientes + v_entrevistas + v_movimientos > 0 then
    insert into public.movimientos (accion, detalle) values ('borro_datos_viejos', jsonb_build_object('censos', v_censos, 'pacientes', v_pacientes, 'entrevistas', v_entrevistas, 'movimientos', v_movimientos));
  end if;

  return jsonb_build_object('censos', v_censos, 'pacientes', v_pacientes, 'entrevistas', v_entrevistas, 'movimientos', v_movimientos);
end;
$$;
revoke execute on function public.borrar_lo_viejo() from public, anon, authenticated;
grant execute on function public.borrar_lo_viejo() to service_role;
