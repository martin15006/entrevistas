'use strict';

// Ayudante de pruebas: la puerta a la base (lib/datos.js) con los datos guardados en memoria.
// Imita lo que hacen en la base de verdad:
// - guardar_censo() (database/05): crea el censo o usa el que ya existe, y agrega solo los
//   candidatos nuevos sin tocar la decisión de los que ya estaban;
// - revision_del_censo() y decidir_candidato() (database/06 y 11): la misma regla de "Por revisar"
//   (decidido aquí, con entrevista, o decidido en un censo posterior) y las mismas respuestas;
// - el formulario (10), el pedido de rojo, Salió y Deshacer (11 y 12), corregir (13) y buscar (15), con el mismo reloj de las pruebas.
// Lo de verdad se prueba en vivo (test-vivo/), contra el SQL real.

const { crearDatos } = require('../../lib/datos');
const { hoyBogota } = require('../../lib/fechas');

// RN-13 · CB-27 · Como en la base (en_curso_vigente, database/10): "En curso" dura 15 minutos.
const QUINCE_MINUTOS = 15 * 60 * 1000;
// Una entrevista pendiente todavía no tiene datos (como en la base: todo en null).
const VACIA = Object.freeze({
  edad: null, fecha_accidente: null, hora_accidente: null, lugar: null, direccion: null, telefono: null,
  tipo_declaracion: null, relato: null, placa: null, placa_no_sabe: false,
});

