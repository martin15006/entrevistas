'use strict';

// Decide sin recargar: manda la decisión y vuelve a pedir la lista al servidor (la arma siempre él).

(() => {
  const pagina = document.getElementById('revision');
  if (!pagina) return;

  const csrf = document.body.dataset.csrf || '';
  const textoListo = pagina.dataset.mensajeListo || '';
  const textoConexion = pagina.dataset.mensajeConexion || '';
  const textoPedirSi = pagina.dataset.mensajePedirSi || '';
  const textoCancelar = pagina.dataset.mensajeCancelar || '';
  const estado = document.getElementById('estado-revision');
  const aviso = document.getElementById('aviso-revision');
  const ICONOS = { entrevistar: '🟢', no_entrevistar: '🔴' };
  const CADA = 10000;
  const vigilados = new Map();

  // Después de cambiar la lista, un doble toque rápido no debe decidir por el paciente que quedó bajo el dedo.
  const PAUSA_DESPUES_DE_CAMBIAR = 700;
  let ocupado = false;
  let quietoHasta = 0;
  const temporizadores = new Map();

  // Los avisos de éxito se van a los 5 segundos; los de error duran 10, para alcanzar a leer qué pasó.
  function mostrar(elemento, texto) {
    clearTimeout(temporizadores.get(elemento));
    elemento.hidden = !texto;
    elemento.textContent = texto || '';
    const segundos = elemento === estado ? 5 : 10;
    if (texto) temporizadores.set(elemento, setTimeout(() => mostrar(elemento, ''), segundos * 1000));
  }

  async function refrescarLista() {
    const actual = document.getElementById('revision-lista');
    const dia = actual?.dataset.dia;
    if (!dia) return;
    const revisadosAbierto = Boolean(document.getElementById('revisados')?.open);

    const respuesta = await fetch(`/revision?dia=${encodeURIComponent(dia)}`, {
      headers: { Accept: 'text/html' },
      credentials: 'same-origin',
    });
    if (respuesta.redirected && new URL(respuesta.url).pathname === '/login') {
      window.location.assign('/login');
      return;
    }
    const html = await respuesta.text();
    const nueva = new DOMParser().parseFromString(html, 'text/html').getElementById('revision-lista');
    if (!nueva) return;
    actual.replaceWith(nueva);
    const revisados = document.getElementById('revisados');
    if (revisados && revisadosAbierto) revisados.open = true;
    vigilarPedidos();
  }

  function enfocarCerca(indice) {
    const pacientes = document.querySelectorAll('#titulo-por-revisar ~ .grupo .candidato');
    const siguiente = pacientes[Math.min(indice, pacientes.length - 1)]?.querySelector('button');
    const titulo = document.getElementById('titulo-por-revisar');
    if (siguiente) siguiente.focus({ preventScroll: true });
    else if (titulo) {
      // Un título no recibe el foco si no se le permite.
      titulo.setAttribute('tabindex', '-1');
      titulo.focus({ preventScroll: true });
    }
  }

  function vigilarPedidos() {
    const enPantalla = new Set([...document.querySelectorAll('[data-pedido]')].map((e) => e.dataset.pedido));
    for (const [direccion, temporizador] of vigilados) {
      if (!enPantalla.has(direccion)) {
        clearTimeout(temporizador);
        vigilados.delete(direccion);
      }
    }
    for (const direccion of enPantalla) {
      if (!vigilados.has(direccion) && /^\/pedidos\/\d+$/.test(direccion)) vigilados.set(direccion, setTimeout(() => preguntarPorPedido(direccion), CADA));
    }
  }

  async function preguntarPorPedido(direccion) {
    try {
      const respuesta = await fetch(direccion, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      if (respuesta.status === 401) {
        window.location.assign('/login');
        return;
      }
      const datos = await respuesta.json().catch(() => ({}));
      if (respuesta.ok && datos.estado && datos.estado !== 'pendiente') {
        vigilados.delete(direccion);
        await refrescarLista();
        if (datos.texto) mostrar(datos.estado === 'cancelado' || datos.estado === 'sin_efecto' ? aviso : estado, datos.texto);
        return;
      }
    } catch {
    }
    if (vigilados.has(direccion)) vigilados.set(direccion, setTimeout(() => preguntarPorPedido(direccion), CADA));
  }

  async function mandar(formulario, extra = {}) {
    const cuerpo = new URLSearchParams(new FormData(formulario));
    for (const [nombre, valor] of Object.entries(extra)) cuerpo.set(nombre, valor);
    return fetch(formulario.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': csrf, Accept: 'application/json' },
      credentials: 'same-origin',
      body: cuerpo,
    });
  }

  pagina.addEventListener('submit', async (evento) => {
    const formulario = evento.target;
    if (!(formulario instanceof HTMLFormElement)) return;
    const esDecidir = formulario.hasAttribute('data-decidir');
    const esRetirar = formulario.hasAttribute('data-retirar');
    if (!esDecidir && !esRetirar) return;
    evento.preventDefault();
    if (ocupado || Date.now() < quietoHasta) return;

    const paciente = formulario.closest('.candidato');
    const botones = paciente ? [...paciente.querySelectorAll('button')] : [];
    const enPorRevisar = [...document.querySelectorAll('#titulo-por-revisar ~ .grupo .candidato')];
    const indice = Math.max(0, enPorRevisar.indexOf(paciente));
    const decision = formulario.elements.decision?.value;

    ocupado = true;
    for (const boton of botones) boton.disabled = true;
    pagina.setAttribute('aria-busy', 'true');
    mostrar(aviso, '');

    try {
      let respuesta = await mandar(formulario);
      if (respuesta.status === 401) {
        window.location.assign('/login');
        return;
      }
      let datos = await respuesta.json().catch(() => ({}));

      if (esDecidir && respuesta.status === 409 && datos.codigo === 'en_curso') {
        const pregunta = window.preguntarEnPagina?.(datos.error || '', textoPedirSi, textoCancelar);
        if (!pregunta || !(await pregunta)) {
          for (const boton of botones) boton.disabled = false;
          return;
        }
        respuesta = await mandar(formulario, { pedir: '1' });
        datos = await respuesta.json().catch(() => ({}));
      }

      await refrescarLista();
      quietoHasta = Date.now() + PAUSA_DESPUES_DE_CAMBIAR;
      enfocarCerca(indice);

      if (respuesta.ok && datos.pedido) {
        mostrar(estado, datos.pedido.texto || '');
      } else if (respuesta.ok && esRetirar && datos.texto) {
        mostrar(['confirmado', 'vencido'].includes(datos.resultado) ? estado : aviso, datos.texto);
      } else if (respuesta.ok && datos.ok && esDecidir) {
        const nombre = paciente?.dataset.nombre || '';
        mostrar(estado, `${ICONOS[decision] || ''} ${nombre} ${textoListo}`.trim());
      } else if (!respuesta.ok) {
        mostrar(aviso, datos.error || textoConexion);
      }
    } catch {
      for (const boton of botones) boton.disabled = false;
      mostrar(aviso, textoConexion);
    } finally {
      ocupado = false;
      pagina.setAttribute('aria-busy', 'false');
    }
  });

  vigilarPedidos();
})();
