'use strict';

// HU-13 · Buscar mientras se escribe (enmienda 10), en views/buscar.ejs.
// - Desde la 3.ª letra, pide los resultados con POST (lo escrito va en el cuerpo, nunca en la
//   dirección: HU-13.5) después de una espera corta, y deja en la dirección solo el sobre cerrado
//   que devuelve el servidor (history.replaceState), para que "atrás" y "Volver" la muestren otra vez.
// - Con 1 o 2 letras, "Escribe al menos 3 letras o números." sin preguntar al servidor (HU-13.4).
// - Si llegan respuestas fuera de orden, solo cuenta la de la última búsqueda.
// - Cada resultado se arma con la plantilla y textContent (CL-05).
// Si al navegador le falta algo de esto, el script no hace nada y queda el formulario normal
// (botón "Buscar"). Escrito sin "?.", "??", flechas ni async: así también corre en celulares viejos.

(function () {
  var formulario = document.getElementById('buscar-formulario');
  var campo = document.getElementById('texto');
  var lista = document.getElementById('buscar-resultados');
  var plantilla = document.getElementById('buscar-plantilla');
  var mensaje = document.getElementById('buscar-mensaje');
  var mas = document.getElementById('buscar-mas');
  var anuncio = document.getElementById('buscar-anuncio');
  if (!formulario || !campo || !lista || !plantilla || !mensaje || !mas || !anuncio) return;
  if (!('content' in plantilla) || !window.fetch || !window.history || !window.history.replaceState) return;

  var MINIMO = 3; // HU-13.4
  var ESPERA = 250; // milisegundos sin escribir antes de buscar
  var SOBRE = /^[A-Za-z0-9_-]{1,800}$/; // como FORMA en lib/sobre.js
  var csrf = document.body.dataset.csrf || '';
  var temporizador = null;
  var ultima = 0; // número de la última búsqueda pedida
  var buscado = limpio(campo.value); // lo que ya está en pantalla

  function limpio(texto) {
    return String(texto || '').replace(/\s+/g, ' ').trim();
  }

  function largo(texto) {
    return Array.from ? Array.from(texto).length : texto.length;
  }

  function mostrar(elemento, texto) {
    elemento.textContent = texto || '';
    elemento.hidden = !texto;
  }

  /** Pone en pantalla lo que respondió el servidor (o un aviso sin resultados). */
  function pintar(datos) {
    while (lista.firstChild) lista.removeChild(lista.firstChild);
    (datos.resultados || []).forEach(function (r) {
      var ver = String(r.ver || '');
      if (ver.indexOf('/entrevistas/') !== 0) return; // solo enlaces de esta app
      var copia = plantilla.content.cloneNode(true);
      copia.querySelector('.buscar__titulo').textContent = r.titulo || '';
      copia.querySelector('.buscar__linea').textContent = r.linea || '';
      copia.querySelector('.buscar__ver').setAttribute('href', ver);
      lista.appendChild(copia);
    });
    mostrar(mensaje, datos.mensaje);
    mostrar(mas, datos.hayMas);
    anuncio.textContent = datos.anuncio || '';
    var b = typeof datos.b === 'string' && SOBRE.test(datos.b) ? datos.b : '';
    window.history.replaceState(null, '', b ? '/buscar?b=' + b : '/buscar');
  }

  /**
   * La búsqueda falló: no quedan en pantalla los resultados de lo escrito ANTES (se podría tocar "Ver" en
   * otro paciente), la dirección vuelve a /buscar y escribir de nuevo lo mismo vuelve a intentar (PYA tanda 13).
   */
  function sinConexion() {
    pintar({ resultados: [], mensaje: formulario.dataset.conexion, anuncio: formulario.dataset.conexion, b: null });
    buscado = null;
  }

  /** CB-02 · Si se volvió a entrar en otra pestaña, el token cambió: se pide el nuevo una vez. */
  function renovarToken() {
    return fetch('/token', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (respuesta) {
        if (!respuesta.ok) return false;
        return respuesta.json().then(function (datos) {
          if (!datos || typeof datos.token !== 'string' || !datos.token) return false;
          csrf = datos.token;
          document.body.dataset.csrf = csrf;
          var oculto = formulario.querySelector('input[name="_csrf"]');
          if (oculto) oculto.value = csrf;
          return true;
        });
      });
  }

  function pedir(texto) {
    return fetch('/buscar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Accept: 'application/json' },
      body: JSON.stringify({ texto: texto }),
      credentials: 'same-origin',
    });
  }

  function buscar(texto) {
    ultima += 1;
    var numero = ultima;
    pedir(texto)
      .then(function (respuesta) {
        if (respuesta.status !== 403) return respuesta;
        return renovarToken().then(function (renovado) { return renovado ? pedir(texto) : respuesta; });
      })
      .then(function (respuesta) {
        if (respuesta.status === 401) {
          window.location.assign('/login'); // la sesión se cerró: a entrar de nuevo (no hay nada sin guardar)
          return null;
        }
        if (!respuesta.ok) throw new Error('respuesta ' + respuesta.status);
        return respuesta.json();
      })
      .then(function (datos) {
        if (datos && numero === ultima) pintar(datos);
      })
      .catch(function () {
        if (numero === ultima) sinConexion();
      });
  }

  /** Decide qué hacer con lo escrito: nada, el aviso de 3 letras o buscar. */
  function revisar(inmediato) {
    clearTimeout(temporizador);
    var texto = limpio(campo.value);
    if (texto === buscado && !inmediato) return;
    if (largo(texto) < MINIMO) {
      ultima += 1; // lo que estaba en camino ya no sirve
      buscado = texto;
      var aviso = texto ? formulario.dataset.corto : '';
      pintar({ resultados: [], mensaje: aviso, anuncio: aviso, b: null });
      return;
    }
    if (inmediato) {
      buscado = texto;
      buscar(texto);
      return;
    }
    temporizador = setTimeout(function () {
      buscado = texto;
      buscar(texto);
    }, ESPERA);
  }

  campo.addEventListener('input', function () { revisar(false); });
  // Enter o el botón "Buscar": busca ya, sin recargar la página.
  formulario.addEventListener('submit', function (evento) {
    evento.preventDefault();
    revisar(true);
  });
}());
