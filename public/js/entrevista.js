'use strict';

(() => {
  const formulario = document.getElementById('entrevista');
  if (!formulario) return;

  const id = formulario.dataset.id;
  const igual = formulario.dataset.igual === '1';
  const corrigiendo = formulario.dataset.modo === 'corregir';
  // Una entrevista sin censo todavía no existe: no hay "En curso" ni pedidos que mirar.
  const nueva = formulario.dataset.modo === 'nueva';
  const bajoElAviso = document.getElementById('enlace-entrevista');
  const textoConexion = formulario.dataset.mensajeConexion || '';
  let csrf = document.body.dataset.csrf || '';
  const aviso = document.getElementById('aviso-entrevista');
  const entrarDeNuevo = document.getElementById('entrar-de-nuevo');
  const guardar = document.getElementById('guardar');
  const relato = document.getElementById('relato');
  const contador = document.getElementById('contador-relato');
  const placa = document.getElementById('placa');
  const noSabe = document.getElementById('placa_no_sabe');
  const dialogo = document.getElementById('salir-sin-guardar');
  const salir = document.getElementById('salir');

  let sucio = false;
  let guardada = false;
  let ocupado = false;
  let tokenViejo = false;
  // La hora de mi apertura, para soltar solo esa.
  let desde = null;
  let destino = null;
  let formularioPendiente = null;

  const ruta = (accion) => `/entrevistas/${encodeURIComponent(id)}/${accion}`;
  const cabeceras = (extra = {}) => ({ 'X-CSRF-Token': csrf, ...extra });
  const mismoSitio = (direccion) => window.mismoSitio?.(direccion) === true;

  if (!corrigiendo && !nueva) (async () => {
    try {
      const respuesta = await fetch(ruta('abrir'), {
        method: 'POST',
        headers: cabeceras({ 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }),
        credentials: 'same-origin',
        body: new URLSearchParams(igual ? { igual: '1' } : {}),
      });
      if (respuesta.ok) {
        const datos = await respuesta.json().catch(() => ({}));
        desde = typeof datos.desde === 'string' ? datos.desde : null;
      } else if ((respuesta.status === 409 || respuesta.status === 404) && !sucio) {
        window.location.replace(window.location.pathname);
      }
    } catch {
      // Sin conexión al abrir: a los 15 minutos se suelta igual.
    }
  })();

  function soltar() {
    if (guardada || !desde) return;
    navigator.sendBeacon?.(ruta('soltar'), new URLSearchParams({ _csrf: csrf, desde }));
  }
  window.addEventListener('pagehide', soltar);

  for (const nombre of ['edad', 'telefono']) {
    const campo = document.getElementById(nombre);
    campo?.addEventListener('input', () => {
      const limpio = campo.value.replace(/\D/g, '');
      if (limpio !== campo.value) campo.value = limpio;
    });
  }

  function contar() {
    if (relato && contador) contador.textContent = `${relato.value.length}/${relato.maxLength}`;
  }
  relato?.addEventListener('input', contar);
  contar();

  function bloquearPlaca() {
    if (!placa || !noSabe) return;
    if (noSabe.checked) placa.value = '';
    placa.disabled = noSabe.checked;
  }
  noSabe?.addEventListener('change', bloquearPlaca);
  bloquearPlaca();

  formulario.addEventListener('input', () => { sucio = true; });
  formulario.addEventListener('change', () => { sucio = true; });

  function preguntar() {
    if (!dialogo?.showModal) return false;
    dialogo.showModal();
    return true;
  }

  document.addEventListener('click', (evento) => {
    const enlace = evento.target instanceof Element ? evento.target.closest('a[href]') : null;
    if (!enlace || !sucio || enlace === salir || enlace.target === '_blank' || dialogo?.contains(enlace)) return;
    // "Salió" ya pregunta lo suyo.
    if (enlace.hasAttribute('data-confirmar')) return;
    if (evento.defaultPrevented || evento.button !== 0 || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
    destino = enlace.getAttribute('href');
    formularioPendiente = null;
    if (preguntar()) evento.preventDefault();
  });

  document.addEventListener('submit', (evento) => {
    const otro = evento.target;
    if (!sucio || otro === formulario || !(otro instanceof HTMLFormElement)) return;
    destino = null;
    formularioPendiente = otro;
    if (preguntar()) evento.preventDefault();
  });

  document.getElementById('seguir-editando')?.addEventListener('click', () => {
    destino = null;
    formularioPendiente = null;
    dialogo.close();
  });

  salir?.addEventListener('click', (evento) => {
    sucio = false;
    if (formularioPendiente) {
      evento.preventDefault();
      // .submit() no vuelve a pasar por la pregunta.
      formularioPendiente.submit();
      return;
    }
    if (mismoSitio(destino)) salir.setAttribute('href', destino);
  });

  // Única excepción a preguntar dentro de la página: el gesto "atrás" o cerrar la pestaña usan la pregunta del navegador.
  window.addEventListener('beforeunload', (evento) => {
    if (!sucio || guardada) return;
    evento.preventDefault();
    // Los navegadores viejos lo necesitan.
    evento.returnValue = '';
  });
  document.addEventListener('entrevistas:saliendo', () => { sucio = false; });

  // Cada 10 segundos se pregunta si hay un pedido de rojo. Si se cierra el diálogo con Esc, la pregunta queda escrita arriba.
  const CADA = 10000;
  const bloque = document.getElementById('pedido-rojo');
  const textoDelBloque = bloque?.querySelector('[data-pedido-texto]');
  if (bloque && document.getElementById('dialogo')?.showModal) bloque.hidden = true;
  let pedidoActual = null;
  let pregunta = null;

  function irA(direccion) {
    sucio = false;
    guardada = true;
    window.location.assign(mismoSitio(direccion) ? direccion : '/entrevistas');
  }

  function mostrarBloque(pedido) {
    if (!bloque || !textoDelBloque) return;
    textoDelBloque.textContent = pedido.texto;
    for (const opcion of bloque.querySelectorAll('form')) opcion.setAttribute('action', pedido.responder);
    bloque.hidden = false;
  }

  function olvidarPedido() {
    const abierta = pregunta;
    pregunta = null;
    pedidoActual = null;
    // Solo esa pregunta: si hay otra abierta, sigue.
    if (abierta) window.cerrarPregunta?.(abierta);
    if (bloque) bloque.hidden = true;
  }

  async function responderPedido(pedido, confirmar) {
    const respuesta = await fetch(pedido.responder, {
      method: 'POST',
      headers: cabeceras({ 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }),
      credentials: 'same-origin',
      body: new URLSearchParams({ confirmar: confirmar ? 'si' : 'no', volver: id }),
    });
    const datos = await respuesta.json().catch(() => ({}));
    if (datos.ir) {
      irA(datos.ir);
      return;
    }
    if (!respuesta.ok) throw new Error('no se pudo responder');
    if (bloque) bloque.hidden = true;
  }

  function preguntarPedido(pedido) {
    pedidoActual = pedido;
    const abierta = window.preguntarEnPagina?.(pedido.texto, formulario.dataset.mensajeConfirmar || '',
      formulario.dataset.mensajeCancelar || '', { alEscapar: null });
    if (!abierta) {
      mostrarBloque(pedido);
      return;
    }
    pregunta = abierta;
    abierta.then((confirmar) => {
      if (pregunta !== abierta) return;
      pregunta = null;
      if (confirmar === null) {
        mostrarBloque(pedido);
        return;
      }
      responderPedido(pedido, confirmar).catch(() => {
        mostrarBloque(pedido);
        mostrarAviso(textoConexion);
      });
    });
  }

  bloque?.addEventListener('submit', (evento) => {
    if (!pedidoActual) return;
    evento.preventDefault();
    // No es "salir sin guardar": no pasa por esa pregunta.
    evento.stopPropagation();
    const confirmar = evento.target.elements.confirmar?.value === 'si';
    responderPedido(pedidoActual, confirmar).catch(() => mostrarAviso(textoConexion));
  });

  async function mirarPedido() {
    try {
      const respuesta = await fetch(ruta('estado'), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      if (respuesta.status === 401) return;
      const datos = await respuesta.json().catch(() => ({}));
      if (datos.ir) {
        irA(datos.ir);
        return;
      }
      const pedido = datos.pedido;
      if (!pedido) {
        if (pedidoActual) olvidarPedido();
        return;
      }
      if (pedidoActual?.id !== pedido.id) {
        olvidarPedido();
        preguntarPedido(pedido);
      }
    } catch {
    }
  }
  if (!corrigiendo && !nueva) {
    mirarPedido();
    setInterval(mirarPedido, CADA);
  }

  function limpiarErrores() {
    for (const error of formulario.querySelectorAll('.campo__error')) {
      error.hidden = true;
      error.textContent = '';
    }
    for (const campo of formulario.querySelectorAll('[aria-invalid]')) campo.removeAttribute('aria-invalid');
  }

  function mostrarErrores(errores, primero) {
    for (const [nombre, texto] of Object.entries(errores || {})) {
      const error = document.getElementById(`error-${nombre}`);
      if (error) {
        error.textContent = String(texto);
        error.hidden = false;
      }
      document.getElementById(nombre)?.setAttribute('aria-invalid', 'true');
    }
    const campo = document.getElementById(primero) || document.getElementById(`error-${primero}`);
    const enfocable = campo?.matches?.('input, textarea') ? campo : campo?.querySelector?.('input');
    (campo?.closest('.campo, .declaracion') || campo)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    enfocable?.focus({ preventScroll: true });
  }

  // con: un botón debajo del aviso, por ejemplo a la entrevista pendiente de esa cédula.
  function mostrarAviso(texto, { entrar = false, con = null } = {}) {
    aviso.textContent = texto || '';
    aviso.hidden = !texto;
    if (entrarDeNuevo) entrarDeNuevo.hidden = !entrar;
    if (bajoElAviso) {
      const boton = bajoElAviso.querySelector('a');
      const sirve = con && mismoSitio(con.href) && boton;
      if (sirve) {
        boton.setAttribute('href', con.href);
        boton.textContent = String(con.texto || '');
      }
      bajoElAviso.hidden = !sirve;
    }
    if (texto) aviso.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function renovarToken() {
    const respuesta = await fetch('/token', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    const datos = await respuesta.json().catch(() => ({}));
    if (respuesta.status === 401) return { sesion: datos.error };
    if (!respuesta.ok || typeof datos.token !== 'string' || !datos.token) return null;
    csrf = datos.token;
    document.body.dataset.csrf = csrf;
    for (const oculto of document.querySelectorAll('input[name="_csrf"]')) oculto.value = csrf;
    tokenViejo = false;
    return 'ok';
  }

  async function enviar(extra = []) {
    return fetch(formulario.action, {
      method: 'POST',
      headers: cabeceras({ 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }),
      credentials: 'same-origin',
      body: new URLSearchParams([...new FormData(formulario), ...extra]),
    });
  }

  /** Manda el formulario; si el token venció (se entró de nuevo en otra pestaña), pide uno nuevo y lo manda otra vez, una sola. */
  async function mandar(extra = []) {
    let sinSesion = null;
    if (tokenViejo) {
      const renovado = await renovarToken();
      if (renovado?.sesion) sinSesion = renovado.sesion;
    }
    let respuesta = null;
    if (!sinSesion) {
      respuesta = await enviar(extra);
      if (respuesta.status === 403) {
        const renovado = await renovarToken();
        if (renovado === 'ok') respuesta = await enviar(extra);
        else if (renovado?.sesion) sinSesion = renovado.sesion;
      }
    }
    const datos = respuesta ? await respuesta.json().catch(() => ({})) : {};
    return { respuesta, datos, sinSesion };
  }

  formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (ocupado) return;
    ocupado = true;
    guardar.disabled = true;
    formulario.setAttribute('aria-busy', 'true');
    limpiarErrores();
    mostrarAviso('');

    try {
      let { respuesta, datos, sinSesion } = await mandar();

      // Entrevista nueva: el servidor revisó todo y falta la pregunta. "Guardar" la manda otra vez, ya confirmada.
      if (!sinSesion && respuesta.ok && datos.confirmar) {
        const pregunta = window.preguntarEnPagina?.(formulario.dataset.mensajeNueva || '',
          formulario.dataset.mensajeGuardar || '', formulario.dataset.mensajeRevisar || '');
        if (!pregunta) {
          // Sin el diálogo, la pregunta sale en una página aparte, como sin JavaScript.
          sucio = false;
          guardada = true;
          formulario.submit();
          return;
        }
        if ((await pregunta) !== true) return;
        ({ respuesta, datos, sinSesion } = await mandar([['confirmado', 'si']]));
      }

      if (sinSesion) {
        tokenViejo = true;
        mostrarAviso(sinSesion, { entrar: true });
        return;
      }

      if (respuesta.ok && datos.ok) {
        guardada = true;
        sucio = false;
        window.location.assign(mismoSitio(datos.ir) ? datos.ir : '/entrevistas');
        return;
      }
      if (respuesta.status === 422) {
        mostrarErrores(datos.errores, datos.primero);
      } else if (respuesta.status === 401) {
        tokenViejo = true;
        mostrarAviso(datos.error, { entrar: true });
      } else {
        mostrarAviso(datos.error || textoConexion, { con: datos.enlace });
      }
    } catch {
      mostrarAviso(textoConexion);
    } finally {
      if (!guardada) {
        ocupado = false;
        guardar.disabled = false;
        formulario.setAttribute('aria-busy', 'false');
      }
    }
  });
})();
