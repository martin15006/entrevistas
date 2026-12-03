'use strict';

// Una contraseña temporal al azar y fácil de dictar: minúsculas y números, sin los que se confunden (0 y o, 1, l e i).
(function (raiz) {
  const LETRAS = 'abcdefghjkmnpqrstuvwxyz';
  const NUMEROS = '23456789';
  const SIMBOLOS = LETRAS + NUMEROS;
  const GRUPOS = 3;
  const POR_GRUPO = 4;
  const LARGO = GRUPOS * POR_GRUPO;
  // Los bytes desde el tope se descartan: así cada símbolo sale con la misma probabilidad.
  const TOPE = 256 - (256 % SIMBOLOS.length);

  function contrasenaAlAzar(llenar = (bytes) => raiz.crypto.getRandomValues(bytes)) {
    for (;;) {
      let texto = '';
      while (texto.length < LARGO) {
        for (const byte of llenar(new Uint8Array(LARGO * 2))) {
          if (byte < TOPE && texto.length < LARGO) texto += SIMBOLOS[byte % SIMBOLOS.length];
        }
      }
      // Con letras y números, por si Supabase llega a pedir los dos.
      if (/[a-z]/.test(texto) && /[0-9]/.test(texto)) {
        const grupos = [];
        for (let i = 0; i < LARGO; i += POR_GRUPO) grupos.push(texto.slice(i, i + POR_GRUPO));
        return grupos.join('-');
      }
    }
  }

  if (typeof module === 'object' && module.exports) module.exports = { contrasenaAlAzar, LETRAS, NUMEROS };
  else raiz.contrasenaAlAzar = contrasenaAlAzar;
})(globalThis);
