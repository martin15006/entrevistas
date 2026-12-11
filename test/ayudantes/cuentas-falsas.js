'use strict';

// Ayudante de pruebas: las cuentas en memoria, con las mismas respuestas que las funciones del SQL 16 y el 20.
// Usa las mismas cuentas que el Supabase falso: así una cuenta creada aquí puede entrar de verdad.

function crearCuentasFalsas(falso) {
  const { cuentas, registro } = falso;
  const actividad = new Set();
  const llamadas = [];
  let siguiente = 1;

  const perfiles = () => cuentas.filter((c) => c.perfil);
  const fila = (c) => ({
    id: c.id, nombre: c.perfil.nombre, correo: c.correo, rol: c.perfil.rol, activo: c.perfil.activo, con_actividad: actividad.has(c.id),
  });
  // Desde el SQL 20 también actúa el Desarrollador; nadie toca su cuenta ni da ese rol (CB-31).
  const esAdminActivo = (id) => perfiles().some((c) => c.id === id && ['administrador', 'desarrollador'].includes(c.perfil.rol) && c.perfil.activo);
  const esDesarrollador = (id) => perfiles().some((c) => c.id === id && c.perfil.rol === 'desarrollador');
  const adminsActivos = () => perfiles().filter((c) => c.perfil.rol === 'administrador' && c.perfil.activo).length;

  const datos = {
    async listaDeCuentas() {
      return perfiles().map(fila).sort((a, b) => a.nombre.localeCompare(b.nombre));
    },

    async cuenta(id) {
      const c = perfiles().find((x) => x.id === id);
      return c ? fila(c) : null;
    },

    async crearCuenta(por, { nombre, correo, rol, contrasena }) {
      llamadas.push({ accion: 'crear', por, correo });
      if (cuentas.some((c) => c.correo === correo)) return 'correo_repetido';
      if (!esAdminActivo(por)) return 'sin_permiso';
      if (!['administrador', 'usuario'].includes(rol)) return 'sin_permiso';
      const id = `00000000-0000-4000-8000-${String(siguiente).padStart(12, '0')}`;
      siguiente += 1;
      cuentas.push({ id, correo, contrasena, perfil: { nombre, rol, activo: true, contrasena_temporal: true } });
      return 'ok';
    },

    async cambiarCuenta(por, id, { nombre = null, rol = null, activo = null }) {
      llamadas.push({ accion: 'cambiar', por, id, nombre, rol, activo });
      if (!esAdminActivo(por)) return 'sin_permiso';
      const c = perfiles().find((x) => x.id === id);
      if (!c) return 'no_existe';
      if (esDesarrollador(id) || rol === 'desarrollador') return 'sin_permiso';
      if (id === por && activo === false) return 'propia';
      const dejaDeSerAdmin = (rol ?? c.perfil.rol) !== 'administrador' || !(activo ?? c.perfil.activo);
      if (c.perfil.rol === 'administrador' && c.perfil.activo && dejaDeSerAdmin && adminsActivos() <= 1) return 'ultimo_admin';
      Object.assign(c.perfil, { nombre: nombre ?? c.perfil.nombre, rol: rol ?? c.perfil.rol, activo: activo ?? c.perfil.activo });
      return 'ok';
    },

    async borrarCuenta(por, id) {
      llamadas.push({ accion: 'borrar', por, id });
      if (!esAdminActivo(por)) return 'sin_permiso';
      if (id === por) return 'propia';
      const i = cuentas.findIndex((x) => x.id === id && x.perfil);
      if (i < 0) return 'no_existe';
      if (esDesarrollador(id)) return 'sin_permiso';
      if (actividad.has(id)) return 'con_actividad';
      cuentas.splice(i, 1);
      return 'ok';
    },

    // Como Supabase: cambiarla con la llave del servidor cierra todas las sesiones de esa cuenta.
    async restablecerContrasena(id, contrasena) {
      llamadas.push({ accion: 'contrasena', id });
      const cuenta = cuentas.find((x) => x.id === id);
      cuenta.contrasena = contrasena;
      if (cuenta.perfil) cuenta.perfil.contrasena_temporal = true;
      registro.sinSesion.add(id);
    },

    // Con la sesión de quien la cambia: la de este equipo sigue.
    async cambiarMiContrasena(sesion, id, contrasena, conservar = null) {
      llamadas.push({ accion: 'propia', id, conservar });
      const { error } = await sesion.auth.updateUser({ password: contrasena });
      if (error?.code === 'same_password') return 'igual';
      if (error) throw error;
      const cuenta = cuentas.find((x) => x.id === id);
      if (cuenta.perfil) cuenta.perfil.contrasena_temporal = false;
      return 'ok';
    },
  };

  return { fabrica: () => datos, actividad, llamadas };
}

module.exports = { crearCuentasFalsas };
