-- 22 · El Excel de un día: hoja_del_dia, y el registro anota las descargas. Va después del 21.
alter table public.movimientos drop constraint movimientos_accion_check;
alter table public.movimientos add constraint movimientos_accion_check check (accion
in ('entrar', 'contrasena_equivocada', 'bloqueo', 'salir', 'sesion_vencida', 'subir_censo', 'guardar_entrevista', 'crear_cuenta', 'editar_cuenta',
'desactivar_cuenta', 'reactivar_cuenta', 'borrar_cuenta', 'restablecer_contrasena', 'cambiar_mi_contrasena', 'sin_permiso',
'descargar_registro', 'cambio_en_base', 'descargar_excel'));

create or replace function public.hoja_del_dia(p_fecha date, p_hoja text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select coalesce(jsonb_agg(f.fila order by f.orden_servicio, f.servicio,
    length(f.cama), f.cama), '[]'::jsonb)
      from (
        select
          coalesce(i.piso_actual, c.piso) as servicio,
          coalesce(i.cama_actual, c.cama) as cama,
          case
            when coalesce(i.piso_actual, c.piso) ilike 'observ%' then 1
            when coalesce(i.piso_actual, c.piso) ilike 'uci%' then 3
            else 2
          end as orden_servicio,
          jsonb_build_object(
            'servicio', coalesce(i.piso_actual, c.piso),
            'cama', coalesce(i.cama_actual, c.cama),
            'cedula', e.cedula,
            'nombre', e.nombre,
            'edad', i.edad,
            'fecha_accidente', i.fecha_accidente,
            'hora_accidente', i.hora_accidente,
            'lugar', i.lugar,
            'direccion', i.direccion,
            'telefono', i.telefono,
            'tipo_declaracion', i.tipo_declaracion,
            'relato', i.relato,
            'placa', i.placa,
            'placa_no_sabe', i.placa_no_sabe,
            'salio_en', i.salio_en,
            'salio_por', ps.nombre
          ) as fila
        from public.entrevistas i
        join public.candidatos c on c.id = i.candidato_id
        join public.estancias e on e.id = i.estancia_id
        left join public.perfiles ps on ps.id = i.salio_por
        where (p_hoja = 'entrevistados' and i.estado = 'entrevistado'
                and i.entrevistado_en >= p_fecha::timestamp at time zone 'America/Bogota'
                and i.entrevistado_en < (p_fecha + 1)::timestamp at time zone
                'America/Bogota')
                or (p_hoja = 'salieron' and i.estado = 'salio'
                    and i.salio_en >= p_fecha::timestamp at time zone 'America/Bogota'
                    and i.salio_en < (p_fecha + 1)::timestamp at time zone 'America/Bogota')
      ) as f;
      $$;
      revoke execute on function public.hoja_del_dia(date, text) from public, anon;
      grant execute on function public.hoja_del_dia(date, text) to authenticated;