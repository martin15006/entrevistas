'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  revisarCuentaNueva, revisarCambio, revisarContrasenaNueva, revisarMiContrasena, contrasenaParaConfirmar,
  contrasenaCorrecta, crearContadorDeFallos, idDeSesion, VENTANA_MS,
} = require('../lib/cuentas');
const { crearDatosDeCuentas } = require('../lib/datos');

const bien = { nombre: '  Ana   María  ', correo: ' Ana@Prueba.TEST ', rol: 'usuario', contrasena: 'temporal1' };

test('HU-02.3 · la cuenta nueva se limpia: nombre sin espacios de más y correo en minúsculas', () => {
  assert.deepEqual(revisarCuentaNueva(bien), {
    datos: { nombre: 'Ana María', correo: 'ana@prueba.test', rol: 'usuario', contrasena: 'temporal1' },
  });
});

test('HU-02.3 · textos de los errores, con sus límites (120 y 121, 8 y 7, 72 y 73)', () => {
  const error = (cambio) => revisarCuentaNueva({ ...bien, ...cambio }).error ?? null;
  assert.equal(error({ nombre: '   ' }), 'Escribe el nombre.');
  assert.equal(error({ nombre: 'a'.repeat(120) }), null);
  assert.equal(error({ nombre: 'a'.repeat(121) }), 'El nombre puede tener hasta 120 caracteres.');
  assert.equal(error({ correo: 'ana@prueba' }), 'Escribe un correo válido.');
  assert.equal(error({ correo: 'ana prueba@prueba.test' }), 'Escribe un correo válido.');
  assert.equal(error({ correo: `${'a'.repeat(243)}@prueba.test` }), 'Escribe un correo válido.', '255 caracteres');
  assert.equal(error({ contrasena: '1234567' }), 'La contraseña debe tener al menos 8 caracteres.');
  assert.equal(error({ contrasena: '12345678' }), null);
  assert.equal(error({ contrasena: 'a'.repeat(72) }), null);
  assert.equal(error({ contrasena: 'a'.repeat(73) }), 'La contraseña puede tener hasta 72 caracteres.');
  assert.equal(error({ contrasena: 'ñ'.repeat(37) }), 'La contraseña puede tener hasta 72 caracteres.', '74 bytes: Supabase no la aceptaría');
  assert.equal(error({ rol: 'jefe' }), 'No pudimos leer lo que enviaste. Recarga la página e inténtalo de nuevo.');
});

test('HU-02.3 · con un error, lo que se vuelve a mostrar nunca trae la contraseña', () => {
  const { datos } = revisarCuentaNueva({ ...bien, nombre: '' });
  assert.equal(Object.hasOwn(datos, 'contrasena'), false);
  assert.equal(datos.correo, 'ana@prueba.test');
});

test('HU-02.5 · editar revisa el nombre y el rol; HU-02.9 · la contraseña temporal nueva, sus límites', () => {
  assert.deepEqual(revisarCambio({ nombre: ' Luis ', rol: 'administrador' }), { datos: { nombre: 'Luis', rol: 'administrador' } });
  assert.equal(revisarCambio({ nombre: '', rol: 'usuario' }).error, 'Escribe el nombre.');
  assert.ok(revisarCambio({ nombre: 'Luis', rol: ['usuario'] }).error);
  assert.deepEqual(revisarContrasenaNueva({ contrasena: '12345678' }), { contrasena: '12345678' });
  assert.equal(revisarContrasenaNueva({ contrasena: '1234567' }).error, 'La contraseña debe tener al menos 8 caracteres.');
  assert.equal(revisarContrasenaNueva({}).error, 'La contraseña debe tener al menos 8 caracteres.');
});

test('HU-02.2 · la contraseña para confirmar: vacía, rara o de más de 200 no se le pregunta a nadie', () => {
  assert.equal(contrasenaParaConfirmar({ confirmar: 'clave-luis-123' }), 'clave-luis-123');
  assert.equal(contrasenaParaConfirmar({ confirmar: '' }), '');
  assert.equal(contrasenaParaConfirmar({ confirmar: ['a'] }), '');
  assert.equal(contrasenaParaConfirmar({ confirmar: 'a'.repeat(200) }), 'a'.repeat(200));
  assert.equal(contrasenaParaConfirmar({ confirmar: 'a'.repeat(201) }), '');
});

