'use strict';

// Única puerta a la base de datos: todas las consultas pasan por aquí, con la sesión de la persona.

// Si la base se trabó con otra persona, se intenta una vez más.
const OTRA_VEZ = new Set(['40P01', '40001']);

function crearDatos(cliente) {
  async function rpc(nombre, argumentos) {
    let { data, error } = await cliente.rpc(nombre, argumentos);
    if (error && OTRA_VEZ.has(error.code)) ({ data, error } = await cliente.rpc(nombre, argumentos));
    if (error) throw error;
    return data;
  }

  /** Aplica los pedidos de rojo vencidos (pasaron 3 minutos). */
  const resolverPedidos = () => rpc('resolver_pedidos_vencidos', {});
  const leer = async (nombre, argumentos) => {
    await resolverPedidos();
    return rpc(nombre, argumentos);
  };

  async function censoDelDia(fecha) {
    const { data, error } = await cliente.from('censos').select('id, fecha').eq('fecha', fecha).maybeSingle();
    if (error) throw error;
    return data;
  }

  return {
    /** El perfil de quien tiene la sesión: el rol de las demás cuentas no se puede leer (enmienda 21). */
    async perfilDe(id) {
      const perfil = await rpc('mi_perfil', {});
      return perfil && perfil.id === id ? perfil : null;
    },

    /** Solo un Desarrollador (HU-17): un día (desde = hasta) o un mes, "AAAA-MM-DD". */
    registroEntre: (desde, hasta) => rpc('registro_entre', { p_desde: desde, p_hasta: hasta }),
    /** Hasta un año. La base anota la descarga. */
    descargarRegistro: (desde, hasta) => rpc('descargar_registro', { p_desde: desde, p_hasta: hasta }),

    hojaDelDia: (fecha, hoja) => rpc('hoja_del_dia', { p_fecha: fecha, p_hoja: hoja }),

    censoDelDia,

    guardarCenso: (fecha, filas) => rpc('guardar_censo', { p_fecha: fecha, p_filas: filas }),

    /** fecha null = el censo más reciente. */
    revisionDelCenso: (fecha) => leer('revision_del_censo', { p_fecha: fecha ?? null }),

    decidirCandidato: (id, decision, desde, desdeEn, pedir = false) => rpc('decidir_candidato', {
      p_candidato: id, p_decision: decision, p_desde: desde ?? null, p_desde_en: desdeEn ?? null, p_pedir: pedir === true,
    }),

    pedidoRojo: (id) => leer('pedido_rojo', { p_pedido: id }),
    responderPedido: (id, confirmar) => rpc('responder_pedido_rojo', { p_pedido: id, p_confirmar: confirmar === true }),
    retirarPedido: (id) => rpc('retirar_pedido_rojo', { p_pedido: id }),
    resolverPedidos,

    /** fecha null = hoy. */
    entrevistasDelDia: (fecha) => leer('entrevistas_del_dia', { p_fecha: fecha ?? null }),

    verEntrevista: (id) => leer('ver_entrevista', { p_id: id }),

    buscarEntrevistas: (nombre, cedula) => leer('buscar_entrevistas', { p_texto: nombre, p_cedula: cedula }),

    estadoDeEntrevista: (id) => leer('estado_de_entrevista', { p_id: id }),

    abrirEntrevista: (id, igual = false) => rpc('abrir_entrevista', { p_id: id, p_igual: igual === true }),

    soltarEntrevista: (id, desde) => rpc('soltar_entrevista', { p_id: id, p_desde: desde }),

    soltarMisEntrevistas: () => rpc('soltar_mis_entrevistas', {}),

    guardarEntrevista: (id, datos) => rpc('guardar_entrevista', { p_id: id, p_datos: datos }),

    corregirEntrevista: (id, datos, version) => rpc('corregir_entrevista', { p_id: id, p_datos: datos, p_version: version }),

    /** Un paciente que no está en el censo: el paciente y su entrevista en un solo paso. */
    guardarEntrevistaSinCenso: (paciente, datos) => rpc('guardar_entrevista_sin_censo', { p_paciente: paciente, p_datos: datos }),

    corregirEntrevistaSinCenso: (id, paciente, datos, version) => rpc('corregir_entrevista_sin_censo', {
      p_id: id, p_paciente: paciente, p_datos: datos, p_version: version,
    }),

    marcarSalio: (id) => rpc('marcar_salio', { p_id: id }),
    deshacerSalio: (id) => rpc('deshacer_salio', { p_id: id }),
  };
}

