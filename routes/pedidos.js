'use strict';

// HU-06.7 · El pedido de rojo (enmienda 6).
// GET  /pedidos/:id             cómo va (lo pregunta la Revisión de quien lo pidió, cada 10 segundos).
//                               Cualquier cuenta activa lo puede leer, a propósito: los pedidos de todos
//                               ya se ven en Revisión ("[Nombre] pidió pasarlo a «No entrevistar»…").
// POST /pedidos/:id/retirar     quien lo pidió lo retira mientras espera
// POST /pedidos/:id/responder   quien está haciendo la entrevista confirma (confirmar=si) o cancela (no)
// La base decide todo (database/11 y 12): quién puede responder o retirar, y los 3 minutos.

const express = require('express');
const { esFechaIso } = require('../lib/fechas');
const { MENSAJES } = require('../lib/mensajes');
const { DECISIONES } = require('../lib/revision');
const { quiereJson, responderError } = require('../middleware/seguridad');

const ID = /^[1-9]\d{0,14}$/;

/** Lo que ve quien pidió el rojo cuando el pedido ya tuvo respuesta. */
function textoDelResultado(pedido) {
  const paso = `${DECISIONES.no_entrevistar.icono} ${MENSAJES.pasoANoEntrevistar(pedido.paciente)}`;
  if (['confirmado', 'vencido'].includes(pedido.estado)) return paso;
  // Alguien lo pasó a rojo directo (por ejemplo, quien la estaba haciendo): el paciente igual pasó.
  if (pedido.estado === 'sin_efecto' && pedido.motivo === 'rojo') return paso;
  if (pedido.estado === 'cancelado') return MENSAJES.pedidoCancelado(pedido.respondido_por);
  if (pedido.estado === 'sin_efecto') return MENSAJES.pedidoSinEfecto;
  return null; // pendiente o retirado: nada que avisar
}

function crearRutasDePedidos() {
  const rutas = express.Router();
  const idDe = (req) => (ID.test(req.params.id) ? Number(req.params.id) : null);

  rutas.get('/pedidos/:id', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const pedido = await req.datos.pedidoRojo(id);
    if (!pedido) return responderError(req, res, 404, MENSAJES.noEncontrada);
    return res.json({ estado: pedido.estado, texto: textoDelResultado(pedido) });
  });

  rutas.post('/pedidos/:id/retirar', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const dia = req.body?.dia ?? '';
    if (dia !== '' && !esFechaIso(dia)) return responderError(req, res, 400, MENSAJES.solicitudMala);
    const { resultado } = (await req.datos.retirarPedido(id)) ?? {};
    if (resultado === 'no_existe' || resultado === 'no_es_tuyo') return responderError(req, res, 404, MENSAJES.noEncontrada);
    // Retirado, o ya había tenido respuesta: en los dos casos la lista se pone al día. Si llegó tarde
    // (ya confirmaron, cancelaron o pasaron los 3 minutos), se dice qué pasó (PYA tanda 10).
    if (quiereJson(req)) {
      const pedido = resultado === 'retirado' ? null : await req.datos.pedidoRojo(id);
      return res.json({ ok: true, resultado, texto: pedido ? textoDelResultado(pedido) : null });
    }
    return res.redirect(303, dia ? `/revision?dia=${dia}` : '/revision');
  });

  rutas.post('/pedidos/:id/responder', async (req, res, next) => {
    const id = idDe(req);
    if (id === null) return next();
    const { confirmar, volver = '' } = req.body ?? {};
    if (!['si', 'no'].includes(confirmar) || (volver !== '' && !ID.test(volver))) {
      return responderError(req, res, 400, MENSAJES.solicitudMala);
    }
    const { resultado } = (await req.datos.responderPedido(id, confirmar === 'si')) ?? {};
    if (resultado === 'no_existe' || resultado === 'no_es_tuyo') return responderError(req, res, 404, MENSAJES.noEncontrada);

    // Pasó a rojo (confirmó, o ya se habían cumplido los 3 minutos): sale del formulario con el aviso.
    if (resultado === 'confirmado' || resultado === 'vencido') {
      const ir = `/entrevistas?rojo=${id}`;
      return quiereJson(req) ? res.json({ ok: true, ir }) : res.redirect(303, ir);
    }
    // Canceló (o el pedido ya no seguía): se queda en el formulario.
    const seguir = volver ? `/entrevistas/${volver}` : '/entrevistas';
    return quiereJson(req) ? res.json({ ok: true, resultado }) : res.redirect(303, seguir);
  });

  return rutas;
}

module.exports = { crearRutasDePedidos, textoDelResultado };
