'use strict';

// Enmienda 30 (RNF-17): qué campos de una página llevan «*». El «*» rojo lo dibuja la clase campo--obligatorio (en
// public/css/componentes.css); esta lectura mira el HTML: qué campos la llevan, cómo se llaman y si el campo dice `required`.

/**
 * Los campos marcados como obligatorios, en el orden de la página: { nombre, requerido }.
 * La clase va en el contenedor del campo (label, div o fieldset); el nombre es el primer campo__nombre que trae adentro,
 * y "requerido" mira que el primer input, select o textarea de ese campo lleve `required`.
 */
function camposObligatorios(html) {
  const campos = [];
  const abre = /<(?:label|div|fieldset)\b[^>]*class="[^"]*\bcampo--obligatorio\b[^"]*"[^>]*>/g;
  for (const apertura of html.matchAll(abre)) {
    const resto = html.slice(apertura.index + apertura[0].length);
    const nombre = /<(?:span|label|legend)\b[^>]*class="[^"]*\bcampo__nombre\b[^"]*"[^>]*>([^<]*)</.exec(resto);
    const control = /<(?:input|select|textarea)\b[^>]*>/.exec(resto);
    campos.push({ nombre: nombre ? nombre[1].trim() : '', requerido: Boolean(control && /\brequired\b/.test(control[0])) });
  }
  return campos;
}

/** Los nombres de los campos marcados (sin repetir lo que no importa). */
const nombresObligatorios = (html) => camposObligatorios(html).map((c) => c.nombre);

/** Los nombres de TODOS los campos que se llenan (para comprobar que los opcionales no llevan «*»). */
function nombresDeCampos(html) {
  const nombres = [];
  for (const m of html.matchAll(/<(?:span|label|legend)\b[^>]*class="[^"]*\bcampo__nombre\b[^"]*"[^>]*>([^<]*)</g)) nombres.push(m[1].trim());
  return nombres;
}

module.exports = { camposObligatorios, nombresObligatorios, nombresDeCampos };
