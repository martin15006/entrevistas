-- 15 · Buscar por cédula o nombre.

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
  if char_length(coalesce(p_texto, '')) < 3 or char_length(p_texto) > 100
     or char_length(coalesce(p_cedula, '')) > 100 then
    raise exception 'Búsqueda no válida' using errcode = '22023';
  end if;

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
