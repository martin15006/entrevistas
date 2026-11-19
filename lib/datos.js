'use strict';

// La única puerta a la base de datos. Las rutas nunca le hablan a Supabase directo:
// piden los datos aquí. Así cada consulta vive en un solo lugar y, en las pruebas,
// esta puerta se cambia por una falsa (test/ayudantes/datos-falsos.js).
// Todo se hace con la sesión de la persona: el RLS y los guardias de la base aplican.
//
// Va creciendo con cada historia.

// La base se trabó un instante con otra persona (40P01) o algo cambió en el medio (40001): la base
// deshizo TODO lo de esa llamada, así que se puede intentar otra vez, una sola (PYA tanda 10).
const OTRA_VEZ = new Set(['40P01', '40001']);

function crearDatos(cliente) {
  /** Llama a una función de la base y devuelve lo que responde (o lanza su error). */
  async function rpc(nombre, argumentos) {
    let { data, error } = await cliente.rpc(nombre, argumentos);
    if (error && OTRA_VEZ.has(error.code)) ({ data, error } = await cliente.rpc(nombre, argumentos));
    if (error) throw error;
    return data;
  }

  /**
   * HU-06.7 · Los pedidos de rojo que pasaron sus 3 minutos sin respuesta pasan a rojo (database/11).
   * Se llama antes de leer una pantalla: así nadie ve un pedido que ya venció.
   */
  const resolverPedidos = () => rpc('resolver_pedidos_vencidos', {});
  /** Lee una pantalla después de aplicar los pedidos vencidos. */
  const leer = async (nombre, argumentos) => {
    await resolverPedidos();
    return rpc(nombre, argumentos);
  };

  /** El censo de una fecha ('AAAA-MM-DD'), o null si no se ha subido. */
  async function censoDelDia(fecha) {
    const { data, error } = await cliente.from('censos').select('id, fecha').eq('fecha', fecha).maybeSingle();
    if (error) throw error;
    return data;
  }

  return {
    /** HU-01 · El perfil de una cuenta: nombre, rol y si está activa. null si no tiene perfil. */
    async perfilDe(id) {
      const { data, error } = await cliente
        .from('perfiles')
        .select('id, nombre, rol, activo')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },

    censoDelDia,

    /**
     * HU-04.2 · Guarda el censo del día y sus candidatos en un solo paso (database/05).
     * filas: lo que devuelve candidatosParaGuardar (lib/resumen-censo.js).
     * Devuelve { censo_id, censo_nuevo, agregados, ya_estaban }.
     */
    guardarCenso: (fecha, filas) => rpc('guardar_censo', { p_fecha: fecha, p_filas: filas }),

    /**
     * HU-05 · HU-06.6 · Todo lo de la pantalla de revisión en una sola consulta (database/11).
     * fecha null = el censo más reciente. Devuelve { dias, censo, candidatos, pendientes }.
     */
    revisionDelCenso: (fecha) => leer('revision_del_censo', { p_fecha: fecha ?? null }),

    /**
     * HU-06 · Decide en verde o rojo, o cambia la decisión (la única puerta, database/11).
     * desde y desdeEn: la decisión que la pantalla mostraba y su hora (null = sin decidir).
     * pedir: pedirle el rojo a la otra persona que está haciendo la entrevista (HU-06.6).
     * Devuelve { resultado, por, para, pedido, vence_en }.
     */
    decidirCandidato: (id, decision, desde, desdeEn, pedir = false) => rpc('decidir_candidato', {
      p_candidato: id, p_decision: decision, p_desde: desde ?? null, p_desde_en: desdeEn ?? null, p_pedir: pedir === true,
    }),

    /** HU-06.7 · Cómo va un pedido de rojo. null si no existe. */
    pedidoRojo: (id) => leer('pedido_rojo', { p_pedido: id }),
    /** HU-06.7 · Quien está haciendo la entrevista confirma (true) o cancela (false). Devuelve { resultado }. */
    responderPedido: (id, confirmar) => rpc('responder_pedido_rojo', { p_pedido: id, p_confirmar: confirmar === true }),
    /** HU-06.7 · Quien pidió el rojo lo retira. Devuelve { resultado }. */
    retirarPedido: (id) => rpc('retirar_pedido_rojo', { p_pedido: id }),
    resolverPedidos,

    /**
     * HU-08 · Todo lo de la pantalla "Entrevistas" en una consulta (database/11): las pendientes
     * (todas) y las entrevistadas y las que salieron ESE día (null = hoy en Colombia, enmienda 5).
     */
    entrevistasDelDia: (fecha) => leer('entrevistas_del_dia', { p_fecha: fecha ?? null }),

    /** HU-09.1 · HU-09.9 · Lo que muestra el formulario de una entrevista (database/11). null si no existe. */
    verEntrevista: (id) => leer('ver_entrevista', { p_id: id }),

    /**
     * HU-13 · Las entrevistas cuya cédula empieza por `cedula` o cuyo nombre contiene `nombre` (database/15):
     * { filas: [hasta 50, del censo más reciente al más antiguo], hay_mas }. Los dos ya preparados
     * por leerBusqueda (lib/buscar.js).
     */
    buscarEntrevistas: (nombre, cedula) => leer('buscar_entrevistas', { p_texto: nombre, p_cedula: cedula }),

    /** HU-06.7 · Lo que pregunta el formulario cada 10 segundos: { estado, pedido, rojo }. */
    estadoDeEntrevista: (id) => leer('estado_de_entrevista', { p_id: id }),

    /**
     * RN-13 · HU-09.9 · La deja "En curso" a nombre de quien la abre. Si otra persona la está
     * haciendo, solo con igual = true ("Abrir igual"). Devuelve { resultado, desde, por }.
     */
    abrirEntrevista: (id, igual = false) => rpc('abrir_entrevista', { p_id: id, p_igual: igual === true }),

    /** RN-13 · La suelta al salir del formulario, solo si es MI apertura (desde: la que dio abrir). */
    soltarEntrevista: (id, desde) => rpc('soltar_entrevista', { p_id: id, p_desde: desde }),

    /** RN-13 · Al cerrar sesión: suelta todas las que la cuenta tenía abiertas. */
    soltarMisEntrevistas: () => rpc('soltar_mis_entrevistas', {}),

    /**
     * HU-09.4 · CB-17 · La guarda y pasa a Entrevistado (la única puerta, database/11).
     * datos: lo que devuelve validarEntrevista (lib/reglas.js). Devuelve { resultado, por }.
     */
    guardarEntrevista: (id, datos) => rpc('guardar_entrevista', { p_id: id, p_datos: datos }),

    /**
     * HU-11.1 · Corrige una Entrevistado (la única puerta, database/13), hasta 3 días después de hecha.
     * version: la que tenía la pantalla al abrirse (CB-17). Devuelve { resultado, por, dia }.
     */
    corregirEntrevista: (id, datos, version) => rpc('corregir_entrevista', { p_id: id, p_datos: datos, p_version: version }),

    /** HU-10.1 · Una Pendiente pasa a Salió. Devuelve { resultado, por }. */
    marcarSalio: (id) => rpc('marcar_salio', { p_id: id }),
    /** HU-10.2 · Un Salió vuelve a Pendiente (hasta 3 días). Devuelve { resultado }. */
    deshacerSalio: (id) => rpc('deshacer_salio', { p_id: id }),
  };
}

module.exports = { crearDatos };
