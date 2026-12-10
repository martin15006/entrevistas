'use strict';

(() => {
  const pagina = document.getElementById('subir-censo');
  if (!pagina) return;

  const csrf = document.body.dataset.csrf || '';
  const tamanoMaximo = Number(pagina.dataset.tamanoMaximo);
  const mensajes = {
    grande: pagina.dataset.mensajeGrande,
    sinArchivo: pagina.dataset.mensajeSinArchivo,
    conexion: pagina.dataset.mensajeConexion,
  };

  const elemento = (id) => document.getElementById(id);
  const formulario = elemento('form-censo');
  const archivo = elemento('archivo');
  const leer = elemento('leer');
  const aviso = elemento('aviso');
  const resumen = elemento('resumen');
  const linea = elemento('resumen-linea');
  const avisos = elemento('resumen-avisos');
  const elegirFecha = elemento('elegir-fecha');
  const fecha = elemento('fecha');
  const confirmar = elemento('confirmar');
  const cancelar = elemento('cancelar');

  // Un toque doble no manda dos veces.
  let ocupado = false;
  // Si llegan dos resúmenes, solo se pinta el más reciente.
  let pedidoDeResumen = 0;
  let esperaDeFecha = null;

  function mostrarAviso(texto) {
    aviso.textContent = texto || '';
    aviso.hidden = !texto;
  }

  function ocupar(si) {
    ocupado = si;
    // La fecha no se bloquea: al teclearla, bloquearla en medio hacía perder las teclas siguientes.
    for (const boton of [leer, confirmar, cancelar]) boton.disabled = si;
    pagina.setAttribute('aria-busy', si ? 'true' : 'false');
  }

  async function enviar(ruta) {
    const parametros = new URLSearchParams();
    if (fecha.value) parametros.set('fecha', fecha.value);
    let respuesta;
    try {
      respuesta = await fetch(`${ruta}?${parametros.toString()}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-CSRF-Token': csrf,
          Accept: 'application/json',
        },
        body: archivo.files[0],
        credentials: 'same-origin',
      });
    } catch {
      throw new Error(mensajes.conexion);
    }
    if (respuesta.status === 401) {
      window.location.assign('/login');
      return new Promise(() => {});
    }
    let datos = {};
    try {
      datos = await respuesta.json();
    } catch {
      datos = {};
    }
    if (!respuesta.ok) {
      const error = new Error(datos.error || mensajes.conexion);
      // El servidor rechazó el archivo (4xx): hay que elegir otro. Un 5xx no es culpa del archivo, ni la fecha elegida a mano.
      error.archivoMalo = respuesta.status >= 400 && respuesta.status < 500 && datos.codigo !== 'SIN_FECHA';
      throw error;
    }
    return datos;
  }

  function pintarResumen(datos) {
    linea.textContent = datos.linea;
    avisos.replaceChildren(...datos.avisos.map((texto) => {
      const item = document.createElement('li');
      item.textContent = texto;
      return item;
    }));
    elegirFecha.hidden = !datos.sinFecha;
    resumen.hidden = false;
  }

  function volverAEmpezar() {
    clearTimeout(esperaDeFecha);
    pedidoDeResumen += 1;
    resumen.hidden = true;
    linea.textContent = '';
    avisos.replaceChildren();
    elegirFecha.hidden = true;
    archivo.disabled = false;
    archivo.value = '';
    leer.hidden = false;
    mostrarAviso('');
    archivo.focus();
  }

  async function leerCenso() {
    if (ocupado) return;
    mostrarAviso('');
    const elegido = archivo.files[0];
    if (!elegido) {
      mostrarAviso(mensajes.sinArchivo);
      return;
    }
    if (elegido.size > tamanoMaximo) {
      mostrarAviso(mensajes.grande);
      archivo.value = '';
      return;
    }
    ocupar(true);
    try {
      pintarResumen(await enviar('/censo/leer'));
      // Lo que se confirma es lo que se vio en el resumen.
      archivo.disabled = true;
      leer.hidden = true;
      confirmar.focus();
    } catch (error) {
      mostrarAviso(error.message);
      // Si falló la conexión, el archivo sigue elegido para volver a intentar.
      if (error.archivoMalo) archivo.value = '';
    } finally {
      ocupar(false);
    }
  }

  formulario.addEventListener('submit', (evento) => {
    evento.preventDefault();
    leerCenso();
  });

  async function releerConLaFecha() {
    pedidoDeResumen += 1;
    const este = pedidoDeResumen;
    try {
      const datos = await enviar('/censo/leer');
      if (este === pedidoDeResumen) {
        mostrarAviso('');
        pintarResumen(datos);
      }
    } catch (error) {
      if (este === pedidoDeResumen) mostrarAviso(error.message);
    }
  }

  fecha.addEventListener('change', () => {
    if (resumen.hidden) return;
    clearTimeout(esperaDeFecha);
    esperaDeFecha = setTimeout(releerConLaFecha, 400);
  });

  confirmar.addEventListener('click', async () => {
    if (ocupado) return;
    clearTimeout(esperaDeFecha);
    pedidoDeResumen += 1;
    mostrarAviso('');
    ocupar(true);
    try {
      const datos = await enviar('/censo/guardar');
      // Solo se va a una página de este sitio: se compara el origen completo (una expresión regular se podía engañar).
      let destino = '/censo';
      try {
        const url = new URL(String(datos.redirigir), window.location.origin);
        if (url.origin === window.location.origin) destino = url.pathname + url.search;
      } catch {
        destino = '/censo';
      }
      window.location.assign(destino);
    } catch (error) {
      mostrarAviso(error.message);
      ocupar(false);
    }
  });

  cancelar.addEventListener('click', () => {
    if (!ocupado) volverAEmpezar();
  });
})();
