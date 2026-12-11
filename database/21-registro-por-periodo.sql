-- 21 · El registro por día o por mes, y descargar lo que se está viendo (enmienda 22: HU-17.1, 17.2, 17.5). Va después del 20.

drop function public.registro_del_dia(date);
drop function public.descargar_registro(integer);

-- Un día (desde = hasta) o un mes. Trae también los meses que tienen movimientos, para la lista.
create or replace function public.registro_entre(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select public.es_desarrollador()) then
    raise exception 'Solo el Desarrollador ve el registro' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception 'Periodo no válido' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'desde', p_desde,
    'hasta', p_hasta,
    'hoy', public.hoy_colombia(),
    'meses', (select coalesce(jsonb_agg(m.mes order by m.mes desc), '[]'::jsonb)
              from (select distinct to_char(t.en at time zone 'America/Bogota', 'YYYY-MM') as mes
                    from (select en from public.movimientos union all select en from public.historial) as t
                    order by 1 desc
                    limit 60) as m),
    'filas', public.filas_del_registro(p_desde::timestamp at time zone 'America/Bogota', (p_hasta + 1)::timestamp at time zone 'America/Bogota'));
end;
$$;
revoke execute on function public.registro_entre(date, date) from public, anon;
grant execute on function public.registro_entre(date, date) to authenticated;

-- Hasta un año. La descarga queda anotada (HU-17.4).
create or replace function public.descargar_registro(p_desde date, p_hasta date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.es_desarrollador()) then
    raise exception 'Solo el Desarrollador descarga el registro' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception 'Periodo no válido' using errcode = '22023';
  end if;
  insert into public.movimientos (accion, por, por_nombre, por_rol, ip, detalle)
  select 'descargar_registro', p.id, p.nombre, p.rol, public.ip_de_la_peticion(), jsonb_build_object('desde', p_desde, 'hasta', p_hasta)
  from public.perfiles p
  where p.id = (select auth.uid());
  return jsonb_build_object(
    'desde', p_desde,
    'hasta', p_hasta,
    'filas', public.filas_del_registro(p_desde::timestamp at time zone 'America/Bogota', (p_hasta + 1)::timestamp at time zone 'America/Bogota'));
end;
$$;
revoke execute on function public.descargar_registro(date, date) from public, anon;
grant execute on function public.descargar_registro(date, date) to authenticated;