test('HU-02.10 · comprobar la contraseña: bien cierra la sesión de un solo uso; mal da false; una falla se lanza', async () => {
  const cierres = [];
  const desechable = (respuesta) => ({
    auth: {
      signInWithPassword: async () => respuesta,
      signOut: async (opciones) => { cierres.push(opciones); return { error: null }; },
    },
  });
  assert.equal(await contrasenaCorrecta(desechable({ data: { session: {} }, error: null }), 'a@b.co', 'x'), true);
  assert.deepEqual(cierres, [{ scope: 'local' }], 'solo esa sesión, no las de la persona');
  assert.equal(await contrasenaCorrecta(desechable({ data: {}, error: { code: 'invalid_credentials' } }), 'a@b.co', 'x'), false);
  await assert.rejects(contrasenaCorrecta(desechable({ data: {}, error: { code: 'over_request_rate_limit' } }), 'a@b.co', 'x'));
});

test('CB-25 · RN-11 · 5 equivocadas seguidas en 15 minutos llegan al límite; un acierto o la ventana las borran', () => {
  const reloj = { ahora: 0 };
  const contador = crearContadorDeFallos({ reloj: () => reloj.ahora });
  for (let i = 1; i <= 4; i += 1) assert.equal(contador.fallo('luis'), false, `fallo ${i}`);
  assert.equal(contador.fallo('luis'), true, 'el quinto');
  assert.equal(contador.fallo('luis'), false, 'vuelve a cero después del límite');

  const otro = crearContadorDeFallos({ reloj: () => reloj.ahora });
  for (let i = 0; i < 4; i += 1) otro.fallo('ana');
  otro.acierto('ana');
  assert.equal(otro.fallo('ana'), false, 'seguidas: el acierto las borra');

  const tiempo = crearContadorDeFallos({ reloj: () => reloj.ahora });
  reloj.ahora = 0;
  for (let i = 0; i < 4; i += 1) tiempo.fallo('eva');
  reloj.ahora = VENTANA_MS;
  assert.equal(tiempo.fallo('eva'), false, 'las de hace 15 minutos ya no cuentan');
  reloj.ahora = VENTANA_MS - 1;
  const justo = crearContadorDeFallos({ reloj: () => reloj.ahora });
  reloj.ahora = 0;
  for (let i = 0; i < 4; i += 1) justo.fallo('eva');
  reloj.ahora = VENTANA_MS - 1;
  assert.equal(justo.fallo('eva'), true, 'un milisegundo antes de los 15 minutos todavía cuentan');
});

test('HU-02.9 · el id de la sesión sale del token; uno raro da null', () => {
  const token = (carga) => `x.${Buffer.from(JSON.stringify(carga)).toString('base64url')}.y`;
  assert.equal(idDeSesion(token({ session_id: '5e5e5e5e-0000-4000-8000-000000000001' })), '5e5e5e5e-0000-4000-8000-000000000001');
  assert.equal(idDeSesion(token({ session_id: 'no es uuid' })), null);
  assert.equal(idDeSesion(token({})), null);
  assert.equal(idDeSesion('x.no-es-json.y'), null);
  assert.equal(idDeSesion(undefined), null);
});

function adminFalso({ crear = { data: { user: { id: 'nuevo' } }, error: null }, perfil = 'ok' } = {}) {
  const llamadas = [];
  return {
    llamadas,
    rpc: async (nombre, argumentos) => {
      llamadas.push(['rpc', nombre, argumentos]);
      return { data: nombre === 'crear_perfil' ? perfil : null, error: null };
    },
    auth: {
      admin: {
        createUser: async (datos) => { llamadas.push(['createUser', datos.email]); return crear; },
        deleteUser: async (id) => { llamadas.push(['deleteUser', id]); return { error: null }; },
        updateUserById: async (id, datos) => { llamadas.push(['updateUserById', id, Object.keys(datos)]); return { error: null }; },
      },
    },
  };
}

test('HU-02.3,4 · crear: correo repetido no deja nada; si el perfil no se guarda, se borra la cuenta de Supabase', async () => {
  const datos = { nombre: 'Ana', correo: 'ana@prueba.test', rol: 'usuario', contrasena: 'temporal1' };
  const bienCreada = adminFalso();
  assert.equal(await crearDatosDeCuentas(bienCreada).crearCuenta('luis', datos), 'ok');
  assert.deepEqual(bienCreada.llamadas.map((l) => l[1]), ['ana@prueba.test', 'crear_perfil']);

  const repetida = adminFalso({ crear: { data: null, error: { code: 'email_exists' } } });
  assert.equal(await crearDatosDeCuentas(repetida).crearCuenta('luis', datos), 'correo_repetido');
  assert.equal(repetida.llamadas.length, 1);

  const sinPermiso = adminFalso({ perfil: 'sin_permiso' });
  assert.equal(await crearDatosDeCuentas(sinPermiso).crearCuenta('luis', datos), 'sin_permiso');
  assert.deepEqual(sinPermiso.llamadas.at(-1), ['deleteUser', 'nuevo']);
});

