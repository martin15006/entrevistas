'use strict';

const path = require('node:path');
const express = require('express');
const { ponerCabeceras, protegerFormularios, responderError } = require('./middleware/seguridad');
const { crearSesion, requiereRol } = require('./middleware/sesion');
const { crearRutasDeAcceso } = require('./routes/acceso');
const { crearRutasDeCenso } = require('./routes/censo');
const { crearRutasDeRevision } = require('./routes/revision');
const { crearRutasDeEntrevistas } = require('./routes/entrevistas');
const { crearRutasDeFormulario } = require('./routes/formulario');
const { crearRutasDePedidos } = require('./routes/pedidos');
const { crearRutasDeVer } = require('./routes/ver');
const { crearRutasDeBuscar } = require('./routes/buscar');
const { crearRutasDeUsuarios } = require('./routes/usuarios');
const { crearRutasDeCuenta } = require('./routes/cuenta');
const { crearRutasDeRegistro } = require('./routes/registro');
const { crearContadorDeFallos } = require('./lib/cuentas');
const { crearFrenoDeLecturas, crearFrenarAperturas } = require('./lib/frenar-lecturas');
const { crearClientes } = require('./lib/supabase');
const { crearDatos, crearDatosDeCuentas } = require('./lib/datos');
const { registrarError } = require('./lib/registro');
const { MENSAJES } = require('./lib/mensajes');

function crearApp(config, {
  montarRutas,
  clientes = crearClientes(config.supabase, { produccion: config.produccion }),
  reloj = Date.now,
  fabricaDeDatos = crearDatos,
  fabricaDeCuentas = (c) => crearDatosDeCuentas(c.admin()),
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  const { claveFirma, produccion } = config;

  // Detrás de un proxy (el hosting), req.ip es el del equipo y no el del proxy.
  app.set('trust proxy', config.proxies ?? 0);

  app.use(ponerCabeceras({ produccion }));
  app.use(express.static(path.join(__dirname, 'public'), { index: false, dotfiles: 'ignore' }));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(express.json({ limit: '20kb' }));
  app.use(protegerFormularios({ claveFirma, produccion }));

  const sesion = crearSesion({ clientes, claveFirma, produccion, reloj, fabricaDeDatos });
  const { requiereSesion } = sesion;

  app.use(crearRutasDeAcceso({ clientes, claveFirma, produccion, sesion, reloj, fabricaDeDatos }));

  // Rutas que agregan las pruebas (nunca en el servidor real).
  if (montarRutas) montarRutas(app, { requiereSesion, requiereRol });

  // De aquí en adelante todo pide sesión: una página nueva queda cerrada aunque nadie lo pida.
  app.use(requiereSesion);

  app.get('/', (req, res) => res.redirect(303, '/entrevistas'));

  app.use(crearRutasDeEntrevistas({ reloj, sesion }));
  // Una sola cuenta de lo que se abre por su número, para «Ver», «Corregir» y el formulario (enmienda 31).
  const frenar = crearFrenarAperturas({ freno: crearFrenoDeLecturas({ reloj }), anotar: sesion.anotar });
  app.use(crearRutasDeFormulario({ reloj, sesion, frenar }));
  app.use(crearRutasDeVer({ sesion, frenar }));
  app.use(crearRutasDeBuscar({ claveFirma, reloj }));
  app.use(crearRutasDeCenso({ reloj }));
  app.use(crearRutasDeRevision({ reloj }));
  app.use(crearRutasDePedidos());
  // Un solo contador: los intentos con la contraseña en Usuarios y en Mi cuenta se suman.
  const fallos = crearContadorDeFallos({ reloj });
  app.use(crearRutasDeUsuarios({ clientes, sesion, claveFirma, produccion, reloj, fabricaDeCuentas, fallos }));
  app.use(crearRutasDeCuenta({ clientes, sesion, claveFirma, produccion, reloj, fabricaDeCuentas, fallos }));
  app.use(crearRutasDeRegistro({ reloj }));

  app.use((req, res) => responderError(req, res, 404, MENSAJES.noEncontrada));

  // Un error en cualquier ruta: se anota solo su código y la persona ve un mensaje general.
  // Express reconoce el manejador de errores por sus 4 parámetros: no quitar next.
  app.use((error, req, res, next) => {
    const pedidoMalo = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500;
    if (!pedidoMalo) registrarError(`${req.method} ${req.route?.path ?? 'ruta'}`, error);
    responderError(req, res, pedidoMalo ? 400 : 500, pedidoMalo ? MENSAJES.solicitudMala : MENSAJES.inesperado);
  });

  return app;
}

module.exports = { crearApp };
