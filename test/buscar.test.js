'use strict';

// HU-13 · Buscar (lib/buscar.js): lo que escribe la persona, preparado como se guarda, y lo que se
// muestra de cada resultado. Sin base ni servidor. Todos los pacientes son inventados (CL-01).

const test = require('node:test');
const assert = require('node:assert/strict');
const { leerBusqueda, armarResultados, MINIMO, MAXIMO_LARGO } = require('../lib/buscar');
const { normalizar } = require('../lib/reglas');

test('HU-13.1 · lo escrito se prepara como se guarda: el nombre sin tildes, ñ ni mayúsculas, la cédula sin puntos ni espacios', () => {
  assert.deepEqual(leerBusqueda('  Peña   ÁLVAREZ '), {
    texto: 'Peña ÁLVAREZ', corto: false, buscable: true, nombre: 'pena alvarez', cedula: 'PEÑAÁLVAREZ',
  });
  // El nombre, exactamente como nombre_busqueda (el mismo normalizar que al subir el censo).
  assert.equal(leerBusqueda('MUÑOZ Ñúñez').nombre, normalizar('MUÑOZ Ñúñez'));
  assert.equal(leerBusqueda('1.023 456').cedula, '1023456', 'enmienda 10: sin puntos ni espacios');
  assert.equal(leerBusqueda('99,001 23').cedula, '9900123', 'ni comas (como limpiarCedula)');
  assert.equal(leerBusqueda('ab12c').cedula, 'AB12C', 'un pasaporte, en mayúsculas como se guarda');
});

test('HU-13.4 · menos de 3 es "corto" (N-1 = 2 sí, N = 3 no); vacío no es corto; hasta 100 caracteres', () => {
  assert.equal(MINIMO, 3);
  assert.deepEqual([leerBusqueda('ab').corto, leerBusqueda('ab').buscable], [true, false]);
  assert.deepEqual([leerBusqueda('abc').corto, leerBusqueda('abc').buscable], [false, true]);
  assert.deepEqual([leerBusqueda(' a  b ').corto, leerBusqueda(' a  b ').texto], [false, 'a b'], '"a b" son 3');
  assert.deepEqual([leerBusqueda('ñá').corto, leerBusqueda('ñá').buscable], [true, false], 'se cuentan letras, no bytes');
  for (const vacio of ['', '    ', undefined, null, 42, ['abc'], { texto: 'abc' }]) {
    assert.deepEqual(leerBusqueda(vacio), { texto: '', corto: false, buscable: false, nombre: '', cedula: '' }, String(vacio));
  }
  assert.equal(MAXIMO_LARGO, 100);
  assert.equal([...leerBusqueda('ñ'.repeat(150)).texto].length, 100, 'se recorta a 100 letras');
  // Tres tildes sueltas: 3 caracteres, pero sin nada que buscar después de quitar las tildes.
  const tildes = String.fromCharCode(0x301).repeat(3);
  assert.deepEqual([leerBusqueda(tildes).corto, leerBusqueda(tildes).buscable], [false, false]);
});

test('HU-13.1 · PYA tanda 13 · sin invisibles, nulos ni medio emoji; y nada pasa de 100 después de normalizar', () => {
  // Una cédula pegada desde WhatsApp trae marcas de dirección invisibles (U+202A … U+202C).
  const pegada = `${String.fromCharCode(0x202a)}99.123 456${String.fromCharCode(0x202c)}`;
  assert.deepEqual(leerBusqueda(pegada), { texto: '99.123 456', corto: false, buscable: true, nombre: '99.123 456', cedula: '99123456' });
  assert.equal(leerBusqueda(`abc${String.fromCharCode(0)}d${String.fromCharCode(0x200b)}`).texto, 'abcd', 'ni el nulo ni el espacio de ancho cero');
  assert.equal(leerBusqueda(`ab${String.fromCharCode(0xd800)}c`).texto, `ab${String.fromCharCode(0xfffd)}c`, 'medio emoji: el carácter de reemplazo');
  // "ß" se vuelve "SS" en mayúsculas: 100 "ß" darían 200 en la cédula, y la base no acepta más de 100.
  const eszett = leerBusqueda(String.fromCharCode(0xdf).repeat(150));
  assert.deepEqual([[...eszett.texto].length, [...eszett.nombre].length, [...eszett.cedula].length], [100, 100, 100]);
  // Una sílaba coreana se parte en 2 letras al quitar tildes (NFD): 100 darían 200 en el nombre.
  const silabas = leerBusqueda(String.fromCharCode(0xac00).repeat(100));
  assert.deepEqual([[...silabas.texto].length, [...silabas.nombre].length], [100, 100]);
});

