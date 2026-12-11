'use strict';

const express = require('express');
const { MENSAJES } = require('../lib/mensajes');
const { registrarError } = require('../lib/registro');
const {
  revisarCuentaNueva, revisarCambio, revisarContrasenaNueva, contrasenaParaConfirmar,
  contrasenaCorrecta, crearContadorDeFallos, idDeSesion, UUID,
} = require('../lib/cuentas');
const { responderError, renovarToken, quiereJson } = require('../middleware/seguridad');
const { requiereRol, cerrarSesionLocal } = require('../middleware/sesion');

const ROLES = { administrador: 'Administrador', usuario: 'Usuario', desarrollador: 'Desarrollador' };

// La cuenta Desarrollador se maneja solo en Supabase: desde aquí nadie la toca (CB-31).
const esDesarrollador = (c) => c?.rol === 'desarrollador';

const AVISOS = {
  creada: () => MENSAJES.cuentaCreada,
  guardada: () => MENSAJES.cambiosGuardados,
  desactivada: () => MENSAJES.cuentaDesactivadaAviso,
  reactivada: () => MENSAJES.cuentaReactivada,
  borrada: () => MENSAJES.cuentaBorrada,
  contrasena: (cuenta) => (cuenta ? MENSAJES.contrasenaRestablecida(cuenta.nombre) : null),
};

// Lo mismo arma el modal (con JavaScript) y la página de cada acción (sin él).
const ACCIONES = {
  nueva: { titulo: () => 'Crear cuenta', boton: 'Crear', campos: ['nombre', 'correo', 'rol', 'contrasena'], etiqueta: 'Contraseña temporal' },
  editar: { titulo: (c) => `Editar · ${c.nombre}`, boton: MENSAJES.guardarCambios, campos: ['nombre', 'rol'] },
  contrasena: {
    titulo: (c) => `Restablecer contraseña · ${c.nombre}`, boton: 'Cambiar contraseña', campos: ['contrasena'], etiqueta: 'Contraseña temporal nueva',
  },
  desactivar: { titulo: (c) => `Desactivar · ${c.nombre}`, pregunta: (c) => MENSAJES.preguntaDesactivar(c.nombre), boton: MENSAJES.confirmar, campos: [] },
  reactivar: { titulo: (c) => `Reactivar · ${c.nombre}`, boton: MENSAJES.confirmar, campos: [] },
  borrar: { titulo: (c) => `Borrar · ${c.nombre}`, pregunta: (c) => MENSAJES.preguntaBorrar(c.nombre), boton: MENSAJES.confirmar, campos: [] },
};

const RECHAZOS = {
  propia: { estado: 409, mensaje: MENSAJES.propiaCuenta },
  ultimo_admin: { estado: 409, mensaje: MENSAJES.ultimoAdmin },
  con_actividad: { estado: 409, mensaje: MENSAJES.cuentaConActividad },
};

/** Los datos de un botón que abre el modal (o, sin JavaScript, la página de esa acción). */
function boton(tipo, cuenta, texto, rotulo, clase = 'boton boton--secundario') {
  const a = ACCIONES[tipo];
  return {
    texto,
    rotulo,
    clase,
    direccion: cuenta ? `/usuarios/${cuenta.id}/${tipo}` : '/usuarios/nueva',
    titulo: a.titulo(cuenta),
    pregunta: a.pregunta ? a.pregunta(cuenta) : '',
    boton: a.boton,
    campos: a.campos.join(' '),
    etiqueta: a.etiqueta ?? '',
    nombre: cuenta?.nombre ?? '',
    rol: cuenta?.rol ?? 'usuario',
  };
}

/** La cuenta de quien mira va primero; las demás siguen en el orden de la base (por nombre). */
const conLaMiaPrimero = (lista, yo) => [...lista.filter((c) => c.id === yo), ...lista.filter((c) => c.id !== yo)];

/** Las acciones van siempre en 4 casillas fijas (una por columna de la tabla); null si esa cuenta no la tiene. */
function filaDe(c, yo) {
  const propia = c.id === yo;
  const base = {
    nombre: c.nombre, correo: c.correo, propia, rol: ROLES[c.rol] ?? c.rol, estado: c.activo ? 'Activa' : 'Desactivada',
  };
  if (esDesarrollador(c)) return { ...base, acciones: [null, null, null, null] };
  let activar = null;
  if (c.activo && !propia) activar = boton('desactivar', c, 'Desactivar', `Desactivar a ${c.nombre}`);
  if (!c.activo) activar = boton('reactivar', c, 'Reactivar', `Reactivar a ${c.nombre}`);
  const borrar = !propia && !c.con_actividad ? boton('borrar', c, 'Borrar', `Borrar a ${c.nombre}`, 'boton boton--rojo') : null;
  return {
    ...base,
    acciones: [
      boton('editar', c, 'Editar', `Editar a ${c.nombre}`),
      boton('contrasena', c, 'Restablecer contraseña', `Restablecer la contraseña de ${c.nombre}`),
      activar,
      borrar,
    ],
  };
}

