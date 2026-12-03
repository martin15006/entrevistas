'use strict';

// Deja una sesión de prueba lista para cargar en el navegador, sin escribir contraseñas en la pantalla.
// Uso (con el servidor encendido): node --env-file=.env scripts/sesion-de-prueba.js <admin|usuario> <archivo.json> [url]
// Las contraseñas son al azar y viven solo en .env.pruebas. El archivo de sesión se borra al terminar.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');

const ARCHIVO_CLAVES = path.join(__dirname, '..', '.env.pruebas');
const CUENTAS = {
  admin: { correo: 'claude-admin@prueba.test', nombre: 'CLAUDE ADMIN PRUEBA', rol: 'administrador', variable: 'CLAUDE_ADMIN_CONTRASENA' },
  usuario: { correo: 'claude-usuario@prueba.test', nombre: 'CLAUDE USUARIO PRUEBA', rol: 'usuario', variable: 'CLAUDE_USUARIO_CONTRASENA' },
};

function esDesarrollo(env) {
  return String(env.ENTORNO ?? '').trim() === 'desarrollo' && String(env.NODE_ENV ?? '').trim() !== 'production';
}

function leerClaves(archivo = ARCHIVO_CLAVES) {
  if (!fs.existsSync(archivo)) return {};
  const claves = {};
  for (const linea of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const igual = linea.indexOf('=');
    if (igual > 0 && !linea.startsWith('#')) claves[linea.slice(0, igual).trim()] = linea.slice(igual + 1).trim();
  }
  return claves;
}

function guardarClaves(claves, archivo = ARCHIVO_CLAVES) {
  const texto = [
    '# Contraseñas de las cuentas de prueba de Claude (scripts/sesion-de-prueba.js).',
    '# Se generan al azar. Este archivo NO se sube a GitHub (.gitignore: .env.*) y no se comparte.',
    ...Object.entries(claves).map(([nombre, valor]) => `${nombre}=${valor}`),
    '',
  ].join('\n');
  fs.writeFileSync(archivo, texto, { mode: 0o600 });
}

async function buscarUsuario(admin, correo) {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (error) throw new Error(`No pude leer las cuentas (${error.code ?? error.status})`);
  return data.users.find((u) => u.email === correo) ?? null;
}

async function contrasenaFunciona(correo, contrasena) {
  const desechable = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await desechable.auth.signInWithPassword({ email: correo, password: contrasena });
  if (!error) await desechable.auth.signOut({ scope: 'local' });
  return !error;
}

/** Nunca le da el rol a una cuenta que no puede demostrar que es suya (por el id guardado o por la contraseña al azar). */
async function prepararCuenta(admin, cuenta, { archivoClaves = ARCHIVO_CLAVES } = {}) {
  const claves = leerClaves(archivoClaves);
  const variableId = cuenta.variable.replace('_CONTRASENA', '_ID');
  let contrasena = claves[cuenta.variable];
  let usuario = await buscarUsuario(admin, cuenta.correo);

  if (!usuario) {
    contrasena = crypto.randomBytes(24).toString('base64url');
    const { data, error } = await admin.auth.admin.createUser({ email: cuenta.correo, password: contrasena, email_confirm: true });
    if (error) throw new Error(`No se creó la cuenta (${error.code ?? error.status})`);
    usuario = data.user;
  } else if (claves[variableId]) {
    if (claves[variableId] !== usuario.id) {
      throw new Error(`La cuenta ${cuenta.correo} no es la que creó este script: no la toco. Revísala en Supabase.`);
    }
    if (!contrasena) {
      contrasena = crypto.randomBytes(24).toString('base64url');
      const { error } = await admin.auth.admin.updateUserById(usuario.id, { password: contrasena });
      if (error) throw new Error(`No se pudo renovar la contraseña (${error.code ?? error.status})`);
    }
  } else if (!contrasena || !(await contrasenaFunciona(cuenta.correo, contrasena))) {
    throw new Error(`Ya existe una cuenta ${cuenta.correo} que este script no puede reconocer como suya: no la toco. Revísala en Supabase.`);
  }
  guardarClaves({ ...claves, [cuenta.variable]: contrasena, [variableId]: usuario.id }, archivoClaves);

  const { error: errorPerfil } = await admin.from('perfiles').upsert(
    { id: usuario.id, nombre: cuenta.nombre, correo: cuenta.correo, rol: cuenta.rol, activo: true },
    { onConflict: 'id' },
  );
  if (errorPerfil) throw new Error(`No se pudo preparar el perfil (${errorPerfil.code})`);
  return contrasena;
}

