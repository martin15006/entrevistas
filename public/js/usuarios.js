'use strict';

// Las acciones sobre las cuentas en un modal sobre la lista: los errores salen dentro del modal.
// Sin JavaScript, cada botón abre la página de su acción.

(() => {
  const modal = document.getElementById('modal-cuenta');
  const formulario = document.getElementById('modal-cuenta-formulario');
  if (!modal?.showModal || !formulario) return;
  const titulo = document.getElementById('modal-cuenta-titulo');
  const pregunta = document.getElementById('modal-cuenta-pregunta');
  const error = document.getElementById('modal-cuenta-error');
  const etiqueta = document.getElementById('modal-cuenta-etiqueta');
  const boton = document.getElementById('modal-cuenta-boton');
  const cancelar = document.getElementById('modal-cuenta-cancelar');
  const envolturas = [...formulario.querySelectorAll('[data-campo]')];
  const confirmar = formulario.elements.confirmar;
  const temporal = formulario.elements.contrasena;
  const generar = document.getElementById('modal-cuenta-generar');
  let direccion = '';

  /** Se arma la dirección completa como el navegador: así "//otro-sitio" no pasa. */
  function mismoSitio(destino) {
    if (typeof destino !== 'string' || !destino.startsWith('/')) return false;
    try {
      return new URL(destino, window.location.origin).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function mostrarError(mensaje) {
    error.textContent = mensaje || '';
    error.hidden = !mensaje;
  }

  // Borra todo lo escrito y vuelve a tapar la contraseña temporal.
  function vaciar() {
    formulario.reset();
    temporal.type = 'password';
  }

  function abrir(enlace) {
    const d = enlace.dataset;
    const visibles = new Set((d.campos || '').split(' ').filter(Boolean));
    vaciar();
    // Un campo escondido también se desactiva: así no viaja con el formulario.
    for (const envoltura of envolturas) {
      const ver = visibles.has(envoltura.dataset.campo);
      envoltura.hidden = !ver;
      for (const control of envoltura.querySelectorAll('input, select')) control.disabled = !ver;
    }
    formulario.elements.nombre.value = d.nombre || '';
    formulario.elements.rol.value = d.rol || 'usuario';
    titulo.textContent = d.titulo || '';
    pregunta.textContent = d.pregunta || '';
    pregunta.hidden = !d.pregunta;
    etiqueta.textContent = d.etiqueta || '';
    boton.textContent = d.boton || '';
    mostrarError('');
    direccion = enlace.getAttribute('href');
    modal.showModal();
    const primero = envolturas.find((e) => !e.hidden)?.querySelector('input, select') ?? confirmar;
    primero.focus();
  }

  document.addEventListener('click', (evento) => {
    const enlace = evento.target instanceof Element ? evento.target.closest('a[data-modal]') : null;
    if (!enlace || evento.button !== 0 || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
    evento.preventDefault();
    abrir(enlace);
  });

  formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (boton.disabled || !mismoSitio(direccion)) return;
    boton.disabled = true;
    try {
      const respuesta = await fetch(direccion, {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-CSRF-Token': document.body.dataset.csrf || '' },
        body: new URLSearchParams(new FormData(formulario)),
        credentials: 'same-origin',
      });
      const datos = await respuesta.json().catch(() => ({}));
      if (mismoSitio(datos.ir)) {
        window.location.assign(datos.ir);
        return;
      }
      if (respuesta.status === 401) {
        window.location.assign('/login');
        return;
      }
      mostrarError(datos.error || formulario.dataset.conexion);
    } catch {
      mostrarError(formulario.dataset.conexion);
    } finally {
      boton.disabled = false;
    }
    // La contraseña de quien confirma no queda escrita después de un error.
    confirmar.value = '';
    confirmar.focus();
  });

  // La generada se muestra sin puntos para poder dictarla, y se puede cambiar.
  if (typeof window.contrasenaAlAzar === 'function') {
    generar?.addEventListener('click', () => {
      temporal.value = window.contrasenaAlAzar();
      temporal.type = 'text';
      temporal.focus();
      temporal.select();
    });
  } else if (generar) {
    generar.hidden = true;
  }

  cancelar?.addEventListener('click', () => modal.close());
  // Al cerrar (Cancelar, Escape) se borra todo lo escrito, también las contraseñas.
  modal.addEventListener('close', () => {
    vaciar();
    mostrarError('');
  });
  // Al volver con «atrás», el modal no queda abierto con lo escrito.
  window.addEventListener('pageshow', () => {
    if (modal.open) modal.close();
    vaciar();
  });
})();