test('HU-13.1 · PYA tanda 13 · con 3 escritos, la cédula se busca aunque sin puntos ni espacios queden menos ("9.9" → "99")', () => {
  assert.deepEqual([leerBusqueda('9.9').cedula, leerBusqueda('9.9').buscable], ['99', true]);
  assert.deepEqual([leerBusqueda('9..').cedula, leerBusqueda('9..').buscable], ['9', true]);
});

test('CB-15 · "%", "_" y las comillas quedan tal cual (la base los busca como texto)', () => {
  const b = leerBusqueda(`50%_x "o'neil"`);
  assert.equal(b.texto, `50%_x "o'neil"`);
  assert.equal(b.nombre, `50%_x "o'neil"`);
  assert.equal(b.buscable, true);
});

const fila = (extra = {}) => ({
  id: 1001, estado: 'entrevistado', nombre: 'PEÑA ÁLVAREZ PRUEBA', cedula: '990000001', piso: 'UCI', cama: 'Cama 3',
  censo_fecha: '2026-11-11', ...extra,
});

test('HU-13.2 · cada resultado: "NOMBRE · cédula", "Estado · Servicio · Cama · Censo del DD/MM/AAAA" y "Ver" con el sobre', () => {
  const v = armarResultados({ filas: [fila(), fila({ id: 1002, estado: 'pendiente', cama: '', censo_fecha: '2026-11-10' }),
    fila({ id: 1003, estado: 'salio', piso: null })], hay_mas: false }, leerBusqueda('peña'), { sobre: 'SOBRE_de-prueba' });
  assert.deepEqual(v.resultados, [
    { id: 1001, titulo: 'PEÑA ÁLVAREZ PRUEBA · 990000001', linea: 'Entrevistado · UCI · Cama 3 · Censo del 11/11/2026', ver: '/entrevistas/1001/ver?desde=buscar&b=SOBRE_de-prueba' },
    { id: 1002, titulo: 'PEÑA ÁLVAREZ PRUEBA · 990000001', linea: 'Pendiente · UCI · Censo del 10/11/2026', ver: '/entrevistas/1002/ver?desde=buscar&b=SOBRE_de-prueba' },
    { id: 1003, titulo: 'PEÑA ÁLVAREZ PRUEBA · 990000001', linea: 'Salió · Cama 3 · Censo del 11/11/2026', ver: '/entrevistas/1003/ver?desde=buscar&b=SOBRE_de-prueba' },
  ], 'en el orden en que vienen de la base (del censo más reciente al más antiguo)');
  assert.deepEqual([v.texto, v.mensaje, v.hayMas, v.anuncio], ['peña', null, null, '3 entrevistas encontradas.']);
  assert.equal(armarResultados({ filas: [fila()], hay_mas: false }, leerBusqueda('peña')).anuncio, '1 entrevista encontrada.');
  assert.equal(armarResultados({ filas: [fila()] }, leerBusqueda('peña')).resultados[0].ver, '/entrevistas/1001/ver?desde=buscar', 'sin sobre');
});

test('HU-13.3 · sin coincidencias: "No hay entrevistas con «[texto]»." con lo escrito tal cual', () => {
  const v = armarResultados({ filas: [], hay_mas: false }, leerBusqueda(' <b>zz%_ '));
  assert.deepEqual([v.mensaje, v.anuncio, v.resultados], ['No hay entrevistas con «<b>zz%_».', 'No hay entrevistas con «<b>zz%_».', []]);
  // Lo que no se pudo preguntar a la base (solo tildes sueltas) tampoco tiene resultados.
  assert.equal(armarResultados(null, leerBusqueda(String.fromCharCode(0x301).repeat(3))).resultados.length, 0);
});

test('HU-13.4 · con menos de 3: "Escribe al menos 3 letras o números." y nada más; vacío: nada', () => {
  assert.deepEqual(armarResultados(null, leerBusqueda('ab')), {
    texto: 'ab', mensaje: 'Escribe al menos 3 letras o números.', hayMas: null, anuncio: 'Escribe al menos 3 letras o números.', resultados: [],
  });
  assert.deepEqual(armarResultados(null, leerBusqueda('')), { texto: '', mensaje: null, hayMas: null, anuncio: '', resultados: [] });
});

test('Enmienda 10 · si la base dice que hay más de 50: "Hay más de 50: escribe más letras o la cédula para afinar."', () => {
  const filas = Array.from({ length: 50 }, (_, i) => fila({ id: 2000 + i }));
  const mas = armarResultados({ filas, hay_mas: true }, leerBusqueda('prueba'));
  assert.deepEqual([mas.resultados.length, mas.hayMas, mas.anuncio], [50, 'Hay más de 50: escribe más letras o la cédula para afinar.', '50 entrevistas encontradas.']);
  assert.equal(armarResultados({ filas, hay_mas: false }, leerBusqueda('prueba')).hayMas, null, 'exactamente 50: sin aviso');
});
