'use strict';

// Escrito sin "?.", "??", flechas ni async: así también corre en celulares viejos.
// Si al navegador le falta algo, el script no hace nada y queda el formulario normal.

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

  var MINIMO = 3;
  // Milisegundos sin escribir antes de buscar.
  var ESPERA = 250;
  // Como FORMA en lib/sobre.js.
  var SOBRE = /^[A-Za-z0-9_-]{1,800}$/;
  var csrf = document.body.dataset.csrf || '';
  var temporizador = null;
  var ultima = 0;
  var buscado = limpio(campo.value);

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

  function pintar(datos) {
    while (lista.firstChild) lista.removeChild(lista.firstChild);
    (datos.resultados || []).forEach(function (r) {
      var ver = String(r.ver || '');
      // Solo enlaces de esta app.
      if (ver.indexOf('/entrevistas/') !== 0) return;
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

  /** Si falla, se borran los resultados anteriores (se podría tocar "Ver" en otro paciente) y se puede reintentar. */
  function sinConexion() {
    pintar({ resultados: [], mensaje: formulario.dataset.conexion, anuncio: formulario.dataset.conexion, b: null });
    buscado = null;
  }

  /** Si se volvió a entrar en otra pestaña, el token cambió: se pide el nuevo una vez. */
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
          window.location.assign('/login');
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

  function revisar(inmediato) {
    clearTimeout(temporizador);
    var texto = limpio(campo.value);
    if (texto === buscado && !inmediato) return;
    if (largo(texto) < MINIMO) {
      // Lo que estaba en camino ya no sirve.
      ultima += 1;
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
  formulario.addEventListener('submit', function (evento) {
    evento.preventDefault();
    revisar(true);
  });
}());
