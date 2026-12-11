'use strict';

const express = require('express');
const { MENSAJES } = require('../lib/mensajes');
const { registrarError } = require('../lib/registro');
const { crearDatos } = require('../lib/datos');
const { crearFreno } = require('../lib/intentos');
const { renovarToken } = require('../middleware/seguridad');
const { cerrarSesionLocal, MI_CUENTA } = require('../middleware/sesion');

const LARGO_MAXIMO_CORREO = 254;
const LARGO_MAXIMO_CONTRASENA = 200;

const AVISOS = {
  inactividad: MENSAJES.inactividad,
  desactivada: MENSAJES.cuentaDesactivada,
  intentos: MENSAJES.intentosAlConfirmar,
};

function crearRutasDeAcceso({ clientes, claveFirma, produccion, sesion, reloj = Date.now, fabricaDeDatos = crearDatos }) {
  const rutas = express.Router();
  const freno = crearFreno({ reloj });

  function pintarLogin(res, estado, { mensaje = null, correo = '' } = {}) {
    res.set('Cache-Control', 'no-store');
    res.status(estado).render('login', { titulo: 'Iniciar sesión', mensaje, correo, cuenta: null, pagina: 'login' });
  }

  rutas.get('/login', async (req, res) => {
    const { data } = await clientes.porPeticion(req, res).auth.getUser();
    if (data?.user) return res.redirect(303, '/entrevistas');

    const motivo = typeof req.query.motivo === 'string' ? req.query.motivo : '';
    return pintarLogin(res, 200, { mensaje: Object.hasOwn(AVISOS, motivo) ? AVISOS[motivo] : null });
  });

  rutas.post('/login', async (req, res) => {
    const correo = typeof req.body?.correo === 'string' ? req.body.correo.trim().toLowerCase() : '';
    const contrasena = typeof req.body?.contrasena === 'string' ? req.body.contrasena : '';
    const correoParaMostrar = correo.slice(0, LARGO_MAXIMO_CORREO);

    // El mismo mensaje si falta algo, sobra o está mal: no se dan pistas.
    const incorrecto = () => pintarLogin(res, 401, { mensaje: MENSAJES.credencialesIncorrectas, correo: correoParaMostrar });
    const falla = () => pintarLogin(res, 503, { mensaje: MENSAJES.inesperado, correo: correoParaMostrar });
    if (!correo || !contrasena || correo.length > LARGO_MAXIMO_CORREO || contrasena.length > LARGO_MAXIMO_CONTRASENA) {
      return incorrecto();
    }

    const datosDelIntento = { correo, equipo: req.ip };
    if (freno.estaFrenado(datosDelIntento)) {
      await sesion.anotar(req, 'bloqueo', { correo });
      return pintarLogin(res, 429, { mensaje: MENSAJES.demasiadosIntentos, correo: correoParaMostrar });
    }
    const terminarIntento = freno.anotarIntento(datosDelIntento);

    // El cliente de esta visita, nunca el de administración.
    const supabase = clientes.porPeticion(req, res);
    let respuesta;
    try {
      respuesta = await supabase.auth.signInWithPassword({ email: correo, password: contrasena });
    } catch (error) {
      // Una falla de Supabase no cuenta como intento.
      terminarIntento({ bien: true });
      registrarError('iniciar sesión', error);
      return falla();
    }
    if (respuesta.error) {
      if (respuesta.error.code === 'invalid_credentials') {
        await sesion.anotar(req, 'contrasena_equivocada', { correo });
        return incorrecto();
      }
      terminarIntento({ bien: true });
      registrarError('iniciar sesión', respuesta.error);
      return falla();
    }
    terminarIntento({ bien: true });
    const usuarioId = respuesta.data.user.id;

    let perfil;
    try {
      perfil = await crearDatos(supabase).perfilDe(usuarioId);
    } catch (error) {
      registrarError('leer perfil al entrar', error);
      await cerrarSesionLocal(supabase, { clientes, usuarioId, req, res });
      return falla();
    }
    // Una cuenta desactivada (o sin perfil) no entra, y no le queda sesión abierta.
    if (!perfil || !perfil.activo) {
      await cerrarSesionLocal(supabase, { clientes, usuarioId, req, res });
      return pintarLogin(res, 403, { mensaje: MENSAJES.cuentaDesactivada, correo: correoParaMostrar });
    }

    await sesion.anotar(req, 'entrar', { por: usuarioId });
    sesion.marcarActividad(res, usuarioId);
    renovarToken(res, { claveFirma, produccion });
    return res.redirect(303, perfil.contrasena_temporal === true ? MI_CUENTA : '/entrevistas');
  });

  rutas.post('/salir', async (req, res) => {
    const supabase = clientes.porPeticion(req, res);
    const { data } = await supabase.auth.getUser();
    if (data?.user) {
      try {
        await fabricaDeDatos(supabase).soltarMisEntrevistas();
      } catch (error) {
        // No frena la salida: a los 15 minutos se sueltan igual. Un 42501 es que la sesión ya estaba cerrada
        // (por ejemplo, un segundo clic en "Cerrar sesión"): no es un error.
        if (error?.code !== '42501') registrarError('POST /salir · soltar', error);
      }
      await sesion.anotar(req, 'salir', { por: data.user.id });
    }
    await cerrarSesionLocal(supabase, { clientes, usuarioId: data?.user?.id, req, res });
    sesion.olvidarActividad(res);
    renovarToken(res, { claveFirma, produccion });
    res.set('Cache-Control', 'no-store');
    return res.redirect(303, '/login');
  });

  return rutas;
}

module.exports = { crearRutasDeAcceso, LARGO_MAXIMO_CORREO, LARGO_MAXIMO_CONTRASENA };
