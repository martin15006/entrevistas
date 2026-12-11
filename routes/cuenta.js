'use strict';

const express = require('express');
const { MENSAJES } = require('../lib/mensajes');
const { registrarError } = require('../lib/registro');
const { revisarMiContrasena, contrasenaCorrecta, crearContadorDeFallos, idDeSesion } = require('../lib/cuentas');
const { renovarToken } = require('../middleware/seguridad');
const { cerrarSesionLocal, MI_CUENTA } = require('../middleware/sesion');

const ROLES = { administrador: 'Administrador', usuario: 'Usuario', desarrollador: 'Desarrollador' };

// `fallos` es el mismo contador de Usuarios: los intentos de las dos pantallas se suman.
function crearRutasDeCuenta({
  clientes, sesion, claveFirma, produccion, reloj = Date.now, fabricaDeCuentas, fallos = crearContadorDeFallos({ reloj }),
}) {
  const rutas = express.Router();
  const cuentas = () => fabricaDeCuentas(clientes);

  /** `yo` undefined = se lee aquí; null = no se pudo leer (se muestra lo que ya se sabe). */
  async function pintar(req, res, estado, { yo, aviso = null, error = null } = {}) {
    const datos = yo === undefined ? await cuentas().cuenta(req.cuenta.id) : yo;
    return res.status(estado).render('cuenta', {
      titulo: 'Mi cuenta',
      pagina: 'cuenta',
      cuenta: req.cuenta,
      datos: {
        nombre: datos?.nombre ?? req.cuenta.nombre,
        correo: datos?.correo ?? '',
        rol: ROLES[req.cuenta.rol] ?? req.cuenta.rol,
      },
      temporal: req.cuenta.contrasenaTemporal ? MENSAJES.contrasenaTemporal : null,
      aviso,
      error,
    });
  }

  rutas.get(MI_CUENTA, (req, res) => {
    const aviso = req.query.aviso === 'cambiada' && !req.cuenta.contrasenaTemporal ? MENSAJES.contrasenaCambiada : null;
    return pintar(req, res, 200, { aviso });
  });

  rutas.post(MI_CUENTA, async (req, res) => {
    const revision = revisarMiContrasena(req.body);
    if (revision.error) return pintar(req, res, 400, { error: revision.error });
    // Vacía o demasiado larga: ni se le pregunta a Supabase ni cuenta como intento.
    if (!revision.actual) return pintar(req, res, 403, { error: MENSAJES.contrasenaActualIncorrecta });

    let yo = null;
    let bien;
    try {
      yo = await cuentas().cuenta(req.cuenta.id);
      bien = Boolean(yo) && await contrasenaCorrecta(clientes.desechable(), yo.correo, revision.actual);
    } catch (error) {
      registrarError('Mi cuenta · comprobar la contraseña actual', error);
      return pintar(req, res, 503, { yo, error: MENSAJES.inesperado });
    }
    if (!bien) {
      await sesion.anotar(req, 'contrasena_equivocada', { por: req.cuenta.id, detalle: { donde: 'mi_cuenta' } });
      if (fallos.fallo(req.cuenta.id)) {
        await sesion.anotar(req, 'bloqueo', { por: req.cuenta.id, detalle: { donde: 'mi_cuenta' } });
        await cerrarSesionLocal(req.supabase, { clientes, usuarioId: req.cuenta.id, req, res });
        sesion.olvidarActividad(res);
        renovarToken(res, { claveFirma, produccion });
        return res.redirect(303, '/login?motivo=intentos');
      }
      return pintar(req, res, 403, { yo, error: MENSAJES.contrasenaActualIncorrecta });
    }
    fallos.acierto(req.cuenta.id);

    // La sesión de este equipo sigue; las de los otros equipos se cierran, y deja de ser temporal.
    const { data } = await req.supabase.auth.getSession();
    const conservar = idDeSesion(data?.session?.access_token);
    const resultado = await cuentas().cambiarMiContrasena(req.supabase, req.cuenta.id, revision.nueva, conservar);
    if (resultado === 'igual') return pintar(req, res, 400, { yo, error: MENSAJES.contrasenaIgual });
    await sesion.anotar(req, 'cambiar_mi_contrasena', { por: req.cuenta.id, cuenta: req.cuenta.id });
    return res.redirect(303, `${MI_CUENTA}?aviso=cambiada`);
  });

  return rutas;
}

module.exports = { crearRutasDeCuenta };
