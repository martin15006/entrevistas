'use strict';

// Reglas de la pantalla Usuarios: revisar lo escrito, comprobar la contraseña de quien confirma y contar sus fallos.

const { MENSAJES } = require('./mensajes');

const ROLES = new Set(['administrador', 'usuario']);
const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LARGO_MAXIMO_NOMBRE = 120;
const LARGO_MAXIMO_CORREO = 254;
const LARGO_MINIMO_CONTRASENA = 8;
// Supabase no acepta más de 72 bytes (una letra con tilde ocupa 2).
const LARGO_MAXIMO_CONTRASENA = 72;
// La de quien confirma: igual que en el login.
const LARGO_MAXIMO_CONFIRMAR = 200;

const VENTANA_MS = 15 * 60 * 1000;
const FALLOS_PERMITIDOS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const texto = (valor) => (typeof valor === 'string' ? valor : '');
const limpiarNombre = (valor) => texto(valor).trim().replace(/\s+/g, ' ');

function errorDeNombre(nombre) {
  if (!nombre) return MENSAJES.nombreFalta;
  if (nombre.length > LARGO_MAXIMO_NOMBRE) return MENSAJES.nombreLargo;
  return null;
}

function errorDeContrasena(contrasena) {
  if (contrasena.length < LARGO_MINIMO_CONTRASENA) return MENSAJES.contrasenaCorta;
  if (Buffer.byteLength(contrasena, 'utf8') > LARGO_MAXIMO_CONTRASENA) return MENSAJES.contrasenaLarga;
  return null;
}

/** Devuelve { datos } si todo está bien, o { error, datos } con el primer error (datos sin la contraseña, para volver a mostrarlos). */
function revisarCuentaNueva(cuerpo = {}) {
  const nombre = limpiarNombre(cuerpo.nombre);
  const correo = texto(cuerpo.correo).trim().toLowerCase();
  const rol = texto(cuerpo.rol);
  const contrasena = texto(cuerpo.contrasena);
  const datos = { nombre, correo, rol: ROLES.has(rol) ? rol : 'usuario' };

  if (!ROLES.has(rol)) return { error: MENSAJES.solicitudMala, datos };
  const error = errorDeNombre(nombre)
    ?? (!CORREO_VALIDO.test(correo) || correo.length > LARGO_MAXIMO_CORREO ? MENSAJES.correoNoValido : null)
    ?? errorDeContrasena(contrasena);
  if (error) return { error, datos };
  return { datos: { ...datos, contrasena } };
}

function revisarCambio(cuerpo = {}) {
  const nombre = limpiarNombre(cuerpo.nombre);
  const rol = texto(cuerpo.rol);
  const datos = { nombre, rol: ROLES.has(rol) ? rol : 'usuario' };
  if (!ROLES.has(rol)) return { error: MENSAJES.solicitudMala, datos };
  const error = errorDeNombre(nombre);
  return error ? { error, datos } : { datos };
}

function revisarContrasenaNueva(cuerpo = {}) {
  const contrasena = texto(cuerpo.contrasena);
  const error = errorDeContrasena(contrasena);
  return error ? { error } : { contrasena };
}

/** «Mi cuenta»: { actual, nueva } o { error }. La actual se comprueba después, con Supabase ('' = no se le pregunta). */
function revisarMiContrasena(cuerpo = {}) {
  const nueva = texto(cuerpo.nueva);
  const error = errorDeContrasena(nueva)
    ?? (nueva !== texto(cuerpo.repetida) ? MENSAJES.contrasenasNoCoinciden : null)
    ?? (nueva === texto(cuerpo.actual) ? MENSAJES.contrasenaIgual : null);
  return error ? { error } : { actual: contrasenaParaConfirmar({ confirmar: cuerpo.actual }), nueva };
}

/** La contraseña de quien confirma, tal cual (vacía o demasiado larga no se le pregunta a Supabase). */
function contrasenaParaConfirmar(cuerpo = {}) {
  const valor = texto(cuerpo.confirmar);
  return valor && valor.length <= LARGO_MAXIMO_CONFIRMAR ? valor : '';
}

/**
 * Pregunta a Supabase con un cliente de un solo uso (el de la sesión quedaría con otro token).
 * true / false; si Supabase falla, lanza el error.
 */
async function contrasenaCorrecta(desechable, correo, contrasena) {
  const { data, error } = await desechable.auth.signInWithPassword({ email: correo, password: contrasena });
  if (error) {
    if (error.code === 'invalid_credentials') return false;
    throw error;
  }
  if (data?.session) await desechable.auth.signOut({ scope: 'local' });
  return true;
}

/** 5 contraseñas equivocadas seguidas en 15 minutos al confirmar cierran la sesión de quien las escribe. */
function crearContadorDeFallos({ reloj = Date.now } = {}) {
  const fallos = new Map();

  return {
    /** Anota un fallo; true si llegó al límite (y entonces vuelve a cero). */
    fallo(cuentaId) {
      const ahora = reloj();
      const recientes = (fallos.get(cuentaId) ?? []).filter((hora) => ahora - hora < VENTANA_MS);
      recientes.push(ahora);
      if (recientes.length >= FALLOS_PERMITIDOS) {
        fallos.delete(cuentaId);
        return true;
      }
      fallos.set(cuentaId, recientes);
      return false;
    },
    acierto(cuentaId) {
      fallos.delete(cuentaId);
    },
  };
}

/** El id de la sesión de este equipo, leído del token que getUser() ya validó (null si no se puede leer). */
function idDeSesion(tokenDeAcceso) {
  const partes = texto(tokenDeAcceso).split('.');
  if (partes.length !== 3) return null;
  try {
    const id = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'))?.session_id;
    return typeof id === 'string' && UUID.test(id) ? id : null;
  } catch {
    return null;
  }
}

module.exports = {
  revisarCuentaNueva,
  revisarCambio,
  revisarContrasenaNueva,
  revisarMiContrasena,
  contrasenaParaConfirmar,
  contrasenaCorrecta,
  crearContadorDeFallos,
  idDeSesion,
  UUID,
  FALLOS_PERMITIDOS,
  VENTANA_MS,
  LARGO_MAXIMO_CONTRASENA,
};
