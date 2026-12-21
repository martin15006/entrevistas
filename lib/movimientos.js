'use strict';

// El registro de movimientos (RN-16): lo que pasa por el servidor se anota con la llave del servidor,
// porque un intento de entrar todavía no tiene sesión.

const { registrarError } = require('./registro');
const { ipDe } = require('./supabase');

const ACCIONES = new Set([
  'entrar', 'contrasena_equivocada', 'bloqueo', 'salir', 'sesion_vencida',
  'crear_cuenta', 'editar_cuenta', 'desactivar_cuenta', 'reactivar_cuenta', 'borrar_cuenta',
  'restablecer_contrasena', 'cambiar_mi_contrasena', 'sin_permiso', 'descargar_excel', 'ver_entrevista', 'ver_frenado',
]);

/**
 * anotar(req, accion, { por, cuenta, cuentaNombre, correo, detalle, entrevista }).
 * Si falla, se registra el error y la persona sigue: el registro no frena el trabajo.
 */
function crearAnotador(clientes) {
  return async function anotar(req, accion, { por = null, cuenta = null, cuentaNombre = null, correo = null, detalle = null, entrevista = null } = {}) {
    if (!ACCIONES.has(accion)) throw new Error(`Acción del registro desconocida: ${accion}`);
    try {
      const { error } = await clientes.admin().rpc('anotar_movimiento', {
        p_accion: accion,
        p_por: por,
        p_cuenta: cuenta,
        p_cuenta_nombre: cuentaNombre,
        p_correo: correo,
        p_ip: ipDe(req),
        p_detalle: detalle,
        ...(entrevista === null ? {} : { p_entrevista: entrevista }),
      });
      if (error) throw error;
    } catch (error) {
      registrarError(`anotar ${accion}`, error);
    }
  };
}

module.exports = { crearAnotador, ACCIONES };
