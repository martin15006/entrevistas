'use strict';

(() => {
    const modal = document.getElementById('modal-contrasena');
    const abrir = document.getElementById('abrir-modal');
    const cerrar = document.getElementById('cerrar-modal');
    if (!modal?.showModal || !abrir || !cerrar) return;

    function mostrar() {
        modal.showModal();
        modal.querySelector('input[name="actual"]').focus();
    }

    abrir.addEventListener('click', mostrar);
    cerrar.addEventListener('click', () => modal.close());
    modal.addEventListener('close', () => modal.querySelector('form').reset());

    if (modal.hasAttribute('data-abrir')) mostrar();
})();