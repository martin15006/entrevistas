'use strict';

// Un formulario con data-un-envio ("Entrar", "Cerrar sesión") se manda una sola vez: otro clic o Enter ya no hace nada.
(() => {
  function bloquear(formulario, bloqueado) {
    if (bloqueado) formulario.dataset.enviando = 'si';
    else delete formulario.dataset.enviando;
    if (bloqueado) formulario.setAttribute('aria-busy', 'true');
    else formulario.removeAttribute('aria-busy');
    for (const boton of formulario.querySelectorAll('button[type="submit"]')) boton.disabled = bloqueado;
  }

  document.addEventListener('submit', (evento) => {
    const formulario = evento.target;
    if (!(formulario instanceof HTMLFormElement) || !formulario.hasAttribute('data-un-envio')) return;
    if (formulario.dataset.enviando === 'si') {
      evento.preventDefault();
      return;
    }
    // Se bloquea cuando ya opinaron los demás scripts: si uno detuvo el envío (la pregunta de salir sin guardar), no se bloquea.
    setTimeout(() => {
      if (!evento.defaultPrevented) bloquear(formulario, true);
    });
  });

  // Al volver con "atrás", el navegador puede mostrar la página guardada con el botón bloqueado.
  window.addEventListener('pageshow', (evento) => {
    if (!evento.persisted) return;
    for (const formulario of document.querySelectorAll('form[data-enviando]')) bloquear(formulario, false);
  });
})();
