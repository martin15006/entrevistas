'use strict';

// El día se escribe como 2026/12/18 (o 2026-12-18: el teclado numérico del celular no trae la «/»). Con JavaScript:
// - mientras se escribe, debajo del campo sale en rojo lo que está mal, y solo mientras está mal;
// - «Ver» no manda una fecha mal escrita;
// - un ícono abre el calendario del navegador, y el día elegido se escribe solo en el campo.
// Sin JavaScript, el campo de texto funciona igual: si llega algo mal, el servidor se queda en el día que estaba.
(() => {
  const esBisiesto = (anio) => (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  const diasDelMes = (anio, mes) => [31, esBisiesto(anio) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];

  /**
   * Qué texto del aviso corresponde a lo escrito ('' si está bien, o si solo falta terminar de escribirlo).
   * Con "completo" (al salir del campo o al tocar «Ver»), lo que falta por escribir también cuenta como error.
   */
  function revisar(crudo, completo) {
    // «-» vale lo mismo que «/», y se pueden mezclar.
    const texto = crudo.trim().replaceAll('-', '/');
    if (texto === '') return '';
    if (/[^0-9/]/.test(texto)) return /[\s.,:;_\\|]/.test(texto) ? 'separador' : 'soloNumeros';
    const partes = texto.split('/');
    const [anio, mes, dia] = partes;
    if (anio.length > 4 || (partes.length > 1 && anio.length !== 4)) return 'anio';
    if (partes.length > 3) return 'demasiadas';
    if (mes === '' && partes.length > 2) return 'mes';
    if (mes) {
      const cerrado = partes.length > 2 || completo || mes.length === 2;
      if (mes.length > 2 || (cerrado && (Number(mes) < 1 || Number(mes) > 12))) return 'mes';
    }
    if (dia) {
      const cerrado = dia.length === 2 || completo;
      if (dia.length > 2 || (cerrado && (Number(dia) < 1 || Number(dia) > diasDelMes(Number(anio), Number(mes))))) return 'dia';
    }
    if (completo && (partes.length < 3 || partes.some((parte) => parte === ''))) return 'incompleta';
    return '';
  }

  /** "2026/1/5" o "2026-1-5" → "2026-01-05" (lo que entiende el calendario del navegador); lo que no sea una fecha, vacío. */
  function aIso(escrito) {
    if (escrito.trim() === '' || revisar(escrito, true) !== '') return '';
    const [anio, mes, dia] = escrito.trim().replaceAll('-', '/').split('/');
    return `${anio}-${mes.padStart(2, '0')}-${dia.padStart(2, '0')}`;
  }

  for (const filtro of document.querySelectorAll('[data-fecha-escrita]')) {
    const campo = filtro.querySelector('input[type="text"]');
    const boton = filtro.querySelector('[data-fecha-boton]');
    const nativo = filtro.querySelector('[data-fecha-nativo]');
    if (!campo || !boton || !nativo) continue;

    const error = document.getElementById(campo.getAttribute('aria-describedby'));
    let avisos = {};
    try {
      avisos = JSON.parse(filtro.getAttribute('data-fecha-avisos') ?? '{}');
    } catch {
      avisos = {};
    }

    /** Muestra el texto rojo de esa clave (o lo quita, si no hay clave). Devuelve si hay algo mal. */
    function mostrar(clave) {
      const texto = clave ? (avisos[clave] ?? '') : '';
      if (error) {
        error.textContent = texto;
        error.hidden = texto === '';
      }
      if (texto) campo.setAttribute('aria-invalid', 'true');
      else campo.removeAttribute('aria-invalid');
      return texto !== '';
    }

    boton.hidden = false;
    nativo.hidden = false;

    campo.addEventListener('input', () => mostrar(revisar(campo.value, false)));
    campo.addEventListener('blur', () => mostrar(revisar(campo.value, true)));

    // «Ver» con algo mal no manda nada; con el campo vacío sí (muestra la lista de hoy).
    campo.form?.addEventListener('submit', (evento) => {
      const clave = campo.value.trim() === '' ? '' : revisar(campo.value, true);
      if (!clave) {
        mostrar('');
        return;
      }
      evento.preventDefault();
      mostrar(clave);
      campo.focus();
    });

    boton.addEventListener('click', () => {
      nativo.value = aIso(campo.value);
      try {
        nativo.showPicker();
      } catch {
        // Un navegador viejo no sabe abrirlo así: se prueba enfocando y tocando el campo.
        nativo.focus();
        nativo.click();
      }
    });

    // Elegir un día no manda nada: se toca «Ver» después. Y lo que estuviera mal ya no está.
    nativo.addEventListener('change', () => {
      if (!nativo.value) return;
      campo.value = nativo.value.replaceAll('-', '/');
      mostrar('');
    });
  }
})();
