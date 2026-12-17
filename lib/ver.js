'use strict';

const { esFechaIso, fechaCorta, fechaYHora, hoyBogota } = require('./fechas');
const { TIPOS_DE_DECLARACION } = require('./reglas');
const { MENSAJES } = require('./mensajes');
const { hechaYCorregida } = require('./formulario');
const { FORMA } = require('./sobre');

const VACIO = '—';
const TEXTO_DEL_TIPO = new Map(TIPOS_DE_DECLARACION.map((t) => [t.valor, t.texto]));

const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor).trim());

function campo(id, nombre, valor, { copiar = true } = {}) {
  const limpio = texto(valor);
  return limpio ? { id, nombre, valor: limpio, copiar } : { id, nombre, valor: VACIO, copiar: false };
}

function declaracion(entrevista) {
  const tipo = TEXTO_DEL_TIPO.get(entrevista.tipo_declaracion) ?? '';
  return [tipo, texto(entrevista.relato)].filter(Boolean).join(' - ');
}

function estadoDe(entrevista) {
  if (entrevista.estado === 'entrevistado') {
    const quien = hechaYCorregida(entrevista);
    return quien ? `${MENSAJES.estadoEntrevistado} · ${quien}` : MENSAJES.estadoEntrevistado;
  }
  if (entrevista.estado === 'salio') {
    const cuando = fechaYHora(entrevista.salio_en);
    return cuando ? `${MENSAJES.estadoSalio} · ${MENSAJES.loMarco(entrevista.salio_por, cuando)}` : MENSAJES.estadoSalio;
  }
  return MENSAJES.estadoPendiente;
}

function volverDe(entrevista, { desde = null, dia = null, b = null } = {}) {
  if (desde === 'buscar') return typeof b === 'string' && FORMA.test(b) ? `/buscar?b=${b}` : '/buscar';
  if (desde === 'entrevistados' || desde === 'salieron') {
    return `/entrevistas?pestana=${desde}${esFechaIso(dia) ? `&dia=${dia}` : ''}`;
  }
  const [pestana, instante] = entrevista.estado === 'entrevistado' ? ['entrevistados', entrevista.entrevistado_en]
    : entrevista.estado === 'salio' ? ['salieron', entrevista.salio_en] : [null, null];
  if (!pestana) return '/entrevistas';
  const fecha = new Date(instante ?? '');
  const suDia = instante && !Number.isNaN(fecha.getTime()) ? hoyBogota(fecha) : null;
  return `/entrevistas?pestana=${pestana}${suDia ? `&dia=${suDia}` : ''}`;
}

function armarVista(entrevista, { desde = null, dia = null, b = null } = {}) {
  const ruta = `/entrevistas/${encodeURIComponent(entrevista.id)}`;
  const placa = entrevista.placa_no_sabe === true
    ? { id: 'placa', nombre: 'Placa', valor: MENSAJES.placaNoSabe, copiar: false }
    : campo('placa', 'Placa', entrevista.placa);
  return {
    id: entrevista.id,
    estado: estadoDe(entrevista),
    paciente: [
      campo('cama', 'Cama', entrevista.cama),
      campo('servicio', 'Servicio', entrevista.piso),
      campo('nombre', 'Nombre', entrevista.nombre),
      campo('cedula', 'Cédula', entrevista.cedula),
      entrevista.sin_censo === true
        ? { id: 'censo', nombre: 'Censo', valor: MENSAJES.sinCenso, copiar: false }
        : campo('censo', 'Censo', esFechaIso(entrevista.censo_fecha) ? fechaCorta(entrevista.censo_fecha) : ''),
    ],
    campos: [
      campo('edad', 'Edad', entrevista.edad),
      campo('fecha_accidente', 'Fecha del accidente', esFechaIso(entrevista.fecha_accidente) ? fechaCorta(entrevista.fecha_accidente) : ''),
      campo('hora_accidente', 'Hora del accidente', /^\d{2}:\d{2}$/.test(texto(entrevista.hora_accidente)) ? entrevista.hora_accidente : ''),
      campo('lugar', 'Lugar del accidente', entrevista.lugar),
      campo('direccion', 'Dirección de residencia', entrevista.direccion),
      campo('telefono', 'Teléfono', entrevista.telefono),
      campo('declaracion', 'Declaración', declaracion(entrevista)),
      placa,
    ],
    corregirHref: entrevista.estado === 'entrevistado' && entrevista.puede_corregir === true ? `${ruta}/corregir` : null,
    volver: volverDe(entrevista, { desde, dia, b }),
    textos: { copiar: MENSAJES.copiar, copiado: MENSAJES.copiado, mantenPresionado: MENSAJES.mantenPresionado },
  };
}

module.exports = { armarVista, declaracion, VACIO };
