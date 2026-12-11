'use strict';

// Los clientes de Supabase. Solo este archivo conoce las llaves.

const { createClient } = require('@supabase/supabase-js');
const { createServerClient, parseCookieHeader, serializeCookieHeader } = require('@supabase/ssr');

const SIN_GUARDAR_SESION = { autoRefreshToken: false, persistSession: false };

const CABECERA_IP = 'x-entrevistas-ip';

/** La IP de quien usa la app (con `trust proxy`, la de su equipo y no la del proxy). */
const ipDe = (req) => String(req?.ip ?? '').slice(0, 64);

/**
 * Las cookies de la sesión: el JavaScript de la página no las lee, no viajan desde otras páginas
 * y con HTTPS van cifradas.
 */
function opcionesCookie({ produccion }) {
  return { httpOnly: true, sameSite: 'lax', secure: produccion, path: '/' };
}

// En segundos.
const OCHO_HORAS = 8 * 60 * 60;

/**
 * Las opciones de Supabase para guardar una cookie, con nuestras reglas: duran como máximo 8 horas
 * (un maxAge de 0 se respeta: así Supabase la borra al cerrar sesión).
 */
function ajustarOpcionesCookie(opciones = {}, { produccion }) {
  const maxAge = opciones.maxAge === 0 ? 0 : Math.min(opciones.maxAge ?? OCHO_HORAS, OCHO_HORAS);
  return { ...opciones, ...opcionesCookie({ produccion }), maxAge };
}

function crearClientes({ url, llavePublicable, llaveSecreta }, { produccion = false } = {}) {
  let admin = null;

  return {
    porPeticion(req, res) {
      return createServerClient(url, llavePublicable, {
        // Con HTTPS, las cookies llevan el prefijo __Host-: otro subdominio no puede plantar una sesión falsa.
        ...(produccion ? { cookieOptions: { name: '__Host-sb-entrevistas' } } : {}),
        // La base anota desde qué equipo se hizo cada cosa (RN-16).
        global: { headers: { [CABECERA_IP]: ipDe(req) } },
        cookies: {
          getAll: () => parseCookieHeader(req.headers.cookie ?? ''),
          setAll(cookies, cabeceras) {
            for (const { name, value, options } of cookies) {
              res.appendHeader('Set-Cookie', serializeCookieHeader(name, value, ajustarOpcionesCookie(options, { produccion })));
            }
            for (const [clave, valor] of Object.entries(cabeceras ?? {})) res.setHeader(clave, valor);
          },
        },
      });
    },

    /** Cliente de administración: llave secreta, se salta las reglas. Nunca para contraseñas. */
    admin() {
      admin ??= createClient(url, llaveSecreta, { auth: SIN_GUARDAR_SESION });
      return admin;
    },

    /**
     * Cliente de un solo uso para comprobar una contraseña (el compartido quedaría con el token de esa persona).
     * Después: signOut({ scope: 'local' }).
     */
    desechable() {
      return createClient(url, llavePublicable, { auth: SIN_GUARDAR_SESION });
    },
  };
}

module.exports = { crearClientes, opcionesCookie, ajustarOpcionesCookie, OCHO_HORAS, CABECERA_IP, ipDe };
