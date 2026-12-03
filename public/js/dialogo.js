'use strict';

// La pregunta dentro de la página (no en una ventana del navegador), compartida por varias pantallas.

(() => {
  const dialogo = document.getElementById('dialogo');
  const texto = document.getElementById('dialogo-texto');
  const si = document.getElementById('dialogo-si');
  const no = document.getElementById('dialogo-no');
  const aviso = document.getElementById('aviso-accion');
  let temporizador = null;
  let abierta = null;

  function preguntarEnPagina(pregunta, textoSi, textoNo, { alEscapar = false } = {}) {
    if (!dialogo?.showModal || dialogo.open) return null;
    texto.textContent = pregunta;
    si.textContent = textoSi;
    no.textContent = textoNo;
    let terminar;
    const promesa = new Promise((resolver) => {
      terminar = (respuesta) => {
        si.removeEventListener('click', alSi);
        no.removeEventListener('click', alNo);
        dialogo.removeEventListener('cancel', alCancelar);
        abierta = null;
        if (dialogo.open) dialogo.close();
        resolver(respuesta);
      };
      const alSi = () => terminar(true);
      const alNo = () => terminar(false);
      const alCancelar = (evento) => { evento.preventDefault(); terminar(alEscapar); };
      si.addEventListener('click', alSi);
      no.addEventListener('click', alNo);
      dialogo.addEventListener('cancel', alCancelar);
    });
    abierta = { promesa, terminar };
    dialogo.showModal();
    si.focus();
    return promesa;
  }

  function cerrarPregunta(promesa) {
    if (abierta && abierta.promesa === promesa) abierta.terminar(null);
  }

  function mostrarAviso(mensaje) {
    if (!aviso) return;
    clearTimeout(temporizador);
    aviso.textContent = mensaje || '';
    aviso.hidden = !mensaje;
    if (mensaje) temporizador = setTimeout(() => { aviso.hidden = true; }, 10000);
  }

  /** Se arma la dirección completa como el navegador: así "//otro-sitio" no pasa. */
  function mismoSitio(direccion) {
    if (typeof direccion !== 'string' || !direccion.startsWith('/')) return false;
    try {
      return new URL(direccion, window.location.origin).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  window.preguntarEnPagina = preguntarEnPagina;
  window.cerrarPregunta = cerrarPregunta;
  window.mostrarAvisoDeAccion = mostrarAviso;
  window.mismoSitio = mismoSitio;

  document.addEventListener('click', async (evento) => {
    const enlace = evento.target instanceof Element ? evento.target.closest('a[data-confirmar]') : null;
    if (!enlace || evento.button !== 0 || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
    const pregunta = preguntarEnPagina(enlace.dataset.pregunta || '', enlace.dataset.si || '', enlace.dataset.no || '');
    if (!pregunta) return;
    evento.preventDefault();
    if ((await pregunta) !== true) return;

    enlace.setAttribute('aria-disabled', 'true');
    try {
      const respuesta = await fetch(enlace.dataset.accion, {
        method: 'POST',
        headers: { 'X-CSRF-Token': document.body.dataset.csrf || '', Accept: 'application/json' },
        credentials: 'same-origin',
      });
      if (respuesta.status === 401) {
        window.location.assign('/login');
        return;
      }
      const datos = await respuesta.json().catch(() => ({}));
      if (respuesta.ok && datos.ok) {
        // El formulario ya no pregunta al salir.
        document.dispatchEvent(new CustomEvent('entrevistas:saliendo'));
        window.location.assign(mismoSitio(datos.ir) ? datos.ir : '/entrevistas');
        return;
      }
      mostrarAviso(datos.error || enlace.dataset.conexion || '');
    } catch {
      mostrarAviso(enlace.dataset.conexion || '');
    } finally {
      enlace.removeAttribute('aria-disabled');
    }
  });
})();
