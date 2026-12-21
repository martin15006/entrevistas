# Entrevistas

Aplicación web para las entrevistas de accidentes de tránsito a partir del censo diario de camas de una clínica. Hecha con Node.js, Express, EJS y Supabase.

## Lo que necesitas

- Node.js 22 o más nuevo (trae `npm` incluido). Para ver cuál tienes: `node -v`.
- Un proyecto de Supabase (su URL y sus llaves).

## Instalar

Abre el Símbolo del sistema (cmd), entra a la carpeta del proyecto e instala:

```cmd
cd C:\ruta\a\entrevistas
npm install
```

`npm install` lee `package.json` y baja todas las librerías a la carpeta `node_modules`. Se hace una vez, y otra vez solo si cambian las librerías.

## El archivo `.env`

Copia `.env.example` como `.env` y llena los valores:

```cmd
copy .env.example .env
```

- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` y `SUPABASE_SECRET_KEY`: están en Supabase, en Project Settings → API Keys.
- `CLAVE_FIRMA`: al menos 32 caracteres al azar (el comando para generarla está en el ejemplo).
- `PROXIES`: cuántos proxies hay delante del servidor (el túnel o el host). 0 si se abre directo.
- `ENTORNO=desarrollo`: solo en la base de desarrollo. En el host se quita.

El `.env` nunca se sube al repositorio. Para revisar que quedó bien, sin mostrar las llaves: `npm run revisar-env`.

## La base de datos

En un proyecto de Supabase vacío: SQL Editor, pegar todo `database/global.sql` y correrlo una sola vez. Después, `npm run revisar-base`.

## El primer administrador

```cmd
npm run crear-admin
```

Las demás cuentas se crean desde la pantalla «Usuarios».

## Encender

```cmd
npm start
```

En el PC de trabajo, `npm run dev` se reinicia solo al guardar. Se abre en `http://localhost:3000`.

## Pruebas

```cmd
npm test
```
