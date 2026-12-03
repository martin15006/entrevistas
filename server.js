'use strict';

const { leerConfiguracion } = require('./lib/configuracion');
const { crearApp } = require('./app');
const { precalentarLector } = require('./lib/censo');

let config;
try {
  config = leerConfiguracion();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const app = crearApp(config);

app.listen(config.puerto, config.host, () => {
  console.log(`Entrevistas en http://localhost:${config.puerto}`);
  precalentarLector();
});
