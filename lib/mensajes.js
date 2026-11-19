'use strict';

// Textos que ve la persona. Los de cada historia van con el texto exacto del SRS.

const MENSAJES = {
  // Generales
  formularioVencido: 'El formulario venció. Recarga la página e inténtalo de nuevo.',
  noEncontrada: 'No encontramos esa página.',
  solicitudMala: 'No pudimos leer lo que enviaste. Recarga la página e inténtalo de nuevo.',
  inesperado: 'Algo salió mal. Inténtalo de nuevo en un momento.',

  // HU-01 · Iniciar y cerrar sesión
  credencialesIncorrectas: 'Correo o contraseña incorrectos.', // HU-01.3
  cuentaDesactivada: 'Tu cuenta está desactivada. Habla con el administrador.', // HU-01.4 y HU-02.6
  inactividad: 'Tu sesión se cerró por inactividad.', // HU-01.6
  demasiadosIntentos: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.', // CB-28 (enmienda 1)

  // HU-04 · Subir el censo (los de errores del archivo están en lib/censo.js)
  censoSinArchivo: 'Elige el archivo del censo.',
  censoFechaNoValida: 'Elige una fecha del censo que exista y que no sea posterior a hoy.',
  censoFechaFutura: (fecha) => `La fecha del censo (${fecha}) es posterior a hoy. Revisa que sea el archivo correcto.`,
  sinConexion: 'No se pudo conectar con el servidor. Revisa la conexión e inténtalo de nuevo.',

  // HU-05 · Ver los candidatos por servicio
  censoSinCandidatos: 'Este censo no tiene pacientes con día 0 o 1 para revisar.', // HU-05.4
  censoConPendientes: (fecha, cantidad) => (cantidad === 1 // HU-05.5
    ? `El censo del ${fecha} tiene 1 paciente sin revisar.`
    : `El censo del ${fecha} tiene ${cantidad} pacientes sin revisar.`),
  // Textos que el SRS no tenía (tanda 5, pendientes del OK de Martín: ver el pacto, Aclaraciones)
  sinCensos: 'Todavía no hay censos. Sube el primero desde «Censo».',
  censoNoExiste: (fecha) => `No hay censo del ${fecha}. Elige otro día o súbelo desde «Censo».`,
  todosRevisados: 'Ya se revisaron todos los pacientes de este censo.',
  decididoEnOtroCenso: (fecha) => `Se decidió en el censo del ${fecha}.`,
  pasoARevisados: 'pasó a «Ya revisados».', // va después del color y el nombre: "🟢 ANA PRUEBA pasó a…"

  // HU-07 · Recordar un rojo anterior (la fecha es la del censo donde se marcó: Martín, 2026-11-12)
  rojoAnterior: (fecha, nombre) => `El ${fecha} se marcó como NO entrevistar (por ${nombre || 'otra persona'}).`,

  // HU-06 · Decidir en verde o rojo
  yaRevisado: (nombre) => `${nombre || 'Otra persona'} ya revisó a este paciente.`, // HU-06.5
  entrevistaHecha: 'Este paciente ya tiene la entrevista hecha.', // HU-06.4

  // HU-08 · Ver las entrevistas por estado
  faltaCensoDeHoy: 'Todavía no se ha subido el censo de hoy.', // HU-08.4
  desdeEl: (fecha) => `Desde el ${fecha}`, // HU-08.2
  enCurso: (nombre) => `En curso · ${nombre || 'otra persona'}`, // HU-08.6
  // Textos que el SRS no tenía (tanda 8, OK de Martín 2026-11-13); los dos últimos, de la enmienda 5
  sinPendientes: 'No hay entrevistas pendientes.',
  sinEntrevistados: 'Todavía no hay entrevistas hechas este día.', // HU-08.3 (enmienda 5)
  sinSalieron: 'Ningún paciente salió este día.', // HU-08.3 (enmienda 5)
  censoDel: (fecha) => `Censo del ${fecha}`, // HU-08.3 (enmienda 5): cada fila dice su censo

  // HU-09 · Llenar la entrevista
  entrevistaGuardada: 'Entrevista guardada.', // HU-09.4
  faltaDato: 'Falta este dato.', // HU-09.5
  edadFuera: 'La edad debe estar entre 0 y 120.', // HU-09.6
  telefonoFuera: 'El teléfono debe tener entre 7 y 10 números.', // HU-09.6
  fechaAccidenteFutura: 'La fecha del accidente no puede ser posterior a hoy.', // HU-09.6
  placaFuera: 'La placa tiene hasta 7 letras o números.', // HU-09.6
  cambiosSinGuardar: 'Tienes cambios sin guardar. ¿Salir sin guardar?', // HU-09.8
  haciendoEntrevista: (nombre) => `${nombre || 'Otra persona'} está haciendo esta entrevista. ¿Abrirla igual?`, // HU-09.9
  noSeGuardo: 'No se pudo guardar. Revisa la conexión e inténtalo de nuevo.', // CB-01
  guardadaPorOtro: (nombre) => `${nombre || 'Otra persona'} guardó esta entrevista hace un momento. Recarga para ver sus datos.`, // CB-17
  entrevistaNoExiste: 'No encontramos esa entrevista.', // CB-20
  // Textos que el SRS no tenía (tanda 9, pendientes del OK de Martín: ver el pacto, Aclaraciones)
  noPendiente: 'Esta entrevista ya no está pendiente.',
  salioPorOtro: (nombre) => `${nombre || 'Otra persona'} marcó que este paciente salió. No se guardó: lo escrito sigue aquí.`,
  entrevistaBorrada: 'Esta entrevista ya no existe: alguien la marcó como «No entrevistar».',

  // HU-06.6 y 06.7 · El pedido de rojo (enmienda 6, SRS 1.6)
  pedirRojo: (nombre) => `${nombre || 'Otra persona'} está haciendo esta entrevista. ¿Pedirle que la pase a «No entrevistar»?`,
  pedirRojoSi: 'No entrevistar', // enmienda 8 (Martín, 2026-11-19): antes decía "Pedir el rojo"
  pedidoEsperando: (nombre, hora) => `Le avisamos a ${nombre || 'quien la está haciendo'}. Si no responde a las ${hora}, pasa a «No entrevistar».`,
  pedidoParaTi: (quien, paciente, hora) => `${quien || 'Otra persona'} quiere pasar a ${paciente} a «No entrevistar». Si no respondes a las ${hora}, pasa sola.`,
  pedidoConfirmar: 'Confirmar',
  pedidoCancelar: 'Cancelar, sigo entrevistando',
  pedidoCancelado: (nombre) => `${nombre || 'Quien la está haciendo'} canceló: sigue haciendo la entrevista.`,
  pasoANoEntrevistar: (paciente) => `${paciente} pasó a «No entrevistar».`,
  retirarPedido: 'Retirar pedido',
  // Textos que el SRS no tenía (tanda 10, pendientes del OK de Martín: ver el pacto, Aclaraciones)
  pedidoDeOtro: (nombre, hora) => `${nombre || 'Otra persona'} pidió pasarlo a «No entrevistar». Si no responden a las ${hora}, pasa solo.`,
  pedidoSinEfecto: 'El pedido no siguió: la entrevista cambió mientras esperabas.',

  // HU-10 · Salió y Deshacer (enmienda 6, SRS 1.6)
  salioPregunta: (nombre) => `¿Marcar que ${nombre} salió sin entrevista?`,
  salioSi: 'Sí, salió',
  pasoASalieron: (nombre) => `${nombre} pasó a «Salieron».`,
  deshacerPregunta: (nombre) => `¿Devolver a ${nombre} a «Pendientes»?`,
  deshacerSi: 'Sí, devolver',
  volvioAPendientes: (nombre) => `${nombre} volvió a «Pendientes».`,
  noSePuedeDeshacer: 'Ya no se puede deshacer.',
  cancelar: 'Cancelar',
  // Textos que el SRS no tenía (tanda 10, OK de Martín 2026-11-17)
  yaSalio: (nombre) => `${nombre || 'Otra persona'} ya marcó que este paciente salió.`,
  yaNoSalio: 'Esta entrevista ya no está en «Salieron».',
  // Textos de las decisiones de Martín del 2026-11-17 (PYA tanda 10): venían en la pregunta que respondió
  soloQuienLaHace: (nombre) => `${nombre || 'Otra persona'} está haciendo esta entrevista. Solo esa persona puede marcar «Salió».`,
  salioBloqueado: 'Salió hace más de 3 días: ya no se puede cambiar.',

  // HU-11 · Corregir una entrevista guardada (enmienda 9, SRS 1.9)
  corregirTitulo: 'Corregir entrevista',
  guardarCambios: 'Guardar cambios',
  cambiosGuardados: 'Cambios guardados.',
  noSePuedeCorregir: 'Ya no se puede corregir.',
  hechaPor: (nombre, cuando) => `Hecha por ${nombre || 'otra persona'} el ${cuando}`, // HU-11.2
  corregidaPor: (nombre, cuando) => `Corregida por ${nombre || 'otra persona'} el ${cuando}`, // HU-11.2

  // HU-14 · Ver una entrevista y copiar sus campos (SRS; el estado y la placa: aclaración 2026-11-19)
  copiar: 'Copiar',
  copiado: 'Copiado', // HU-14.2: durante 2 segundos
  mantenPresionado: 'Mantén presionado para copiar.', // CB-22
  estadoEntrevistado: 'Entrevistado',
  estadoSalio: 'Salió',
  estadoPendiente: 'Pendiente',
  loMarco: (nombre, cuando) => `Lo marcó ${nombre || 'otra persona'} el ${cuando}`,
  placaNoSabe: 'No sabe',

  // HU-13 · Buscar por cédula o nombre (SRS; el tope de 50: enmienda 10)
  campoBuscar: 'Cédula o nombre',
  botonBuscar: 'Buscar',
  escribeAlMenos3: 'Escribe al menos 3 letras o números.', // HU-13.4
  sinResultados: (texto) => `No hay entrevistas con «${texto}».`, // HU-13.3
  hayMas: 'Hay más de 50: escribe más letras o la cédula para afinar.', // enmienda 10
  // Para quien usa lector de pantalla, cuando cambian los resultados mientras escribe (no se ve).
  encontradas: (n) => (n === 1 ? '1 entrevista encontrada.' : `${n} entrevistas encontradas.`),

  // HU-02.11 · lo que no es para su rol
  sinPermiso: 'No tienes permiso para ver esta página.',

  // CB-02 · la sesión venció mientras se llenaba algo (las pantallas que guardan con fetch)
  sesionVencida: 'Tu sesión se cerró. Toca «Iniciar sesión» (se abre en otra pestaña), entra y vuelve a tocar Guardar: lo que escribiste sigue aquí.',
};

module.exports = { MENSAJES };
