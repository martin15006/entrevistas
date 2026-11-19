'use strict';

// HU-14.2 · CB-22 · "Copiar" en cada campo de una entrevista (views/entrevista-ver.ejs).
// 1. El portapapeles del navegador (necesita HTTPS, o abrirla en este mismo PC).
// 2. Si no se puede, el método antiguo: un cuadro de texto escondido, seleccionado y copiado; solo
//    cuenta si el navegador dijo que sí Y el texto quedó seleccionado entero (PYA tanda 12).
// 3. Si tampoco, se selecciona el valor en la pantalla y se pide "Mantén presionado para copiar.".
// Al copiar, el botón dice "Copiado" durante 2 segundos, y se anuncia para quien usa lector de pantalla.
// Los botones nacen escondidos: sin JavaScript no sirven, y el texto se puede seleccionar a mano.
// Escrito sin "?." ni "??" (PYA tanda 12): así también corre en los celulares viejos de CB-22.
// Todo con textContent (CL-05).

(function () {
  var botones = document.querySelectorAll('button[data-copiar]');
  if (botones.length === 0) return;
  var acciones = document.getElementById('ver-acciones');
  var textoCopiado = acciones ? acciones.dataset.copiado || '' : '';
  var textoManten = acciones ? acciones.dataset.manten || '' : '';
  var aviso = document.getElementById('aviso-copiar');
  var anuncio = document.getElementById('anuncio-copiar');
  var DURA = 2000; // HU-14.2

  /** El método antiguo. true solo si el navegador dijo que sí y el texto quedó seleccionado entero. */
  function metodoAntiguo(texto) {
    var antes = document.activeElement;
    var area = document.createElement('textarea');
    area.value = texto;
    area.setAttribute('readonly', ''); // que no abra el teclado del celular
    Object.assign(area.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
    document.body.appendChild(area);
    area.focus();
    area.select();
    try {
      area.setSelectionRange(0, texto.length); // iOS no siempre selecciona con select()
    } catch (error) {
      // Algunos navegadores no lo dejan en un cuadro de solo lectura: queda lo de select().
    }
    var entero = area.selectionEnd - area.selectionStart === texto.length;
    var copiado = false;
    try {
      copiado = entero && document.execCommand('copy') === true;
    } catch (error) {
      copiado = false;
    }
    area.parentNode.removeChild(area);
    if (antes && typeof antes.focus === 'function') antes.focus(); // se vuelve al botón
    return copiado;
  }

  function alPortapapeles(texto) {
    var portapapeles = window.isSecureContext ? navigator.clipboard : null;
    if (portapapeles && typeof portapapeles.writeText === 'function') {
      // Si el navegador no da permiso, sigue con el método antiguo.
      return portapapeles.writeText(texto).then(function () { return true; }, function () { return metodoAntiguo(texto); });
    }
    return Promise.resolve(metodoAntiguo(texto));
  }

  /** CB-22 · Deja el valor seleccionado en la pantalla, para copiarlo a mano. */
  function seleccionar(elemento) {
    var rango = document.createRange();
    rango.selectNodeContents(elemento);
    var seleccion = window.getSelection();
    seleccion.removeAllRanges();
    seleccion.addRange(rango);
  }

  Array.prototype.forEach.call(botones, function (boton) {
    boton.hidden = false;
    var original = boton.textContent;
    var nombre = boton.dataset.nombre || '';
    var temporizador = null;
    boton.addEventListener('click', function () {
      alPortapapeles(boton.dataset.copiar || '').then(function (copiado) {
        if (copiado) {
          if (aviso) aviso.hidden = true;
          window.getSelection().removeAllRanges(); // lo seleccionado de un intento anterior ya no sirve
          boton.textContent = textoCopiado;
          if (anuncio) anuncio.textContent = nombre ? textoCopiado + ': ' + nombre : textoCopiado;
          clearTimeout(temporizador);
          temporizador = setTimeout(function () {
            boton.textContent = original;
            if (anuncio) anuncio.textContent = '';
          }, DURA);
          return;
        }
        var valor = document.getElementById(boton.dataset.valor || '');
        if (valor) seleccionar(valor);
        if (aviso) {
          aviso.textContent = textoManten;
          aviso.hidden = false;
        }
      });
    });
  });
}());