function crearRutasDeUsuarios({
  clientes, sesion, claveFirma, produccion, reloj = Date.now, fabricaDeCuentas, fallos = crearContadorDeFallos({ reloj }),
}) {
  const rutas = express.Router();
  const cuentas = () => fabricaDeCuentas(clientes);

  rutas.use('/usuarios', requiereRol('administrador', 'desarrollador'));

  const anotar = (req, accion, datos = {}) => sesion.anotar(req, accion, { por: req.cuenta.id, ...datos });

  /** CB-31: la cuenta de un Desarrollador, o darle ese rol a alguien. Se anota el intento. */
  async function sinPermisoSobre(req, res, objetivo, detalle) {
    await anotar(req, 'sin_permiso', { cuenta: objetivo?.id ?? null, cuentaNombre: objetivo?.nombre ?? null, detalle });
    return responderError(req, res, 403, MENSAJES.sinPermisoCuenta);
  }
  const pideDesarrollador = (req) => req.body?.rol === 'desarrollador';

  /** El modal recibe JSON y la página sin JavaScript, una redirección. */
  function irA(req, res, direccion, estado = 200) {
    if (quiereJson(req)) return res.status(estado).json({ ir: direccion });
    return res.redirect(303, direccion);
  }

  function pintar(req, res, estado, tipo, { objetivo = null, datos = {}, error = null, formulario = true } = {}) {
    if (quiereJson(req)) return res.status(estado).json({ error });
    const a = ACCIONES[tipo];
    const titulo = a.titulo(objetivo);
    return res.status(estado).render('usuarios-accion', {
      titulo,
      pagina: 'usuarios',
      cuenta: req.cuenta,
      accion: {
        titulo,
        pregunta: a.pregunta ? a.pregunta(objetivo) : null,
        boton: a.boton,
        direccion: objetivo ? `/usuarios/${objetivo.id}/${tipo}` : '/usuarios/nueva',
        campos: a.campos,
        etiquetaContrasena: a.etiqueta ?? '',
        valores: {
          nombre: datos.nombre ?? objetivo?.nombre ?? '',
          correo: datos.correo ?? '',
          rol: datos.rol ?? objetivo?.rol ?? 'usuario',
        },
        error,
        formulario,
        textos: { pedirContrasena: MENSAJES.pedirContrasena, cancelar: MENSAJES.cancelar },
      },
    });
  }

  async function rechazar(req, res, tipo, opciones, resultado) {
    if (Object.hasOwn(RECHAZOS, resultado)) {
      const { estado, mensaje } = RECHAZOS[resultado];
      return pintar(req, res, estado, tipo, { ...opciones, error: mensaje, formulario: resultado === 'ultimo_admin' });
    }
    if (resultado === 'no_existe') return responderError(req, res, 404, MENSAJES.noEncontrada);
    await anotar(req, 'sin_permiso', { cuenta: opciones.objetivo?.id ?? null, cuentaNombre: opciones.objetivo?.nombre ?? null, detalle: { accion: tipo } });
    return responderError(req, res, 403, MENSAJES.sinPermiso);
  }

  /** true si la contraseña de quien actúa es la correcta; si no, ya respondió. */
  async function confirmar(req, res, tipo, opciones) {
    const contrasena = contrasenaParaConfirmar(req.body);
    if (!contrasena) {
      pintar(req, res, 403, tipo, { ...opciones, error: MENSAJES.contrasenaIncorrecta });
      return false;
    }
    let bien;
    try {
      const yo = await cuentas().cuenta(req.cuenta.id);
      bien = Boolean(yo) && await contrasenaCorrecta(clientes.desechable(), yo.correo, contrasena);
    } catch (error) {
      registrarError('confirmar con la contraseña', error);
      pintar(req, res, 503, tipo, { ...opciones, error: MENSAJES.inesperado });
      return false;
    }
    if (bien) {
      fallos.acierto(req.cuenta.id);
      return true;
    }
    await anotar(req, 'contrasena_equivocada', { detalle: { donde: 'usuarios', accion: tipo } });
    if (fallos.fallo(req.cuenta.id)) {
      await anotar(req, 'bloqueo', { detalle: { donde: 'usuarios' } });
      await cerrarSesionLocal(req.supabase, { clientes, usuarioId: req.cuenta.id, req, res });
      sesion.olvidarActividad(res);
      renovarToken(res, { claveFirma, produccion });
      irA(req, res, '/login?motivo=intentos', 401);
      return false;
    }
    pintar(req, res, 403, tipo, { ...opciones, error: MENSAJES.contrasenaIncorrecta });
    return false;
  }

  async function objetivoDe(req) {
    return UUID.test(req.params.id) ? cuentas().cuenta(req.params.id.toLowerCase()) : null;
  }

  rutas.get('/usuarios', async (req, res) => {
    const lista = await cuentas().listaDeCuentas();
    const clave = typeof req.query.aviso === 'string' && Object.hasOwn(AVISOS, req.query.aviso) ? req.query.aviso : null;
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    const aviso = clave ? AVISOS[clave](lista.find((c) => c.id === id)) : null;
    // Las cuentas Desarrollador solo las ve otro Desarrollador (enmienda 21).
    const visibles = req.cuenta.rol === 'desarrollador' ? lista : lista.filter((c) => !esDesarrollador(c));
    return res.render('usuarios', {
      titulo: 'Usuarios',
      pagina: 'usuarios',
      cuenta: req.cuenta,
      aviso,
      crear: boton('nueva', null, 'Crear cuenta', 'Crear cuenta', 'boton'),
      filas: conLaMiaPrimero(visibles, req.cuenta.id).map((c) => filaDe(c, req.cuenta.id)),
      textos: { pedirContrasena: MENSAJES.pedirContrasena, cancelar: MENSAJES.cancelar, conexion: MENSAJES.sinConexion },
    });
  });

  rutas.get('/usuarios/nueva', (req, res) => pintar(req, res, 200, 'nueva'));

  rutas.post('/usuarios/nueva', async (req, res) => {
    if (pideDesarrollador(req)) return sinPermisoSobre(req, res, null, { accion: 'nueva', rol: 'desarrollador' });
    const revision = revisarCuentaNueva(req.body);
    if (revision.error) return pintar(req, res, 400, 'nueva', { datos: revision.datos, error: revision.error });
    // Lo que se vuelve a mostrar si algo falla: nunca la contraseña.
    const datos = { nombre: revision.datos.nombre, correo: revision.datos.correo, rol: revision.datos.rol };
    if (!await confirmar(req, res, 'nueva', { datos })) return undefined;

    const resultado = await cuentas().crearCuenta(req.cuenta.id, revision.datos);
    if (resultado === 'correo_repetido') return pintar(req, res, 409, 'nueva', { datos, error: MENSAJES.correoRepetido });
    if (resultado !== 'ok') return rechazar(req, res, 'nueva', { datos }, resultado);
    await anotar(req, 'crear_cuenta', { cuentaNombre: datos.nombre, correo: datos.correo, detalle: { rol: datos.rol } });
    return irA(req, res, '/usuarios?aviso=creada');
  });

  rutas.get('/usuarios/:id/:tipo', async (req, res, next) => {
    const { tipo } = req.params;
    if (!Object.hasOwn(ACCIONES, tipo) || tipo === 'nueva') return next();
    const objetivo = await objetivoDe(req);
    if (!objetivo) return responderError(req, res, 404, MENSAJES.noEncontrada);
    if (esDesarrollador(objetivo)) return sinPermisoSobre(req, res, objetivo, { accion: tipo });
    const propia = objetivo.id === req.cuenta.id;

    if ((tipo === 'desactivar' && !objetivo.activo) || (tipo === 'reactivar' && objetivo.activo)) return res.redirect(303, '/usuarios');
    if ((tipo === 'desactivar' || tipo === 'borrar') && propia) return rechazar(req, res, tipo, { objetivo }, 'propia');
    if (tipo === 'borrar' && objetivo.con_actividad) return rechazar(req, res, tipo, { objetivo }, 'con_actividad');
    return pintar(req, res, 200, tipo, { objetivo });
  });

  rutas.post('/usuarios/:id/editar', async (req, res) => {
    const objetivo = await objetivoDe(req);
    if (!objetivo) return responderError(req, res, 404, MENSAJES.noEncontrada);
    if (esDesarrollador(objetivo) || pideDesarrollador(req)) {
      return sinPermisoSobre(req, res, objetivo, { accion: 'editar', ...(pideDesarrollador(req) ? { rol: 'desarrollador' } : {}) });
    }
    const revision = revisarCambio(req.body);
    const opciones = { objetivo, datos: revision.datos };
    if (revision.error) return pintar(req, res, 400, 'editar', { ...opciones, error: revision.error });
    if (!await confirmar(req, res, 'editar', opciones)) return undefined;

    const resultado = await cuentas().cambiarCuenta(req.cuenta.id, objetivo.id, revision.datos);
    if (resultado !== 'ok') return rechazar(req, res, 'editar', opciones, resultado);
    await anotar(req, 'editar_cuenta', {
      cuenta: objetivo.id,
      cuentaNombre: revision.datos.nombre,
      detalle: { antes: { nombre: objetivo.nombre, rol: objetivo.rol }, despues: { nombre: revision.datos.nombre, rol: revision.datos.rol } },
    });
    // Quien se quitó el rol de administrador ya no puede ver Usuarios.
    if (objetivo.id === req.cuenta.id && revision.datos.rol !== 'administrador') return irA(req, res, '/entrevistas');
    return irA(req, res, '/usuarios?aviso=guardada');
  });

  rutas.post('/usuarios/:id/contrasena', async (req, res) => {
    const objetivo = await objetivoDe(req);
    if (!objetivo) return responderError(req, res, 404, MENSAJES.noEncontrada);
    if (esDesarrollador(objetivo)) return sinPermisoSobre(req, res, objetivo, { accion: 'contrasena' });
    const revision = revisarContrasenaNueva(req.body);
    if (revision.error) return pintar(req, res, 400, 'contrasena', { objetivo, error: revision.error });
    if (!await confirmar(req, res, 'contrasena', { objetivo })) return undefined;

    // La propia se cambia con la sesión de este equipo, que sigue abierta, y no queda temporal; la de otra persona, sí.
    if (objetivo.id === req.cuenta.id) {
      const { data } = await req.supabase.auth.getSession();
      const conservar = idDeSesion(data?.session?.access_token);
      const resultado = await cuentas().cambiarMiContrasena(req.supabase, objetivo.id, revision.contrasena, conservar);
      if (resultado === 'igual') return pintar(req, res, 400, 'contrasena', { objetivo, error: MENSAJES.contrasenaIgual });
      await anotar(req, 'cambiar_mi_contrasena', { cuenta: objetivo.id, detalle: { donde: 'usuarios' } });
    } else {
      await cuentas().restablecerContrasena(objetivo.id, revision.contrasena);
      await anotar(req, 'restablecer_contrasena', { cuenta: objetivo.id, cuentaNombre: objetivo.nombre });
    }
    return irA(req, res, `/usuarios?aviso=contrasena&id=${encodeURIComponent(objetivo.id)}`);
  });

  for (const tipo of ['desactivar', 'reactivar', 'borrar']) {
    rutas.post(`/usuarios/:id/${tipo}`, async (req, res) => {
      const objetivo = await objetivoDe(req);
      if (!objetivo) return responderError(req, res, 404, MENSAJES.noEncontrada);
      if (esDesarrollador(objetivo)) return sinPermisoSobre(req, res, objetivo, { accion: tipo });
      const opciones = { objetivo };
      if ((tipo === 'desactivar' && !objetivo.activo) || (tipo === 'reactivar' && objetivo.activo)) return irA(req, res, '/usuarios');
      if (tipo !== 'reactivar' && objetivo.id === req.cuenta.id) return rechazar(req, res, tipo, opciones, 'propia');
      if (tipo === 'borrar' && objetivo.con_actividad) return rechazar(req, res, tipo, opciones, 'con_actividad');
      if (!await confirmar(req, res, tipo, opciones)) return undefined;

      const resultado = tipo === 'borrar'
        ? await cuentas().borrarCuenta(req.cuenta.id, objetivo.id)
        : await cuentas().cambiarCuenta(req.cuenta.id, objetivo.id, { activo: tipo === 'reactivar' });
      if (resultado !== 'ok') return rechazar(req, res, tipo, opciones, resultado);
      await anotar(req, `${tipo}_cuenta`, { cuenta: objetivo.id, cuentaNombre: objetivo.nombre, correo: objetivo.correo });
      const aviso = { desactivar: 'desactivada', reactivar: 'reactivada', borrar: 'borrada' }[tipo];
      return irA(req, res, `/usuarios?aviso=${aviso}`);
    });
  }

  return rutas;
}

module.exports = { crearRutasDeUsuarios };
