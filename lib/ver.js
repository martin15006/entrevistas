'use strict';

// HU-14 · Arma la pantalla para ver una entrevista y copiar sus campos, con lo que devuelve
// ver_entrevista() (database/14). No habla con la base: así se prueba sola (test/ver.test.js).
// Cada campo lleva su nombre, el valor tal como se copia y si tiene botón "Copiar":
// - vacío: "—" y sin botón (HU-14.3);
// - la fecha "DD/MM/AAAA", la hora "HH:MM" y la declaración "C/M - [relato]" (HU-14.4);
// - la placa con "No sabe": se ve "No sabe" y no se copia (aclaración de Martín, 2026-11-19).

const { esFechaIso, fechaCorta, fechaYHora, hoyBogota } = require('./fechas');
const { TIPOS_DE_DECLARACION } = require('./reglas');
const { MENSAJES } = require('./mensajes');
const { hechaYCorregida } = require('./formulario');
const { FORMA } = require('./sobre');

const VACIO = '—';
const TEXTO_DEL_TIPO = new Map(TIPOS_DE_DECLARACION.map((t) => [t.valor, t.texto]));

const texto = (valor) => (valor === null || valor === undefined ? '' : String(valor).trim());

/** Un campo para mostrar: con su valor, o "—" sin botón si no tiene nada. */
function campo(id, nombre, valor, { copiar = true } = {}) {
  const limpio = texto(valor);
  return limpio ? { id, nombre, valor: limpio, copiar } : { id, nombre, valor: VACIO, copiar: false };
}

/** HU-14.4 · "C/M - [relato]" (o solo lo que haya). */
function declaracion(entrevista) {
  const tipo = TEXTO_DEL_TIPO.get(entrevista.tipo_declaracion) ?? '';
  return [tipo, texto(entrevista.relato)].filter(Boolean).join(' - ');
}

/** HU-14.5 · El estado y quién y cuándo (aclaración de Martín, 2026-11-19). */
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

/**
 * "Volver": a la pestaña y al día de donde se abrió. Si el enlace lo dijo (desde, dia), ahí; si no
 * (por ejemplo, desde la página de una que ya no está pendiente), por su estado y su día.
 * Desde Buscar (HU-13.2), a la búsqueda: con su sobre cerrado, si tiene la forma de uno (lo abre /buscar).
 */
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

/**
 * @param entrevista lo que devuelve ver_entrevista() (no null)
 * @param desde      la pestaña de donde se abrió ('entrevistados' o 'salieron'), si el enlace la trajo
 * @param dia        el día elegido en esa pestaña ('AAAA-MM-DD'), si el enlace lo trajo
 * @param b          el sobre de la búsqueda, si se abrió desde Buscar (desde = 'buscar')
 */
function armarVista(entrevista, { desde = null, dia = null, b = null } = {}) {
  const ruta = `/entrevistas/${encodeURIComponent(entrevista.id)}`;
  const placa = entrevista.placa_no_sabe === true
    ? { id: 'placa', nombre: 'Placa', valor: MENSAJES.placaNoSabe, copiar: false }
    : campo('placa', 'Placa', entrevista.placa);
  return {
    id: entrevista.id,
    estado: estadoDe(entrevista),
    // HU-14.1 · Cada campo con su nombre, su valor y "Copiar".
    paciente: [
      campo('cama', 'Cama', entrevista.cama),
      campo('servicio', 'Servicio', entrevista.piso),
      campo('nombre', 'Nombre', entrevista.nombre),
      campo('cedula', 'Cédula', entrevista.cedula),
      campo('censo', 'Censo', esFechaIso(entrevista.censo_fecha) ? fechaCorta(entrevista.censo_fecha) : ''),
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
    // HU-11.1 · Desde aquí también se corrige, mientras se pueda.
    corregirHref: entrevista.estado === 'entrevistado' && entrevista.puede_corregir === true ? `${ruta}/corregir` : null,
    volver: volverDe(entrevista, { desde, dia, b }),
    textos: { copiar: MENSAJES.copiar, copiado: MENSAJES.copiado, mantenPresionado: MENSAJES.mantenPresionado },
  };
}

module.exports = { armarVista, VACIO };