/**
 * Las cuentas, con el cliente de administración: solo para la pantalla Usuarios, después de que el
 * servidor comprobó que quien actúa es administrador. La base lo vuelve a mirar (p_por).
 */
function crearDatosDeCuentas(admin) {
  async function rpc(nombre, argumentos) {
    const { data, error } = await admin.rpc(nombre, argumentos);
    if (error) throw error;
    return data;
  }

  return {
    listaDeCuentas: () => rpc('lista_de_cuentas', {}),

    async cuenta(id) {
      const [cuenta] = await rpc('lista_de_cuentas', { p_cuenta: id });
      return cuenta ?? null;
    },

    /** 'ok', 'correo_repetido' o 'sin_permiso'. Si el perfil no se guarda, la cuenta de Supabase se borra. */
    async crearCuenta(por, { nombre, correo, rol, contrasena }) {
      const { data, error } = await admin.auth.admin.createUser({ email: correo, password: contrasena, email_confirm: true });
      if (error) {
        if (error.code === 'email_exists' || error.code === 'user_already_exists') return 'correo_repetido';
        throw error;
      }
      const id = data.user.id;
      let resultado;
      try {
        resultado = await rpc('crear_perfil', { p_por: por, p_cuenta: id, p_nombre: nombre, p_correo: correo, p_rol: rol });
      } catch (errorPerfil) {
        await admin.auth.admin.deleteUser(id);
        throw errorPerfil;
      }
      if (resultado !== 'ok') await admin.auth.admin.deleteUser(id);
      return resultado;
    },

    /** null = no cambia. 'ok', 'sin_permiso', 'no_existe', 'propia' o 'ultimo_admin'. */
    cambiarCuenta: (por, id, { nombre = null, rol = null, activo = null }) => rpc('cambiar_cuenta', {
      p_por: por, p_cuenta: id, p_nombre: nombre, p_rol: rol, p_activo: activo,
    }),

    /** 'ok', 'sin_permiso', 'no_existe', 'propia' o 'con_actividad'. */
    borrarCuenta: (por, id) => rpc('borrar_cuenta', { p_por: por, p_cuenta: id }),

    /** La de otra persona: queda temporal (RN-15) y se le cierran todas las sesiones. */
    async restablecerContrasena(id, contrasena) {
      // Se marca antes de cambiarla: si algo falla después, a lo sumo pide cambiarla otra vez.
      await rpc('marcar_contrasena_temporal', { p_cuenta: id, p_temporal: true });
      const { error } = await admin.auth.admin.updateUserById(id, { password: contrasena });
      if (error) throw error;
      await rpc('cerrar_otras_sesiones', { p_cuenta: id, p_conservar: null });
    },

    /**
     * La propia, con la sesión de quien la cambia: con la llave del servidor, Supabase cerraría también la de este equipo.
     * 'ok', o 'igual' si la nueva es la que ya tenía.
     */
    async cambiarMiContrasena(sesion, id, contrasena, conservar = null) {
      const { error } = await sesion.auth.updateUser({ password: contrasena });
      if (error?.code === 'same_password') return 'igual';
      if (error) throw error;
      // Por si Supabase no las cerró: las de los otros equipos, sin tocar la de este.
      if (conservar) await rpc('cerrar_otras_sesiones', { p_cuenta: id, p_conservar: conservar });
      await rpc('marcar_contrasena_temporal', { p_cuenta: id, p_temporal: false });
      return 'ok';
    },
  };
}

module.exports = { crearDatos, crearDatosDeCuentas };
