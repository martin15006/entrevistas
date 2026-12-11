'use strict';

// Un Supabase de mentira para probar sin internet.

const { parseCookieHeader } = require('@supabase/ssr');

const COOKIE = 'sb-falso';

// El id de la sesión que lleva el token falso (como el session_id del token de Supabase).
const SESION_FALSA = '5e5e5e5e-0000-4000-8000-000000000001';
const tokenFalso = () => ['x', Buffer.from(JSON.stringify({ session_id: SESION_FALSA })).toString('base64url'), 'y'].join('.');

function crearSupabaseFalso(cuentas = []) {
  const registro = {
    // sinSesion: cuentas a las que les cerraron las sesiones (vuelven a tener al entrar otra vez).
    sinSesion: new Set(), comprobaciones: [], cierresDesechable: 0,
    entradas: 0, cierres: [], caido: false, perfilFalla: false, cierreFalla: false, llamadasDeAdmin: [],
  };
  const buscar = (id) => cuentas.find((cuenta) => cuenta.id === id);

  function porPeticion(req, res) {
    const enCookie = parseCookieHeader(req.headers.cookie ?? '').find((c) => c.name === COOKIE)?.value;
    let sesion = enCookie && buscar(enCookie) ? enCookie : null;

    return {
      auth: {
        async signInWithPassword({ email, password }) {
          registro.entradas += 1;
          if (registro.caido) return { data: { user: null, session: null }, error: { code: 'unexpected_failure', status: 500 } };
          const cuenta = cuentas.find((c) => c.correo === email && c.contrasena === password);
          if (!cuenta) return { data: { user: null, session: null }, error: { code: 'invalid_credentials', status: 400 } };
          sesion = cuenta.id;
          registro.sinSesion.delete(cuenta.id);
          res.appendHeader('Set-Cookie', `${COOKIE}=${cuenta.id}; Path=/; HttpOnly; SameSite=Lax`);
          return { data: { user: { id: cuenta.id }, session: {} }, error: null };
        },
        async getUser() {
          if (!sesion || registro.sinSesion.has(sesion)) return { data: { user: null }, error: { code: 'session_missing', status: 400 } };
          return { data: { user: { id: sesion } }, error: null };
        },
        async getSession() {
          return { data: { session: sesion ? { access_token: tokenFalso() } : null }, error: null };
        },
        // Cambia la contraseña de quien tiene la sesión (y la sesión sigue), como Supabase.
        async updateUser({ password } = {}) {
          const cuenta = sesion && !registro.sinSesion.has(sesion) ? buscar(sesion) : null;
          if (!cuenta) return { data: { user: null }, error: { code: 'session_not_found', status: 403 } };
          if (cuenta.contrasena === password) return { data: { user: null }, error: { code: 'same_password', status: 422 } };
          cuenta.contrasena = password;
          return { data: { user: { id: cuenta.id } }, error: null };
        },
        async signOut({ scope } = {}) {
          registro.cierres.push(scope ?? 'global');
          if (registro.cierreFalla) return { error: { code: 'unexpected_failure', status: 500 } };
          sesion = null;
          res.appendHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`);
          return { error: null };
        },
      },
      from(tabla) {
        let id = null;
        const consulta = {
          select: () => consulta,
          eq: (columna, valor) => {
            if (columna === 'id') id = valor;
            return consulta;
          },
          async maybeSingle() {
            if (registro.perfilFalla) return { data: null, error: { code: 'PGRST000', message: 'falla de prueba' } };
            if (tabla !== 'perfiles') return { data: null, error: { code: 'PGRST205' } };
            const cuenta = buscar(id);
            return { data: cuenta?.perfil ? { id, ...cuenta.perfil } : null, error: null };
          },
        };
        return consulta;
      },
      async rpc(nombre) {
        registro.llamadasRpc = (registro.llamadasRpc ?? 0) + 1;
        // Como la base: el perfil de quien tiene la sesión, nunca el de otra cuenta.
        if (nombre === 'mi_perfil') {
          if (registro.perfilFalla) return { data: null, error: { code: 'PGRST000', message: 'falla de prueba' } };
          const cuenta = sesion ? buscar(sesion) : null;
          return { data: cuenta?.perfil ? { id: sesion, ...cuenta.perfil } : null, error: null };
        }
        return { data: null, error: null, nombre };
      },
    };
  }

  const admin = () => ({
    async rpc(nombre, argumentos) {
      registro.llamadasDeAdmin.push({ nombre, argumentos });
      if (nombre === 'anotar_movimiento' && registro.anotarFalla) return { data: null, error: { code: 'PGRST000', message: 'falla de prueba' } };
      return { data: null, error: null };
    },
  });
  // Para comprobar una contraseña sin tocar la sesión de la visita.
  const desechable = () => ({
    auth: {
      async signInWithPassword({ email, password }) {
        registro.comprobaciones.push(email);
        if (registro.caido) return { data: { user: null, session: null }, error: { code: 'unexpected_failure', status: 500 } };
        const cuenta = cuentas.find((c) => c.correo === email && c.contrasena === password);
        if (!cuenta) return { data: { user: null, session: null }, error: { code: 'invalid_credentials', status: 400 } };
        return { data: { user: { id: cuenta.id }, session: {} }, error: null };
      },
      async signOut() {
        registro.cierresDesechable += 1;
        return { error: null };
      },
    },
  });
  return { clientes: { porPeticion, admin, desechable }, registro, cuentas };
}

/** Un navegador mínimo: guarda las cookies y no sigue las redirecciones solo (así se pueden revisar). */
function crearNavegador(base) {
  const cookies = new Map();
  let token = '';

  async function pedir(ruta, { method = 'GET', cabeceras = {}, campos, cuerpo } = {}) {
    const headers = { ...cabeceras, cookie: [...cookies].map(([nombre, valor]) => `${nombre}=${valor}`).join('; ') };
    let body = cuerpo;
    if (campos) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(campos);
    }
    const respuesta = await fetch(`${base}${ruta}`, { method, headers, body, redirect: 'manual' });
    for (const linea of respuesta.headers.getSetCookie()) {
      const [par, ...atributos] = linea.split(';');
      const igual = par.indexOf('=');
      const nombre = par.slice(0, igual).trim();
      const valor = par.slice(igual + 1).trim();
      const borrar = valor === '' || atributos.some((a) => /^\s*max-age=0\s*$/i.test(a));
      if (borrar) cookies.delete(nombre);
      else cookies.set(nombre, valor);
    }
    const texto = await respuesta.text();
    const encontrado = /data-csrf="([^"]+)"/.exec(texto);
    if (encontrado) token = encontrado[1];
    return { estado: respuesta.status, ubicacion: respuesta.headers.get('location'), texto, cabeceras: respuesta.headers };
  }

  return {
    get: (ruta, cabeceras) => pedir(ruta, { cabeceras }),
    post: (ruta, campos = {}, cabeceras) => pedir(ruta, { method: 'POST', campos: { _csrf: token, ...campos }, cabeceras }),
    subir: (ruta, archivo, cabeceras = {}) => pedir(ruta, {
      method: 'POST',
      cuerpo: archivo,
      cabeceras: { 'content-type': 'application/octet-stream', 'x-csrf-token': token, accept: 'application/json', ...cabeceras },
    }),
    enviarJson: (ruta, objeto, cabeceras = {}) => pedir(ruta, {
      method: 'POST',
      cuerpo: JSON.stringify(objeto),
      cabeceras: { 'content-type': 'application/json', 'x-csrf-token': token, accept: 'application/json', ...cabeceras },
    }),
    cookies,
    get token() { return token; },
  };
}

module.exports = { crearSupabaseFalso, crearNavegador, SESION_FALSA };
