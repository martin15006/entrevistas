'use strict';

const { parseCookieHeader, serializeCookieHeader } = require('@supabase/ssr');
const { crearToken, leerToken, tokenValido } = require('../lib/csrf');
const { MENSAJES } = require('../lib/mensajes');

const COOKIE_CSRF = 'entrevistas_csrf';
const METODOS_QUE_CAMBIAN = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Cabeceras de seguridad. La CSP solo deja ejecutar JavaScript y CSS de nuestros archivos:
 * por eso las vistas no llevan <script> ni style="" en línea.
 */
function cabecerasSeguras({ produccion }) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  const cabeceras = {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };
  if (produccion) cabeceras['Strict-Transport-Security'] = 'max-age=31536000';
  return cabeceras;
}

function ponerCabeceras(opciones) {
  const cabeceras = cabecerasSeguras(opciones);
  return (req, res, next) => {
    res.set(cabeceras);
    next();
  };
}

/** Las páginas con datos de pacientes no se guardan en el navegador. */
function sinCache(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

/** Con HTTPS, el prefijo __Host- impide que otro subdominio plante una cookie falsa. */
function nombreSeguro(nombre, produccion) {
  return produccion ? `__Host-${nombre}` : nombre;
}

function opcionesPropias(produccion) {
  return { httpOnly: true, sameSite: 'lax', secure: produccion, path: '/' };
}

function leerCookie(req, nombre) {
  return parseCookieHeader(req.headers.cookie ?? '').find((cookie) => cookie.name === nombre)?.value;
}

function ponerCookie(res, nombre, valor, { produccion }) {
  res.appendHeader('Set-Cookie', serializeCookieHeader(nombre, valor, opcionesPropias(produccion)));
}

function borrarCookie(res, nombre, { produccion }) {
  res.appendHeader('Set-Cookie', serializeCookieHeader(nombre, '', { ...opcionesPropias(produccion), maxAge: 0 }));
}

function quiereJson(req) {
  return (req.get('accept') ?? '').includes('application/json');
}

function responderError(req, res, estado, mensaje) {
  res.status(estado);
  res.set('Cache-Control', 'no-store');
  if (quiereJson(req)) return res.json({ error: mensaje });
  return res.render('error', {
    titulo: 'Aviso',
    mensaje,
    cuenta: res.locals.cuenta ?? null,
    csrf: res.locals.csrf ?? '',
  });
}

function ponerToken(res, { claveFirma, produccion }) {
  const nuevo = crearToken(claveFirma);
  ponerCookie(res, nombreSeguro(COOKIE_CSRF, produccion), nuevo.cookie, { produccion });
  res.locals.csrf = nuevo.valor;
  return nuevo.valor;
}

/** Cambia el token al entrar y al salir: uno plantado antes del login deja de servir. */
function renovarToken(res, opciones) {
  return ponerToken(res, opciones);
}

function protegerFormularios({ claveFirma, produccion }) {
  const nombreCookie = nombreSeguro(COOKIE_CSRF, produccion);
  return (req, res, next) => {
    const cookie = leerCookie(req, nombreCookie);
    const valor = leerToken(cookie, claveFirma);
    if (valor) res.locals.csrf = valor;
    else ponerToken(res, { claveFirma, produccion });

    if (METODOS_QUE_CAMBIAN.has(req.method)) {
      const enviado = req.get('x-csrf-token') ?? req.body?._csrf;
      if (!tokenValido(enviado, cookie, claveFirma)) {
        return responderError(req, res, 403, MENSAJES.formularioVencido);
      }
    }
    return next();
  };
}

module.exports = {
  cabecerasSeguras,
  ponerCabeceras,
  sinCache,
  protegerFormularios,
  renovarToken,
  responderError,
  quiereJson,
  nombreSeguro,
  leerCookie,
  ponerCookie,
  borrarCookie,
  COOKIE_CSRF,
};
