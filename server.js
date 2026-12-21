'use strict';

const { leerConfiguracion } = require('./lib/configuracion');
const { crearApp } = require('./app');
const { precalentarLector } = require('./lib/censo');
const { crearClientes } = require('./lib/supabase');
const { crearBorradorDeLoViejo } = require('./lib/borrar-lo-viejo');

// El .env se carga aquí y no con --env-file: en "npm run dev", --env-file hace que Node vigile toda la carpeta del
// proyecto (node_modules incluido) y el servidor se reinicia solo. Las variables que ya existen no se pisan.
try {
  process.loadEnvFile();
} catch (error) {
  // Sin .env, por ejemplo si las variables las pone el servidor donde corre, se sigue con las del sistema.
  if (error?.code !== 'ENOENT') throw error;
}

let config;
try {
  config = leerConfiguracion();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const clientes = crearClientes(config.supabase, { produccion: config.produccion });
const app = crearApp(config, { clientes });

app.listen(config.puerto, config.host, () => {
  console.log(`Entrevistas en http://localhost:${config.puerto}`);
  precalentarLector();
  crearBorradorDeLoViejo({ clientes }).iniciar();
});
