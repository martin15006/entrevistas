'use strict';

// La pregunta dentro de la página (RNF-11), compartida por Entrevistas, el formulario y Revisión.
// - window.preguntarEnPagina(texto, si, no, { alEscapar }) → Promise<true | false | alEscapar>, o null
//   si el navegador no tiene <dialog> o ya hay una pregunta abierta (entonces la pantalla sigue como
//   sin JavaScript). La tecla Esc o el "atrás" de Android valen alEscapar: false (= Cancelar) si no se
//   dice otra cosa; el pedido de rojo usa null, porque cerrar la pregunta no es responderla (PYA tanda 10).
// - window.cerrarPregunta(promesa) cierra ESA pregunta sin respuesta (vale null); si la abierta es otra,
//   no la toca (por ejemplo, si el pedido de rojo ya no sigue mientras se pregunta "Salió").
// - window.mismoSitio(direccion) dice si una dirección es de esta misma página web.
// - Los enlaces con data-confirmar (HU-10: "Salió" y "Deshacer") preguntan aquí y, si se confirma,
//   mandan la acción con fetch y van adonde diga el servidor. Sin JavaScript, el enlace lleva a una
//   página que pregunta (views/confirmar.ejs).
// Todo el texto se pone con textContent, nunca como HTML (CL-05).

(() => {
  const dialogo = document.getElementById('dialogo');
  const texto = document.getElementById('dialogo-texto');
  const si = document.getElementById('dialogo-si');
  const no = document.getElementById('dialogo-no');
  const aviso = document.getElementById('aviso-accion');
  let temporizador = null;
  let abierta = null; // { promesa, terminar } la pregunta que está en pantalla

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
      const alCancelar = (evento) => { evento.preventDefault(); terminar(alEscapar); }; // Esc o "atrás"
      si.addEventListener('click', alSi);
      no.addEventListener('click', alNo);
      dialogo.addEventListener('cancel', alCancelar);
    });
    abierta = { promesa, terminar };
    dialogo.showModal();
    si.focus();
    return promesa;
  }

  /** Cierra esa pregunta sin respuesta (vale null). Si la que está abierta es otra, no hace nada. */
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

  /**
   * Una dirección de esta misma página web, como "/entrevistas?salio=5". Se arma la dirección completa
   * como lo hace el navegador: así "/\t/otro-sitio" o "//otro-sitio" no pasan (PYA tanda 10).
   */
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

  // HU-10 · "Salió" y "Deshacer": pregunta, manda y va adonde diga el servidor.
  document.addEventListener('click', async (evento) => {
    const enlace = evento.target instanceof Element ? evento.target.closest('a[data-confirmar]') : null;
    if (!enlace || evento.button !== 0 || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
    const pregunta = preguntarEnPagina(enlace.dataset.pregunta || '', enlace.dataset.si || '', enlace.dataset.no || '');
    if (!pregunta) return; // sin <dialog>: el enlace lleva a la página que pregunta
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
        document.dispatchEvent(new CustomEvent('entrevistas:saliendo')); // el formulario ya no pregunta al salir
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
