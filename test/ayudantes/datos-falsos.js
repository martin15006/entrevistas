'use strict';

// Ayudante de pruebas: la base de datos en memoria. Imita las funciones de la base; lo de verdad se prueba en vivo.

const { crearDatos } = require('../../lib/datos');
const { hoyBogota } = require('../../lib/fechas');

// "En curso" dura 15 minutos, como en la base.
const QUINCE_MINUTOS = 15 * 60 * 1000;
const VACIA = Object.freeze({
  edad: null, fecha_accidente: null, hora_accidente: null, lugar: null, direccion: null, telefono: null,
  tipo_declaracion: null, relato: null, placa: null, placa_no_sabe: false,
});

function crearBaseFalsa({ reloj = Date.now } = {}) {
  const base = {
    // fecha → { id, fecha, candidatos: Map(clave de estancia → candidato) }
    censos: new Map(),
    // clave de estancia → { id, candidatoId, estado }
    entrevistas: new Map(),
    llamadas: [],
    decisiones: [],
    siguienteId: 1,
    siguienteCandidato: 1,
    // La entrevista tiene su propio id, distinto del de su candidato (empieza en 1001 para notar si se confunden).
    siguienteEntrevista: 1001,
    aperturas: [],
    soltadas: [],
    soltadasTodas: [],
    guardados: [],
    correcciones: [],
    busquedas: [],
    // Para simular que el reloj de la base va en otro día que el del servidor.
    hoyDeLaBase: null,
    pedidos: new Map(),
    siguientePedido: 501,
    // Los candidatos sin censo (entrevistas nuevas): como un censo sin id ni fecha, que Revisión no recorre.
    sinCenso: { id: null, fecha: null, candidatos: new Map() },
    nuevas: [],
    historial: [],
  };

  function anularPedidos(entrevistaId, motivo) {
    for (const p of base.pedidos.values()) {
      if (p.entrevistaId === entrevistaId && p.estado === 'pendiente') Object.assign(p, { estado: 'sin_efecto', motivo });
    }
  }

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

  const todos = () => [...base.censos.values(), base.sinCenso]
    .flatMap((censo) => [...censo.candidatos.values()].map((candidato) => ({ censo, candidato })));
  const buscar = (id) => todos().find(({ candidato }) => candidato.id === id) ?? null;

  function posterior(clave, fecha) {
    return todos()
      .filter(({ censo, candidato }) => candidato.clave === clave && candidato.decision && censo.fecha > fecha)
      .sort((a, b) => (a.censo.fecha < b.censo.fecha ? 1 : -1))[0] ?? null;
  }

  const porRevisar = (clave, fecha, decision) => decision === null && !base.entrevistas.has(clave) && !posterior(clave, fecha);

  function entrevistaPorId(id) {
    const e = [...base.entrevistas.values()].find((x) => x.id === id);
    return e ? { e, ...buscar(e.candidatoId) } : null;
  }

  function decidirComo(id, decision, por) {
    const { candidato } = buscar(id);
    candidato.decision = decision;
    candidato.decidido_por = por;
    candidato.decidido_en = new Date(reloj()).toISOString();
    if (decision === 'entrevistar') {
      base.entrevistas.set(candidato.clave, { id: base.siguienteEntrevista++, candidatoId: id, estado: 'pendiente' });
    } else if (base.entrevistas.get(candidato.clave)?.candidatoId === id) {
      anularPedidos(base.entrevistas.get(candidato.clave).id, 'rojo');
      base.entrevistas.delete(candidato.clave);
    }
  }
  const TRES_MINUTOS = 3 * 60 * 1000;
  const TRES_DIAS = 3 * 24 * 60 * 60 * 1000;
  const sePuedeDeshacer = (salioEn) => Boolean(salioEn) && reloj() - Date.parse(salioEn) < TRES_DIAS;
  const sePuedeCorregir = (entrevistadoEn) => Boolean(entrevistadoEn) && reloj() - Date.parse(entrevistadoEn) < TRES_DIAS;
  const vigente = (desde) => {
    const ms = Date.parse(desde ?? '');
    return !Number.isNaN(ms) && reloj() - ms < QUINCE_MINUTOS;
  };
  function otraPersona(e, quien) {
    if (e.enCursoPor && e.enCursoPor !== quien && vigente(e.enCursoDesde)) return e.enCursoPor;
    if (e.previoPor && e.previoPor !== quien && vigente(e.previoDesde)) return e.previoPor;
    return null;
  }
  const nadieLaHace = { enCursoPor: null, enCursoDesde: null, previoPor: null, previoDesde: null };

  function fabrica(cliente) {
    const datos = crearDatos(cliente);
    // Los nombres de las demás cuentas sí se leen (el rol no: enmienda 21).
    const nombreDe = async (id) => (id ? (await cliente.from('perfiles').select('nombre').eq('id', id).maybeSingle()).data?.nombre ?? null : null);
    const yo = async () => (await cliente.auth.getUser()).data.user.id;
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
          if (censo.candidatos.has(clave)) continue;
          censo.candidatos.set(clave, {
            ...fila, id: base.siguienteCandidato, clave, decision: null, decidido_por: null, decidido_en: null,
          });
          base.siguienteCandidato += 1;
          agregados += 1;
        }
        return { censo_id: censo.id, censo_nuevo: nuevo, agregados, ya_estaban: filas.length - agregados };
      },

      async revisionDelCenso(fecha) {
        resolver();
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
          const rojo = todos()
            .filter(({ censo: z, candidato: r }) => r.clave === c.clave && r.decision === 'no_entrevistar' && z.fecha < censo.fecha)
            .sort((a, b) => (a.censo.fecha < b.censo.fecha ? 1 : -1))[0];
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
            // Como la base: una entidad vacía se guarda como null.
            entidad: c.entidad || null,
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

      async entrevistasDelDia(fecha) {
        resolver();
        const hoy = hoyBogota(new Date(reloj()));
        const dia = fecha ?? hoy;
        const quien = await yo();
        const delDia = (instante) => (instante ? hoyBogota(new Date(instante)) : null);
        const todas = [...base.entrevistas.values()].map((e) => ({ e, ...buscar(e.candidatoId) }))
          .sort((a, b) => (a.censo.fecha === b.censo.fecha ? a.candidato.orden - b.candidato.orden : (a.censo.fecha < b.censo.fecha ? -1 : 1)));
        const comun = ({ e, candidato: c, censo: z }) => ({
          id: e.id, piso: c.piso, cama: c.cama, cedula: c.cedula, nombre: c.nombre, censo_fecha: z.fecha, sin_censo: z.id === null,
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

      async verEntrevista(id) {
        resolver();
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return null;
        const { e, censo: z, candidato: c } = encontrada;
        const quien = await yo();
        const pedido = pedidoPendiente(e.id);
        return {
          id: e.id, estado: e.estado, hoy: hoyBogota(new Date(reloj())), version: e.version ?? 1,
          piso: c.piso, cama: c.cama, cedula: c.cedula, nombre: c.nombre, censo_fecha: z.fecha, sin_censo: z.id === null,
          ...VACIA, ...(e.datos ?? {}),
          en_curso_por: await enCursoDeOtro(e, quien),
          puede_deshacer: e.estado === 'salio' && sePuedeDeshacer(e.salioEn),
          entrevistado_por: await nombreDe(e.entrevistadoPor), entrevistado_en: e.entrevistadoEn ?? null,
          corregido_por: await nombreDe(e.corregidoPor), corregido_en: e.corregidoEn ?? null,
          salio_por: await nombreDe(e.salioPor), salio_en: e.salioEn ?? null,
          puede_corregir: e.estado === 'entrevistado' && sePuedeCorregir(e.entrevistadoEn),
          pedido: pedido ? { id: pedido.id, vence_en: vence(pedido), para_mi: pedido.para === quien, por: await nombreDe(pedido.pedidoPor) } : null,
        };
      },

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
          // Como coalesce(z.fecha, e.fecha_ingreso): una sin censo cuenta desde el día en que se hizo.
          .map((x) => ({ ...x, fecha: x.censo.fecha ?? x.candidato.fecha_ingreso }))
          .sort((a, b) => (a.fecha === b.fecha ? b.e.id - a.e.id : (a.fecha < b.fecha ? 1 : -1)));
        return {
          filas: todas.slice(0, 50).map(({ e, candidato: c, censo: z }) => ({
            id: e.id, estado: e.estado, nombre: c.nombre, cedula: c.cedula, censo_fecha: z.fecha, sin_censo: z.id === null,
            // Como coalesce(piso_actual, piso) en la base.
            piso: e.pisoActual ?? c.piso, cama: e.camaActual ?? c.cama,
          })),
          hay_mas: todas.length > 50,
        };
      },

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
        if (!igual) {
          const otra = await enCursoDeOtro(encontrada.e, quien);
          if (otra) return { resultado: 'en_curso', por: otra };
        }
        const desde = new Date(reloj()).toISOString();
        const e = encontrada.e;
        if (e.enCursoPor && e.enCursoPor !== quien && vigente(e.enCursoDesde)) {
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
          if (e.entrevistadoPor === quien && JSON.stringify(e.datos) === JSON.stringify(datosDeLaEntrevista)) return { resultado: 'ok' };
          return { resultado: 'ya_entrevistado', por: await nombreDe(e.entrevistadoPor) };
        }
        if (e.estado === 'salio') return { resultado: 'salio', por: await nombreDe(e.salioPor) };
        const hoyDeLaBase = base.hoyDeLaBase ?? hoyBogota(new Date(reloj()));
        if (datosDeLaEntrevista.fecha_accidente > hoyDeLaBase) throw Object.assign(new Error('fecha posterior a hoy'), { code: '22023' });
        for (const obligatorio of ['edad', 'fecha_accidente', 'lugar', 'tipo_declaracion', 'relato']) {
          if (datosDeLaEntrevista[obligatorio] === null || datosDeLaEntrevista[obligatorio] === '') throw new Error(`falta ${obligatorio}`);
        }
        Object.assign(e, {
          estado: 'entrevistado', datos: structuredClone(datosDeLaEntrevista), version: (e.version ?? 1) + 1,
          entrevistadoPor: quien, entrevistadoEn: new Date(reloj()).toISOString(), ...nadieLaHace,
        });
        anularPedidos(e.id, 'guardada');
        return { resultado: 'ok' };
      },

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

      // Como guardar_entrevista_sin_censo: el paciente, su candidato sin censo en verde y la entrevista ya hecha.
      async guardarEntrevistaSinCenso(paciente, datosDeLaEntrevista) {
        base.nuevas.push({ paciente: structuredClone(paciente), datos: structuredClone(datosDeLaEntrevista) });
        resolver();
        const quien = await yo();
        const pendiente = [...base.entrevistas.values()]
          .find((e) => e.estado === 'pendiente' && buscar(e.candidatoId)?.candidato.cedula === paciente.cedula);
        if (pendiente) return { resultado: 'pendiente', id: pendiente.id };
        const hoy = base.hoyDeLaBase ?? hoyBogota(new Date(reloj()));
        const clave = `${paciente.cedula}|${hoy}`;
        if (base.entrevistas.has(clave)) return { resultado: 'ya_tiene', id: base.entrevistas.get(clave).id };
        if (datosDeLaEntrevista.fecha_accidente > hoy) throw Object.assign(new Error('fecha posterior a hoy'), { code: '22023' });
        const ahora = new Date(reloj()).toISOString();
        const candidato = {
          cedula: paciente.cedula, fecha_ingreso: hoy, nombre: paciente.nombre, nombre_busqueda: paciente.nombre_busqueda,
          piso: paciente.piso, cama: paciente.cama, dias: 0, orden: 1,
          id: base.siguienteCandidato++, clave, decision: 'entrevistar', decidido_por: quien, decidido_en: ahora,
        };
        base.sinCenso.candidatos.set(clave, candidato);
        const e = {
          id: base.siguienteEntrevista++, candidatoId: candidato.id, estado: 'entrevistado', datos: structuredClone(datosDeLaEntrevista),
          version: 2, creadoPor: quien, entrevistadoPor: quien, entrevistadoEn: ahora,
        };
        base.entrevistas.set(clave, e);
        base.historial.push({ accion: 'verde', por: quien, en: ahora, candidatoId: candidato.id });
        base.historial.push({ accion: 'sin_censo', por: quien, en: ahora, candidatoId: candidato.id, entrevistaId: e.id });
        return { resultado: 'ok', id: e.id };
      },

      async corregirEntrevistaSinCenso(id, paciente, datosDeLaEntrevista, version) {
        const encontrada = entrevistaPorId(id);
        if (!encontrada) return { resultado: 'no_existe' };
        const { e, censo: z, candidato: c } = encontrada;
        if (z.id !== null) throw Object.assign(new Error('Esta entrevista es de un censo'), { code: '42501' });
        if (e.estado !== 'entrevistado') return { resultado: 'no_entrevistado' };
        const campos = [
          ['servicio', c.piso !== paciente.piso], ['cama', c.cama !== paciente.cama],
          ['nombre', c.nombre !== paciente.nombre], ['cedula', c.cedula !== paciente.cedula],
        ].filter(([, cambio]) => cambio).map(([campo]) => campo);
        if (campos.length === 0) return this.corregirEntrevista(id, datosDeLaEntrevista, version);
        if (!sePuedeCorregir(e.entrevistadoEn)) return { resultado: 'vencido' };
        if ((e.version ?? 1) !== version) return { resultado: 'ya_corregida', por: await nombreDe(e.corregidoPor ?? e.entrevistadoPor) };
        const claveNueva = `${paciente.cedula}|${c.fecha_ingreso}`;
        if (claveNueva !== c.clave && todos().some(({ candidato }) => candidato.clave === claveNueva)) return { resultado: 'cedula_en_uso' };
        const resultado = await this.corregirEntrevista(id, datosDeLaEntrevista, version);
        if (resultado.resultado !== 'ok') return resultado;
        base.sinCenso.candidatos.delete(c.clave);
        base.entrevistas.delete(c.clave);
        Object.assign(c, {
          piso: paciente.piso, cama: paciente.cama, nombre: paciente.nombre, nombre_busqueda: paciente.nombre_busqueda,
          cedula: paciente.cedula, clave: claveNueva,
        });
        base.sinCenso.candidatos.set(claveNueva, c);
        base.entrevistas.set(claveNueva, e);
        e.version = (e.version ?? 1) + 1;
        base.historial.push({ accion: 'corregir', por: await yo(), candidatoId: c.id, entrevistaId: id, campos });
        return resultado;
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
        const otraHora = (desde ?? null) !== null && candidato.decidido_en !== (desdeEn ?? null);
        if (candidato.decision !== (desde ?? null) || otraHora) {
          if (candidato.decision === decision && candidato.decidido_por === quien) return { resultado: 'ok' };
          return { resultado: 'ya_revisado', por: await nombreDe(candidato.decidido_por) };
        }
        if (candidato.decision === decision) return { resultado: 'ok' };
        if (entrevista?.estado === 'entrevistado') return { resultado: 'ya_entrevistado' };
        if (entrevista?.estado === 'salio' && !sePuedeDeshacer(entrevista.salioEn)) return { resultado: 'salio_bloqueado' };

        if (decision === 'no_entrevistar' && entrevista?.estado === 'pendiente') {
          const otra = otraPersona(entrevista, quien);
          if (otra) {
            const pendiente = pedidoPendiente(entrevista.id);
            if (pendiente && pendiente.pedidoPor === quien) {
              return { resultado: 'pedido', pedido: pendiente.id, vence_en: vence(pendiente), para: await nombreDe(pendiente.para) };
            }
            if (pendiente) return { resultado: 'pedido_pendiente', vence_en: vence(pendiente), por: await nombreDe(pendiente.pedidoPor) };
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