test('HU-02.9 · RN-15 · la de otra persona: se marca temporal antes, se cambia con la llave del servidor y se le cierran todas las sesiones', async () => {
  const admin = adminFalso();
  await crearDatosDeCuentas(admin).restablecerContrasena('ana', 'temporal2');
  assert.deepEqual(admin.llamadas, [
    ['rpc', 'marcar_contrasena_temporal', { p_cuenta: 'ana', p_temporal: true }],
    ['updateUserById', 'ana', ['password']],
    ['rpc', 'cerrar_otras_sesiones', { p_cuenta: 'ana', p_conservar: null }],
  ]);
});

test('HU-03.1 · HU-02.9 · la propia se cambia con la sesión de quien la cambia (nunca con la llave del servidor) y deja de ser temporal', async () => {
  const admin = adminFalso();
  const sesion = { auth: { updateUser: async (datos) => { admin.llamadas.push(['updateUser', Object.keys(datos)]); return { error: null }; } } };
  assert.equal(await crearDatosDeCuentas(admin).cambiarMiContrasena(sesion, 'luis', 'nueva-luis-1', 'sesion-de-luis'), 'ok');
  assert.deepEqual(admin.llamadas, [
    ['updateUser', ['password']],
    ['rpc', 'cerrar_otras_sesiones', { p_cuenta: 'luis', p_conservar: 'sesion-de-luis' }],
    ['rpc', 'marcar_contrasena_temporal', { p_cuenta: 'luis', p_temporal: false }],
  ]);

  // Sin el id de esta sesión no se cierra nada a mano: si no, también caería la de este equipo.
  const sinId = adminFalso();
  const otra = { auth: { updateUser: async () => ({ error: null }) } };
  await crearDatosDeCuentas(sinId).cambiarMiContrasena(otra, 'luis', 'nueva-luis-1', null);
  assert.deepEqual(sinId.llamadas, [['rpc', 'marcar_contrasena_temporal', { p_cuenta: 'luis', p_temporal: false }]]);

  const repetida = adminFalso();
  const misma = { auth: { updateUser: async () => ({ error: { code: 'same_password' } }) } };
  assert.equal(await crearDatosDeCuentas(repetida).cambiarMiContrasena(misma, 'luis', 'la-de-siempre', 'sesion-de-luis'), 'igual');
  assert.deepEqual(repetida.llamadas, [], 'si no cambió, no toca nada más');

  const caida = { auth: { updateUser: async () => ({ error: { code: 'reauthentication_needed' } }) } };
  await assert.rejects(() => crearDatosDeCuentas(adminFalso()).cambiarMiContrasena(caida, 'luis', 'nueva-luis-1', null));
});

test('HU-03.1,3 · Mi cuenta: textos de los errores, en orden, con sus límites (7 y 8, 72 y 73)', () => {
  const bienMia = { actual: 'clave-vieja-1', nueva: 'clave-nueva-1', repetida: 'clave-nueva-1' };
  const revisar = (cambio) => revisarMiContrasena({ ...bienMia, ...cambio });
  assert.deepEqual(revisar({}), { actual: 'clave-vieja-1', nueva: 'clave-nueva-1' });
  assert.equal(revisar({ nueva: '1234567', repetida: '1234567' }).error, 'La contraseña debe tener al menos 8 caracteres.');
  assert.deepEqual(revisar({ nueva: '12345678', repetida: '12345678' }), { actual: 'clave-vieja-1', nueva: '12345678' });
  assert.equal(revisar({ nueva: 'a'.repeat(73), repetida: 'a'.repeat(73) }).error, 'La contraseña puede tener hasta 72 caracteres.');
  assert.equal(revisar({ nueva: 'a'.repeat(72), repetida: 'a'.repeat(72) }).nueva, 'a'.repeat(72));
  assert.equal(revisar({ repetida: 'clave-nueva-2' }).error, 'Las contraseñas nuevas no coinciden.');
  assert.equal(revisar({ nueva: 'clave-vieja-1', repetida: 'clave-vieja-1' }).error, 'La contraseña nueva debe ser distinta de la actual.');
  assert.equal(revisar({ actual: '' }).actual, '', 'vacía: no se le pregunta a Supabase');
  assert.equal(revisar({ actual: 'a'.repeat(201) }).actual, '', 'demasiado larga: tampoco');
});
