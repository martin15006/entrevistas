'use strict';

// global.sql es la base completa en un solo archivo: debe dejarla igual que aplicar los numerados en orden.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { estadoDeLaBase } = require('./ayudantes/sql');

const CARPETA = path.join(__dirname, '..', 'database');
const leer = (nombre) => fs.readFileSync(path.join(CARPETA, nombre), 'utf8');
const numerados = () => fs.readdirSync(CARPETA).filter((nombre) => /^\d{2}-[\w-]+\.sql$/.test(nombre)).sort();

test('CL-11 · los archivos numerados van en orden, sin números repetidos ni saltos', () => {
  const archivos = numerados();
  assert.ok(archivos.length >= 2);
  archivos.forEach((nombre, indice) => {
    assert.equal(Number(nombre.slice(0, 2)), indice + 1, `${nombre} debería ser el número ${indice + 1}`);
  });
  const otros = fs.readdirSync(CARPETA).filter((n) => n.endsWith('.sql') && n !== 'global.sql' && !archivos.includes(n));
  assert.deepEqual(otros, []);
});

test('CL-11 · global.sql deja la base igual que aplicar los archivos numerados en orden', () => {
  const porPasos = estadoDeLaBase(numerados().map(leer));
  const global = estadoDeLaBase([leer('global.sql')]);

  assert.deepEqual(Object.keys(global.tablas).sort(), Object.keys(porPasos.tablas).sort(), 'las mismas tablas');
  for (const tabla of Object.keys(porPasos.tablas)) {
    assert.deepEqual(global.tablas[tabla], porPasos.tablas[tabla], `las mismas columnas y reglas en ${tabla}`);
  }
  assert.deepEqual(global.rls, porPasos.rls, 'RLS en las mismas tablas');
  assert.deepEqual(global.indices, porPasos.indices, 'los mismos índices');
  assert.deepEqual(global.politicas, porPasos.politicas, 'las mismas políticas, con el mismo texto');
  assert.deepEqual(global.funciones, porPasos.funciones, 'las mismas funciones, en su ÚLTIMA versión');
  assert.deepEqual(global.guardias, porPasos.guardias, 'los mismos guardias (triggers)');
  assert.deepEqual(global.permisos, porPasos.permisos, 'los mismos permisos (grant / revoke)');
});

test('base · la prueba de CL-11 de verdad nota una diferencia', () => {
  const base = leer('global.sql');
  const sinUnaPolitica = base.replace(/create policy "se borra solo una entrevista no hecha"[\s\S]*?;/, '');
  // es_cuenta_activa sin la revisión de la sesión (como estaba en 01). Se reemplaza con una
  // función porque, en un texto de reemplazo, "$$" significa un solo "$".
  const conFuncionVieja = base.replace(/\n  and exists \(\n    select 1 from auth\.sessions[\s\S]*?\n  \)/, () => '');
  assert.notDeepEqual(estadoDeLaBase([sinUnaPolitica]).politicas, estadoDeLaBase([base]).politicas);
  assert.notDeepEqual(estadoDeLaBase([conFuncionVieja]).funciones, estadoDeLaBase([base]).funciones);
  assert.throws(() => estadoDeLaBase(['create view public.algo as select 1;']), /no sabe leer/);
});

test('base · el ayudante entiende "alter column … drop not null"', () => {
  const tabla = 'create table public.t (a bigint not null references public.u (id), b text);';
  assert.equal(estadoDeLaBase([tabla, 'alter table public.t alter column a drop not null;']).tablas.t.columnas.a, 'a bigint references public.u (id)');
  assert.throws(() => estadoDeLaBase([tabla, 'alter table public.t alter column b drop not null;']), /no encuentra "not null"/);
});

test('base · el ayudante entiende "drop constraint": de una regla con nombre y de la regla de una columna', () => {
  const tabla = 'create table public.t (a text not null check (a in (\'x\', \'y\')), b int, constraint t_b check (b > 0));';
  const sinLaDeA = estadoDeLaBase([tabla, 'alter table public.t drop constraint t_a_check;']).tablas.t;
  assert.equal(sinLaDeA.columnas.a, 'a text not null', 'a la columna se le quita su check, con sus paréntesis');
  const sinLaDeB = estadoDeLaBase([tabla, 'alter table public.t drop constraint t_b;']).tablas.t;
  assert.deepEqual(sinLaDeB.reglas, []);
  assert.throws(() => estadoDeLaBase([tabla, 'alter table public.t drop constraint t_c_check;']), /no encuentra la regla/);
  assert.throws(() => estadoDeLaBase([tabla, 'alter table public.t drop constraint t_b_check;']), /no encuentra la regla/, 'b no tiene check propio');
});