/** @param reloj hora en milisegundos para "decidido en" (las pruebas la fijan) */
function crearBaseFalsa({ reloj = Date.now } = {}) {
  const base = {
    censos: new Map(), // fecha → { id, fecha, candidatos: Map(clave de estancia → candidato) }
    // clave de estancia → { id, candidatoId, estado } (+ lo que pongan las pruebas: enCursoPor, enCursoDesde,
    // entrevistadoPor, entrevistadoEn, salioPor, salioEn).
    entrevistas: new Map(),
    llamadas: [], // cada guardarCenso: { fecha, filas }
    decisiones: [], // cada decidirCandidato: { id, decision, desde }
    siguienteId: 1,
    siguienteCandidato: 1,
    // Como en la base, la entrevista tiene su PROPIO id, distinto del de su candidato (solo los verdes
    // crean entrevista). Empieza en 1001 para que una prueba note si alguien usa uno por el otro (PYA tanda 8).
    siguienteEntrevista: 1001,
    aperturas: [], // cada abrirEntrevista: { id, igual }
    soltadas: [], // cada soltarEntrevista: { id, desde }
    soltadasTodas: [], // cada soltarMisEntrevistas: quién
    guardados: [], // cada guardarEntrevista: { id, datos }
    correcciones: [], // cada corregirEntrevista: { id, datos, version } (HU-11)
    busquedas: [], // cada buscarEntrevistas: { nombre, cedula } (HU-13)
    hoyDeLaBase: null, // para simular que el reloj de la base va en otro día que el del servidor
    // HU-06.7 (database/11 y 12) · id → { id, entrevistaId, candidatoId, pedidoPor, para, venceEn (ms), estado,
    // respondidoPor, respondidoEn (ms), motivo }
    pedidos: new Map(),
    siguientePedido: 501,
  };

  /** HU-06.7 · Los pedidos pendientes de una entrevista ya no siguen, y por qué (como anular_pedidos). */
  function anularPedidos(entrevistaId, motivo) {
    for (const p of base.pedidos.values()) {
      if (p.entrevistaId === entrevistaId && p.estado === 'pendiente') Object.assign(p, { estado: 'sin_efecto', motivo });
    }
  }

  /** HU-06.7 · Como aplicar_pedido_rojo: pasa a rojo a nombre de quien lo pidió. */
  function aplicarPedido(p, estado, por) {
    if (p.estado !== 'pendiente') return p.estado;
    const encontrada = entrevistaPorId(p.entrevistaId);
    if (!encontrada || encontrada.e.estado !== 'pendiente') {
      anularPedidos(p.entrevistaId, 'cambio');
      return 'sin_efecto';
    }
    decidirComo(p.candidatoId, 'no_entrevistar', p.pedidoPor);
    Object.assign(p, { estado, respondidoPor: por });
    return estado;
  }

  /** HU-06.7 · Como resolver_pedidos_vencidos: los de más de 3 minutos pasan a rojo. */
  function resolver() {
    let n = 0;
    for (const p of base.pedidos.values()) {
      if (p.estado === 'pendiente' && p.venceEn <= reloj()) {
        aplicarPedido(p, 'vencido', null);
        n += 1;
      }
    }
    return n;
  }
  const pedidoPendiente = (entrevistaId) => [...base.pedidos.values()].find((p) => p.entrevistaId === entrevistaId && p.estado === 'pendiente') ?? null;
  const vence = (p) => new Date(p.venceEn).toISOString();

  const todos = () => [...base.censos.values()]
    .flatMap((censo) => [...censo.candidatos.values()].map((candidato) => ({ censo, candidato })));
  const buscar = (id) => todos().find(({ candidato }) => candidato.id === id) ?? null;

  /** La decisión más nueva de la misma estancia en un censo POSTERIOR a esa fecha. */
  function posterior(clave, fecha) {
    return todos()
      .filter(({ censo, candidato }) => candidato.clave === clave && candidato.decision && censo.fecha > fecha)
      .sort((a, b) => (a.censo.fecha < b.censo.fecha ? 1 : -1))[0] ?? null;
  }

  const porRevisar = (clave, fecha, decision) => decision === null && !base.entrevistas.has(clave) && !posterior(clave, fecha);

  /** La entrevista con ese id (el SUYO, no el del candidato), con su censo y su candidato. */
  function entrevistaPorId(id) {
    const e = [...base.entrevistas.values()].find((x) => x.id === id);
    return e ? { e, ...buscar(e.candidatoId) } : null;
  }

  /** Para las pruebas: decide como si lo hubiera hecho otra persona (sin pasar por la pantalla). */
  function decidirComo(id, decision, por) {
    const { candidato } = buscar(id);
    candidato.decision = decision;
    candidato.decidido_por = por;
    candidato.decidido_en = new Date(reloj()).toISOString();
    if (decision === 'entrevistar') {
      base.entrevistas.set(candidato.clave, { id: base.siguienteEntrevista++, candidatoId: id, estado: 'pendiente' });
    } else if (base.entrevistas.get(candidato.clave)?.candidatoId === id) {
      anularPedidos(base.entrevistas.get(candidato.clave).id, 'rojo'); // RN-07: su pedido, si había, no sigue
      base.entrevistas.delete(candidato.clave);
    }
  }
  const TRES_MINUTOS = 3 * 60 * 1000; // HU-06.7
  const TRES_DIAS = 3 * 24 * 60 * 60 * 1000; // HU-10.2
  const sePuedeDeshacer = (salioEn) => Boolean(salioEn) && reloj() - Date.parse(salioEn) < TRES_DIAS;
  // HU-11.1 · Enmienda 9 · Como se_puede_corregir (database/13): hasta 3 días después de hecha.
  const sePuedeCorregir = (entrevistadoEn) => Boolean(entrevistadoEn) && reloj() - Date.parse(entrevistadoEn) < TRES_DIAS;
  const vigente = (desde) => {
    const ms = Date.parse(desde ?? '');
    return !Number.isNaN(ms) && reloj() - ms < QUINCE_MINUTOS;
  };
  /**
   * Como otra_persona_en_curso (database/12): quien la tiene "En curso" o, si se la quitaron con
   * "Abrir igual", quien la tenía antes; solo si es OTRA persona y sigue vigente. El id, o null.
   */
  function otraPersona(e, quien) {
    if (e.enCursoPor && e.enCursoPor !== quien && vigente(e.enCursoDesde)) return e.enCursoPor;
    if (e.previoPor && e.previoPor !== quien && vigente(e.previoDesde)) return e.previoPor;
    return null;
  }
  /** Al cambiar de estado ya nadie la está haciendo (como el guardia de entrevistas). */
  const nadieLaHace = { enCursoPor: null, enCursoDesde: null, previoPor: null, previoDesde: null };

  /** (cliente) => datos: perfilDe sigue usando el Supabase falso; lo demás, esta base. */
  function fabrica(cliente) {
    const datos = crearDatos(cliente);
    const nombreDe = async (id) => (id ? (await datos.perfilDe(id))?.nombre ?? null : null);
    const yo = async () => (await cliente.auth.getUser()).data.user.id;
    /** RN-13 · El nombre de quien la está haciendo, solo si es OTRA persona y no pasaron 15 minutos. */
    const enCursoDeOtro = async (e, quien) => {
      if (!e.enCursoPor || e.enCursoPor === quien) return null;
      const desde = Date.parse(e.enCursoDesde);
      return Number.isNaN(desde) || reloj() - desde >= QUINCE_MINUTOS ? null : nombreDe(e.enCursoPor);
    };

    return {
      ...datos,
      async censoDelDia(fecha) {
        const censo = base.censos.get(fecha);
        return censo ? { id: censo.id, fecha } : null;
      },

      async guardarCenso(fecha, filas) {
        base.llamadas.push({ fecha, filas: structuredClone(filas) });
        let censo = base.censos.get(fecha);
        const nuevo = !censo;
        if (!censo) {
          censo = { id: base.siguienteId, fecha, candidatos: new Map() };
          base.siguienteId += 1;
          base.censos.set(fecha, censo);
        }
        let agregados = 0;
        for (const fila of filas) {
          const clave = `${fila.cedula}|${fila.fecha_ingreso}`;
          if (censo.candidatos.has(clave)) continue; // ya estaba: no se toca
          censo.candidatos.set(clave, {
            ...fila, id: base.siguienteCandidato, clave, decision: null, decidido_por: null, decidido_en: null,
          });
          base.siguienteCandidato += 1;
          agregados += 1;
        }
        return { censo_id: censo.id, censo_nuevo: nuevo, agregados, ya_estaban: filas.length - agregados };
      },

      async revisionDelCenso(fecha) {
        resolver(); // como lib/datos.js: los pedidos vencidos pasan antes de leer
        const quien = await yo();
        const fechas = [...base.censos.keys()].sort().reverse();
        const elegida = fecha ?? fechas[0] ?? null;
        const censo = elegida ? base.censos.get(elegida) ?? null : null;
        const resultado = { dias: fechas.slice(0, 60), censo: null, candidatos: [], pendientes: [] };
        if (!censo) return resultado;

        resultado.censo = { id: censo.id, fecha: censo.fecha };
        for (const c of [...censo.candidatos.values()].sort((a, b) => a.orden - b.orden)) {
          const entrevista = base.entrevistas.get(c.clave);
          let otra = null;
          if (entrevista && (c.decision === null || entrevista.candidatoId !== c.id)) {
            const origen = buscar(entrevista.candidatoId);
            otra = {
              decision: 'entrevistar', por: await nombreDe(origen.candidato.decidido_por),
              en: origen.candidato.decidido_en, fecha: origen.censo.fecha,
            };
          } else {
            const despues = posterior(c.clave, censo.fecha);
            if (despues) {
              otra = {
                decision: despues.candidato.decision, por: await nombreDe(despues.candidato.decidido_por),
                en: despues.candidato.decidido_en, fecha: despues.censo.fecha,
              };
            }
          }
          // HU-07 (database/08) · El rojo más reciente de la MISMA estancia en un censo anterior.
          const rojo = todos()
            .filter(({ censo: z, candidato: r }) => r.clave === c.clave && r.decision === 'no_entrevistar' && z.fecha < censo.fecha)
            .sort((a, b) => (a.censo.fecha < b.censo.fecha ? 1 : -1))[0];
          // HU-06.6 y 06.7 (database/11) · "En curso" de otra persona y el pedido que espera respuesta.
          const suya = entrevista?.candidatoId === c.id ? entrevista : null;
          const pedido = suya ? pedidoPendiente(suya.id) : null;
          resultado.candidatos.push({
            en_curso: suya?.estado === 'pendiente' ? await nombreDe(otraPersona(suya, quien)) : null,
            salio_bloqueado: suya?.estado === 'salio' && !sePuedeDeshacer(suya.salioEn),
            pedido: pedido ? {
              id: pedido.id, vence_en: vence(pedido), mio: pedido.pedidoPor === quien,
              por: await nombreDe(pedido.pedidoPor), para: await nombreDe(pedido.para),
            } : null,
            id: c.id, piso: c.piso, cama: c.cama, dias: c.dias, orden: c.orden, cedula: c.cedula, nombre: c.nombre,
            por_revisar: porRevisar(c.clave, censo.fecha, c.decision),
            decision: c.decision, decidido_por: await nombreDe(c.decidido_por), decidido_en: c.decidido_en,
            entrevista_hecha: entrevista?.candidatoId === c.id && entrevista.estado === 'entrevistado',
            otra,
            rojo_anterior: rojo ? { fecha: rojo.censo.fecha, por: await nombreDe(rojo.candidato.decidido_por) } : null,
          });
        }
        for (const anterior of fechas.filter((f) => f < censo.fecha)) {
          const pendientes = [...base.censos.get(anterior).candidatos.values()]
            .filter((c) => porRevisar(c.clave, anterior, c.decision)).length;
          if (pendientes > 0) resultado.pendientes.push({ fecha: anterior, pendientes });
        }
        return resultado;
      },

      // Como entrevistas_del_dia() (database/10): todas las pendientes (las más viejas primero), y las
      // entrevistadas y las que salieron ESE día en Colombia (enmienda 5), cada una con su censo.
      async entrevistasDelDia(fecha) {
        resolver();
        const hoy = hoyBogota(new Date(reloj()));
        const dia = fecha ?? hoy;
        const quien = await yo();
        const delDia = (instante) => (instante ? hoyBogota(new Date(instante)) : null);
        const todas = [...base.entrevistas.values()].map((e) => ({ e, ...buscar(e.candidatoId) }))
          .sort((a, b) => (a.censo.fecha === b.censo.fecha ? a.candidato.orden - b.candidato.orden : (a.censo.fecha < b.censo.fecha ? -1 : 1)));
        const comun = ({ e, candidato: c, censo: z }) => ({
          id: e.id, piso: c.piso, cama: c.cama, cedula: c.cedula, nombre: c.nombre, censo_fecha: z.fecha,
        });
        const hechos = new Set([hoy]);
        for (const { e } of todas) {
          if (e.estado === 'entrevistado' && e.entrevistadoEn) hechos.add(delDia(e.entrevistadoEn));
          if (e.estado === 'salio' && e.salioEn) hechos.add(delDia(e.salioEn));
        }
        const resultado = {
          hoy, dia,
          dias_censo: [...base.censos.keys()].sort().reverse().slice(0, 60),
          dias: [...hechos].sort().reverse().slice(0, 60),
          pendientes: [], entrevistados: [], salieron: [],
        };
        for (const x of todas) {
          if (x.e.estado === 'pendiente') {
            resultado.pendientes.push({ ...comun(x), en_curso_por: await enCursoDeOtro(x.e, quien) });
          } else if (x.e.estado === 'entrevistado' && delDia(x.e.entrevistadoEn) === dia) {
            resultado.entrevistados.push({
              ...comun(x), por: await nombreDe(x.e.entrevistadoPor), en: x.e.entrevistadoEn ?? null, puede_corregir: sePuedeCorregir(x.e.entrevistadoEn),
            });
          } else if (x.e.estado === 'salio' && delDia(x.e.salioEn) === dia) {
            resultado.salieron.push({
              ...comun(x), por: await nombreDe(x.e.salioPor), en: x.e.salioEn ?? null, puede_deshacer: sePuedeDeshacer(x.e.salioEn),
            });
          }
        }
        return resultado;
      },

      // --- HU-09 · Como ver_entrevista, abrir_entrevista, soltar_entrevista y guardar_entrevista (database/10). ---

      async verEntrevista(id) {
        resolver();
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return null;
        const { e, censo: z, candidato: c } = encontrada;
        const quien = await yo();
        const pedido = pedidoPendiente(e.id);
        return {
          id: e.id, estado: e.estado, hoy: hoyBogota(new Date(reloj())), version: e.version ?? 1,
          piso: c.piso, cama: c.cama, cedula: c.cedula, nombre: c.nombre, censo_fecha: z.fecha,
          ...VACIA, ...(e.datos ?? {}),
          en_curso_por: await enCursoDeOtro(e, quien),
          puede_deshacer: e.estado === 'salio' && sePuedeDeshacer(e.salioEn),
          // HU-11 (database/13) · Quién la hizo y quién la corrigió, y si todavía se puede corregir.
          entrevistado_por: await nombreDe(e.entrevistadoPor), entrevistado_en: e.entrevistadoEn ?? null,
          corregido_por: await nombreDe(e.corregidoPor), corregido_en: e.corregidoEn ?? null,
          // HU-14.5 (database/14) · Quién marcó Salió y cuándo.
          salio_por: await nombreDe(e.salioPor), salio_en: e.salioEn ?? null,
          puede_corregir: e.estado === 'entrevistado' && sePuedeCorregir(e.entrevistadoEn),
          pedido: pedido ? { id: pedido.id, vence_en: vence(pedido), para_mi: pedido.para === quien, por: await nombreDe(pedido.pedidoPor) } : null,
        };
      },

      // --- HU-13 · Como buscar_entrevistas (database/15): la cédula por inicio o el nombre normalizado por
      // contenido, sin comodines (CB-15), del censo más reciente al más antiguo (y después por id); las 50
      // primeras y si hay más (enmienda 10). Lo de verdad se prueba en vivo. ---

      async buscarEntrevistas(nombre, cedula) {
        resolver();
        base.busquedas.push({ nombre, cedula });
        const largo = (texto) => [...texto].length;
        if (typeof nombre !== 'string' || typeof cedula !== 'string' || largo(nombre) < 3 || largo(nombre) > 100 || largo(cedula) > 100) {
          throw Object.assign(new Error('Búsqueda no válida'), { code: '22023' });
        }
        const todas = [...base.entrevistas.values()].map((e) => ({ e, ...buscar(e.candidatoId) }))
          .filter(({ candidato: c }) => (largo(cedula) >= 1 && String(c.cedula).startsWith(cedula))
            || String(c.nombre_busqueda ?? '').includes(nombre))
          .sort((a, b) => (a.censo.fecha === b.censo.fecha ? b.e.id - a.e.id : (a.censo.fecha < b.censo.fecha ? 1 : -1)));
        return {
          filas: todas.slice(0, 50).map(({ e, candidato: c, censo: z }) => ({
            id: e.id, estado: e.estado, nombre: c.nombre, cedula: c.cedula, censo_fecha: z.fecha,
            // Como coalesce(piso_actual, piso) en la base: la cama de ahora si HU-12 la cambió (PYA tanda 13).
            piso: e.pisoActual ?? c.piso, cama: e.camaActual ?? c.cama,
          })),
          hay_mas: todas.length > 50,
        };
      },

      // --- HU-06.7 y HU-10 · Como las funciones de database/11. ---

      async resolverPedidos() {
        return resolver();
      },

      async estadoDeEntrevista(id) {
        resolver();
        const quien = await yo();
        const encontrada = entrevistaPorId(id);
        const pedido = pedidoPendiente(id);
        const rojo = [...base.pedidos.values()].filter((p) => p.entrevistaId === id && ['confirmado', 'vencido'].includes(p.estado)).pop();
        return {
          estado: encontrada ? encontrada.e.estado : null,
          pedido: pedido ? {
            id: pedido.id, vence_en: vence(pedido), para_mi: pedido.para === quien,
            por: await nombreDe(pedido.pedidoPor), paciente: buscar(pedido.candidatoId).candidato.nombre,
          } : null,
          rojo: rojo ? { id: rojo.id, estado: rojo.estado } : null,
        };
      },

      async pedidoRojo(id) {
        resolver();
        const p = base.pedidos.get(id);
        if (!p) return null;
        const quien = await yo();
        return {
          id: p.id, estado: p.estado, motivo: p.motivo ?? null, vence_en: vence(p), entrevista_id: p.entrevistaId,
          pedido_por: await nombreDe(p.pedidoPor), para: await nombreDe(p.para), respondido_por: await nombreDe(p.respondidoPor),
          paciente: buscar(p.candidatoId).candidato.nombre, mio: p.pedidoPor === quien, para_mi: p.para === quien,
        };
      },

      async responderPedido(id, confirmar) {
        resolver();
        const p = base.pedidos.get(id);
        if (!p) return { resultado: 'no_existe' };
        const quien = await yo();
        if (p.para !== quien) return { resultado: 'no_es_tuyo' };
        if (p.estado !== 'pendiente') return { resultado: p.estado };
        if (confirmar) return { resultado: aplicarPedido(p, 'confirmado', quien) };
        Object.assign(p, { estado: 'cancelado', respondidoPor: quien, respondidoEn: reloj() });
        return { resultado: 'cancelado' };
      },

      async retirarPedido(id) {
        resolver();
        const p = base.pedidos.get(id);
        if (!p) return { resultado: 'no_existe' };
        const quien = await yo();
        if (p.pedidoPor !== quien) return { resultado: 'no_es_tuyo' };
        if (p.estado !== 'pendiente') return { resultado: p.estado };
        Object.assign(p, { estado: 'retirado', respondidoPor: quien });
        return { resultado: 'retirado' };
      },

      async marcarSalio(id) {
        resolver();
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return { resultado: 'no_existe' };
        const { e } = encontrada;
        const quien = await yo();
        if (e.estado === 'entrevistado') return { resultado: 'ya_entrevistado', por: await nombreDe(e.entrevistadoPor) };
        if (e.estado === 'salio') return e.salioPor === quien ? { resultado: 'ok' } : { resultado: 'ya_salio', por: await nombreDe(e.salioPor) };
        // Martín 2026-11-17 · Mientras otra persona la está haciendo, solo ella marca Salió.
        const otra = otraPersona(e, quien);
        if (otra) return { resultado: 'en_curso', por: await nombreDe(otra) };
        Object.assign(e, { estado: 'salio', salioPor: quien, salioEn: new Date(reloj()).toISOString(), ...nadieLaHace });
        anularPedidos(e.id, 'salio');
        return { resultado: 'ok' };
      },

      async deshacerSalio(id) {
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return { resultado: 'no_existe' };
        const { e } = encontrada;
        if (e.estado === 'pendiente') return { resultado: 'ok' };
        if (e.estado !== 'salio') return { resultado: 'no_salio' };
        if (!sePuedeDeshacer(e.salioEn)) return { resultado: 'vencido' };
        Object.assign(e, { estado: 'pendiente', salioPor: null, salioEn: null });
        return { resultado: 'ok' };
      },

      async abrirEntrevista(id, igual = false) {
        base.aperturas.push({ id, igual });
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return { resultado: 'no_existe' };
        if (encontrada.e.estado !== 'pendiente') return { resultado: 'no_pendiente' };
        const quien = await yo();
        // HU-09.9 · Si otra persona la está haciendo, sin "Abrir igual" no se le quita.
        if (!igual) {
          const otra = await enCursoDeOtro(encontrada.e, quien);
          if (otra) return { resultado: 'en_curso', por: otra };
        }
        const desde = new Date(reloj()).toISOString();
        const e = encontrada.e;
        if (e.enCursoPor && e.enCursoPor !== quien && vigente(e.enCursoDesde)) {
          // "Abrir igual" (database/12): queda anotado a quién se le quitó.
          Object.assign(e, { previoPor: e.enCursoPor, previoDesde: e.enCursoDesde });
        } else if (e.previoPor === quien) {
          Object.assign(e, { previoPor: null, previoDesde: null });
        }
        Object.assign(e, { enCursoPor: quien, enCursoDesde: desde });
        return { resultado: 'ok', desde };
      },

      async soltarEntrevista(id, desde) {
        base.soltadas.push({ id, desde });
        const encontrada = entrevistaPorId(id);
        // Solo MI apertura: la misma hora que dio abrir.
        const quien = await yo();
        if (encontrada && encontrada.e.enCursoPor === quien && encontrada.e.enCursoDesde === desde) {
          Object.assign(encontrada.e, { enCursoPor: null, enCursoDesde: null });
        }
        if (encontrada && encontrada.e.previoPor === quien && encontrada.e.previoDesde === desde) {
          Object.assign(encontrada.e, { previoPor: null, previoDesde: null });
        }
        return { resultado: 'ok' };
      },

      async soltarMisEntrevistas() {
        const quien = await yo();
        base.soltadasTodas.push(quien);
        for (const e of base.entrevistas.values()) {
          if (e.enCursoPor === quien && e.estado === 'pendiente') Object.assign(e, { enCursoPor: null, enCursoDesde: null });
          if (e.previoPor === quien && e.estado === 'pendiente') Object.assign(e, { previoPor: null, previoDesde: null });
        }
        return { resultado: 'ok' };
      },

      async guardarEntrevista(id, datosDeLaEntrevista) {
        base.guardados.push({ id, datos: structuredClone(datosDeLaEntrevista) });
        resolver();
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return { resultado: 'no_existe' };
        const { e } = encontrada;
        const quien = await yo();
        if (e.estado === 'entrevistado') {
          // CB-24 · El MISMO guardado otra vez es un ok; con otros datos no se pisa nada.
          if (e.entrevistadoPor === quien && JSON.stringify(e.datos) === JSON.stringify(datosDeLaEntrevista)) return { resultado: 'ok' };
          return { resultado: 'ya_entrevistado', por: await nombreDe(e.entrevistadoPor) };
        }
        if (e.estado === 'salio') return { resultado: 'salio', por: await nombreDe(e.salioPor) };
        // Como la base: la fecha del accidente no puede ser posterior a hoy (con SU reloj), ni faltar un obligatorio.
        const hoyDeLaBase = base.hoyDeLaBase ?? hoyBogota(new Date(reloj()));
        if (datosDeLaEntrevista.fecha_accidente > hoyDeLaBase) throw Object.assign(new Error('fecha posterior a hoy'), { code: '22023' });
        for (const obligatorio of ['edad', 'fecha_accidente', 'lugar', 'tipo_declaracion', 'relato']) {
          if (datosDeLaEntrevista[obligatorio] === null || datosDeLaEntrevista[obligatorio] === '') throw new Error(`falta ${obligatorio}`);
        }
        Object.assign(e, {
          estado: 'entrevistado', datos: structuredClone(datosDeLaEntrevista), version: (e.version ?? 1) + 1,
          entrevistadoPor: quien, entrevistadoEn: new Date(reloj()).toISOString(), ...nadieLaHace,
        });
        anularPedidos(e.id, 'guardada'); // HU-06.7 · guardada: el pedido de rojo ya no sigue
        return { resultado: 'ok' };
      },

      // HU-11.1 · Como corregir_entrevista (database/13): solo una Entrevistado, el mismo guardado es un ok,
      // 3 días desde que se hizo y gana la primera (por la versión).
      async corregirEntrevista(id, datosDeLaEntrevista, version) {
        base.correcciones.push({ id, datos: structuredClone(datosDeLaEntrevista), version });
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return { resultado: 'no_existe' };
        const { e } = encontrada;
        if (e.estado !== 'entrevistado') return { resultado: 'no_entrevistado' };
        const dia = hoyBogota(new Date(e.entrevistadoEn));
        if (JSON.stringify(e.datos) === JSON.stringify(datosDeLaEntrevista)) return { resultado: 'ok', dia };
        if (!sePuedeCorregir(e.entrevistadoEn)) return { resultado: 'vencido' };
        if ((e.version ?? 1) !== version) return { resultado: 'ya_corregida', por: await nombreDe(e.corregidoPor ?? e.entrevistadoPor) };
        const hoyDeLaBase = base.hoyDeLaBase ?? hoyBogota(new Date(reloj()));
        if (datosDeLaEntrevista.fecha_accidente > hoyDeLaBase) throw Object.assign(new Error('fecha posterior a hoy'), { code: '22023' });
        Object.assign(e, {
          datos: structuredClone(datosDeLaEntrevista), version: (e.version ?? 1) + 1,
          corregidoPor: await yo(), corregidoEn: new Date(reloj()).toISOString(),
        });
        return { resultado: 'ok', dia };
      },

      async decidirCandidato(id, decision, desde, desdeEn, pedir = false) {
        base.decisiones.push({ id, decision, desde, desdeEn, pedir });
        resolver();
        const encontrado = buscar(id);
        if (!encontrado) return { resultado: 'no_existe' };
        const { censo, candidato } = encontrado;
        const entrevista = base.entrevistas.get(candidato.clave);

        if (entrevista && entrevista.candidatoId !== id) {
          return { resultado: 'ya_revisado', por: await nombreDe(buscar(entrevista.candidatoId).candidato.decidido_por) };
        }
        const despues = posterior(candidato.clave, censo.fecha);
        if (despues) return { resultado: 'ya_revisado', por: await nombreDe(despues.candidato.decidido_por) };

        const quien = await yo();
        // Como en la base (database/07): al cambiar, también tiene que ser la misma hora (A→B→A).
        const otraHora = (desde ?? null) !== null && candidato.decidido_en !== (desdeEn ?? null);
        if (candidato.decision !== (desde ?? null) || otraHora) {
          if (candidato.decision === decision && candidato.decidido_por === quien) return { resultado: 'ok' };
          return { resultado: 'ya_revisado', por: await nombreDe(candidato.decidido_por) };
        }
        if (candidato.decision === decision) return { resultado: 'ok' };
        if (entrevista?.estado === 'entrevistado') return { resultado: 'ya_entrevistado' };
        // Martín 2026-11-17 · Un Salió de hace más de 3 días tampoco se cambia aquí.
        if (entrevista?.estado === 'salio' && !sePuedeDeshacer(entrevista.salioEn)) return { resultado: 'salio_bloqueado' };

        // HU-06.6 · HU-06.7 · El rojo sobre una Pendiente que otra persona está haciendo se le pide
        // (también a quien se la quitaron con "Abrir igual", database/12).
        if (decision === 'no_entrevistar' && entrevista?.estado === 'pendiente') {
          const otra = otraPersona(entrevista, quien);
          if (otra) {
            const pendiente = pedidoPendiente(entrevista.id);
            if (pendiente && pendiente.pedidoPor === quien) {
              return { resultado: 'pedido', pedido: pendiente.id, vence_en: vence(pendiente), para: await nombreDe(pendiente.para) };
            }
            if (pendiente) return { resultado: 'pedido_pendiente', vence_en: vence(pendiente), por: await nombreDe(pendiente.pedidoPor) };
            // Martín 2026-11-17 · Si esa persona ya dijo que no, no se le vuelve a pedir en 15 minutos.
            const yaDijoQueNo = [...base.pedidos.values()].some((p) => p.entrevistaId === entrevista.id && p.pedidoPor === quien
              && p.estado === 'cancelado' && p.respondidoPor === otra && reloj() - p.respondidoEn < QUINCE_MINUTOS);
            if (yaDijoQueNo) return { resultado: 'pedido_cancelado', por: await nombreDe(otra) };
            if (!pedir) return { resultado: 'en_curso', por: await nombreDe(otra) };
            const p = {
              id: base.siguientePedido++, entrevistaId: entrevista.id, candidatoId: id, pedidoPor: quien,
              para: otra, venceEn: reloj() + TRES_MINUTOS, estado: 'pendiente', respondidoPor: null,
            };
            base.pedidos.set(p.id, p);
            return { resultado: 'pedido', pedido: p.id, vence_en: vence(p), para: await nombreDe(otra) };
          }
        }

        decidirComo(id, decision, quien);
        return { resultado: 'ok' };
      },
    };
  }

  return { base, fabrica, decidirComo, buscar, entrevistaPorId };
}

module.exports = { crearBaseFalsa };
