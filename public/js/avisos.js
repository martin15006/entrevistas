'use strict';

// Los avisos de éxito que manda el servidor pasan a flotar arriba y se van a los 5 segundos.
// Sin JavaScript se quedan quietos dentro de la página, así nunca queda uno fijo tapando la pantalla.
(() => {
  for (const aviso of document.querySelectorAll('[data-flotante]')) {
    aviso.classList.add('aviso--flotante');
    setTimeout(() => { aviso.hidden = true; }, 5000);
  }
})();
