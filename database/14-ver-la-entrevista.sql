-- =====================================================================
-- Entrevistas · 14 · Ver una entrevista (HU-14, tanda 12)
-- Historial: decimocuarto paso, se aplica DESPUÉS de 13-corregir-la-entrevista.sql.
-- Para una base NUEVA no se usa este archivo: se pega database/global.sql (CL-11).
--
-- ver_entrevista (solo lee) trae también quién marcó "Salió" y cuándo, para la línea del estado de
-- HU-14.5: "Salió · Lo marcó [nombre] el [fecha hora]" (aclaración de Martín, 2026-11-19).
-- =====================================================================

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