function cookiesParaElNavegador(lineas, { dominio, ahoraSegundos = Math.floor(Date.now() / 1000) }) {
  const cookies = new Map();
  for (const linea of lineas) {
    const [par, ...atributos] = linea.split(';').map((parte) => parte.trim());
    const igual = par.indexOf('=');
    const nombre = par.slice(0, igual);
    const valor = par.slice(igual + 1);
    const atributo = (clave) => atributos.find((a) => a.toLowerCase().startsWith(`${clave}=`))?.split('=')[1];
    const maxAge = atributo('max-age');
    if (valor === '' || maxAge === '0') {
      cookies.delete(nombre);
      continue;
    }
    cookies.set(nombre, {
      name: nombre,
      value: valor,
      domain: dominio,
      path: atributo('path') ?? '/',
      expires: maxAge ? ahoraSegundos + Number(maxAge) : -1,
      httpOnly: atributos.some((a) => a.toLowerCase() === 'httponly'),
      secure: atributos.some((a) => a.toLowerCase() === 'secure'),
      sameSite: 'Lax',
    });
  }
  return [...cookies.values()];
}

async function entrar(base, correo, contrasena) {
  const tarro = new Map();
  const todas = [];
  const recordar = (respuesta) => {
    for (const linea of respuesta.headers.getSetCookie()) {
      todas.push(linea);
      const par = linea.split(';')[0];
      tarro.set(par.slice(0, par.indexOf('=')), par);
    }
  };
  const pagina = await fetch(`${base}/login`, { redirect: 'manual' });
  recordar(pagina);
  const token = /data-csrf="([^"]+)"/.exec(await pagina.text())?.[1];
  if (!token) throw new Error('No encontré el token anti-falsificación en /login. ¿Está encendido el servidor?');

  const respuesta = await fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: [...tarro.values()].join('; ') },
    body: new URLSearchParams({ _csrf: token, correo, contrasena }),
  });
  recordar(respuesta);
  if (respuesta.status !== 303 || respuesta.headers.get('location') !== '/entrevistas') {
    throw new Error(`El login no dejó entrar (respondió ${respuesta.status}).`);
  }
  return todas;
}

async function principal() {
  const [rol, archivoSalida, base = 'http://localhost:3000'] = process.argv.slice(2);
  const cuenta = CUENTAS[rol];
  if (!cuenta || !archivoSalida) {
    console.log('Uso: node --env-file=.env scripts/sesion-de-prueba.js <admin|usuario> <archivo.json> [http://localhost:3000]');
    process.exitCode = 1;
    return;
  }
  const destino = new URL(base);
  if (!['localhost', '127.0.0.1'].includes(destino.hostname)) {
    throw new Error('Solo para el servidor de desarrollo de este PC (localhost).');
  }
  // Solo en la base de desarrollo: nunca crear cuentas de prueba en la de la clínica.
  if (!esDesarrollo(process.env)) {
    throw new Error('Solo con ENTORNO=desarrollo en el .env (nunca en la base de la clínica).');
  }
  // Con el registro abierto, alguien podría haber creado antes una cuenta con este correo.
  const ajustes = await fetch(`${process.env.SUPABASE_URL}/auth/v1/settings`, {
    headers: { apikey: process.env.SUPABASE_PUBLISHABLE_KEY },
  }).then((r) => r.json()).catch(() => ({}));
  if (ajustes.disable_signup !== true) {
    throw new Error('El registro de cuentas nuevas está encendido en Supabase (o no pude comprobarlo): apágalo antes.');
  }
  const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const contrasena = await prepararCuenta(admin, cuenta);
  const lineas = await entrar(base, cuenta.correo, contrasena);
  const cookies = cookiesParaElNavegador(lineas, { dominio: destino.hostname });
  fs.writeFileSync(archivoSalida, JSON.stringify({ cookies, origins: [] }), { mode: 0o600 });
  console.log(`Sesión de ${cuenta.nombre} lista en ${archivoSalida} (${cookies.length} cookies; no se muestran).`);
}

if (require.main === module) {
  principal().catch((error) => {
    console.error(`No se pudo preparar la sesión: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { cookiesParaElNavegador, CUENTAS, esDesarrollo, prepararCuenta };
