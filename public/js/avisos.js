'use strict';

// Los avisos de éxito flotan arriba y se van a los 5 segundos; sin JavaScript se quedan dentro de la página.
(() => {
  for (const aviso of document.querySelectorAll('[data-flotante]')) {
    aviso.classList.add('aviso--flotante');
    setTimeout(() => { aviso.hidden = true; }, 5000);
  }
})();
