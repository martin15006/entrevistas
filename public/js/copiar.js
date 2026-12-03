'use strict';

// Escrito sin "?." ni "??": así también corre en celulares viejos.
// Si no hay portapapeles, usa el método antiguo; si tampoco, deja el texto seleccionado.

(function () {
  var botones = document.querySelectorAll('button[data-copiar]');
  if (botones.length === 0) return;
  var acciones = document.getElementById('ver-acciones');
  var textoCopiado = acciones ? acciones.dataset.copiado || '' : '';
  var textoManten = acciones ? acciones.dataset.manten || '' : '';
  var aviso = document.getElementById('aviso-copiar');
  var anuncio = document.getElementById('anuncio-copiar');
  var DURA = 2000;

  /** El método antiguo: solo cuenta si el navegador dijo que sí y el texto quedó seleccionado entero. */
  function metodoAntiguo(texto) {
    var antes = document.activeElement;
    var area = document.createElement('textarea');
    area.value = texto;
    // Que no abra el teclado del celular.
    area.setAttribute('readonly', '');
    Object.assign(area.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
    document.body.appendChild(area);
    area.focus();
    area.select();
    try {
      // iOS no siempre selecciona con select().
      area.setSelectionRange(0, texto.length);
    } catch (error) {
    }
    var entero = area.selectionEnd - area.selectionStart === texto.length;
    var copiado = false;
    try {
      copiado = entero && document.execCommand('copy') === true;
    } catch (error) {
      copiado = false;
    }
    area.parentNode.removeChild(area);
    if (antes && typeof antes.focus === 'function') antes.focus();
    return copiado;
  }

  function alPortapapeles(texto) {
    var portapapeles = window.isSecureContext ? navigator.clipboard : null;
    if (portapapeles && typeof portapapeles.writeText === 'function') {
      return portapapeles.writeText(texto).then(function () { return true; }, function () { return metodoAntiguo(texto); });
    }
    return Promise.resolve(metodoAntiguo(texto));
  }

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
          window.getSelection().removeAllRanges();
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
