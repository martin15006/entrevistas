'use strict';

const { parseCookieHeader, serializeCookieHeader } = require('@supabase/ssr');
const { crearDatos } = require('../lib/datos');
const { crearMarca, sigueActiva } = require('../lib/inactividad');
const { MENSAJES } = require('../lib/mensajes');
const { registrarError } = require('../lib/registro');
const { crearAnotador } = require('../lib/movimientos');
const { leerCookie, ponerCookie, borrarCookie, nombreSeguro, quiereJson, responderError } = require('./seguridad');

const COOKIE_ACTIVIDAD = 'entrevistas_actividad';
const MI_CUENTA = '/cuenta';

/**
 * Cierra la sesión solo en este equipo (signOut() a secas la cierra en todos).
 * Si Supabase falla, el servidor la cierra con su llave: nunca queda viva a escondidas.
 */
async function cerrarSesionLocal(supabase, { clientes, usuarioId, req, res } = {}) {
  let fallo = false;
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    fallo = Boolean(error);
  } catch {
    fallo = true;
  }
  if (!fallo) return;

  if (clientes && usuarioId) {
    try {
      await clientes.admin().rpc('cerrar_sesiones', { p_usuario: usuarioId });
    } catch (error) {
      registrarError('cerrar sesiones de respaldo', error);
    }
  }
  if (req && res) {
    for (const { name } of parseCookieHeader(req.headers.cookie ?? '')) {
      if (name.startsWith('sb-') || name.startsWith('__Host-sb-')) {
        res.appendHeader('Set-Cookie', serializeCookieHeader(name, '', { path: '/', maxAge: 0 }));
      }
    }
  }
}

function crearSesion({ clientes, claveFirma, produccion, reloj = Date.now, fabricaDeDatos = crearDatos, anotar = crearAnotador(clientes) }) {
  const cookieActividad = nombreSeguro(COOKIE_ACTIVIDAD, produccion);

  const marcarActividad = (res, usuarioId) => {
    ponerCookie(res, cookieActividad, crearMarca(reloj(), claveFirma, usuarioId), { produccion });
  };
  const olvidarActividad = (res) => borrarCookie(res, cookieActividad, { produccion });

  function sacar(req, res, motivo) {
    if (quiereJson(req)) return res.status(401).json({ error: MENSAJES.sesionVencida, codigo: 'sesion' });
    return res.redirect(303, motivo ? `/login?motivo=${motivo}` : '/login');
  }

  async function requiereSesion(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const supabase = clientes.porPeticion(req, res);

    // getUser() pregunta a Supabase si la sesión sigue existiendo (getSession() solo leería la cookie).
    const { data, error } = await supabase.auth.getUser();
    const usuario = error ? null : data?.user ?? null;
    if (!usuario) return sacar(req, res);

    const cerrar = () => cerrarSesionLocal(supabase, { clientes, usuarioId: usuario.id, req, res });

    // La marca tiene que ser de esta cuenta y de hace menos de 8 horas.
    if (!sigueActiva(leerCookie(req, cookieActividad), reloj(), claveFirma, usuario.id)) {
      await anotar(req, 'sesion_vencida', { por: usuario.id });
      await cerrar();
      olvidarActividad(res);
      return sacar(req, res, 'inactividad');
    }

    const datos = fabricaDeDatos(supabase);
    let perfil;
    try {
      perfil = await datos.perfilDe(usuario.id);
    } catch (errorPerfil) {
      return next(errorPerfil);
    }
    if (!perfil || !perfil.activo) {
      await cerrar();
      olvidarActividad(res);
      return sacar(req, res, 'desactivada');
    }

    marcarActividad(res, usuario.id);
    req.cuenta = { id: perfil.id, nombre: perfil.nombre, rol: perfil.rol, contrasenaTemporal: perfil.contrasena_temporal === true };
    res.locals.cuenta = req.cuenta;
    req.supabase = supabase;
    req.datos = datos;
    // Con la contraseña temporal solo se llega a «Mi cuenta»: lo demás vuelve ahí sin hacer nada.
    if (req.cuenta.contrasenaTemporal && req.path !== MI_CUENTA) {
      if (quiereJson(req)) return res.status(403).json({ error: MENSAJES.contrasenaTemporal, ir: MI_CUENTA });
      return res.redirect(303, MI_CUENTA);
    }
    return next();
  }

  return { requiereSesion, marcarActividad, olvidarActividad, anotar };
}

/**
 * Solo pasan los roles indicados, leídos de la tabla perfiles (nunca de algo que la persona pueda cambiar).
 * Va después de requiereSesion.
 */
function requiereRol(...roles) {
  return (req, res, next) => {
    if (roles.includes(req.cuenta?.rol)) return next();
    return responderError(req, res, 403, MENSAJES.sinPermiso);
  };
}

module.exports = { crearSesion, requiereRol, cerrarSesionLocal, COOKIE_ACTIVIDAD, MI_CUENTA };
