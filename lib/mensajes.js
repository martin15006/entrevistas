'use strict';

const MENSAJES = {
  formularioVencido: 'El formulario venció. Recarga la página e inténtalo de nuevo.',
  noEncontrada: 'No encontramos esa página.',
  solicitudMala: 'No pudimos leer lo que enviaste. Recarga la página e inténtalo de nuevo.',
  inesperado: 'Algo salió mal. Inténtalo de nuevo en un momento.',

  credencialesIncorrectas: 'Correo o contraseña incorrectos.',
  cuentaDesactivada: 'Tu cuenta está desactivada. Habla con el administrador.',
  inactividad: 'Tu sesión se cerró por inactividad.',
  demasiadosIntentos: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.',

  censoSinArchivo: 'Elige el archivo del censo.',
  censoFechaNoValida: 'Elige una fecha del censo que exista y que no sea posterior a hoy.',
  censoFechaFutura: (fecha) => `La fecha del censo (${fecha}) es posterior a hoy. Revisa que sea el archivo correcto.`,
  sinConexion: 'No se pudo conectar con el servidor. Revisa la conexión e inténtalo de nuevo.',

  censoSinCandidatos: 'Este censo no tiene pacientes con día 0 o 1 para revisar.',
  censoConPendientes: (fecha, cantidad) => (cantidad === 1
    ? `El censo del ${fecha} tiene 1 paciente sin revisar.`
    : `El censo del ${fecha} tiene ${cantidad} pacientes sin revisar.`),
  sinCensos: 'Todavía no hay censos. Sube el primero desde «Censo».',
  censoNoExiste: (fecha) => `No hay censo del ${fecha}. Elige otro día o súbelo desde «Censo».`,
  todosRevisados: 'Ya se revisaron todos los pacientes de este censo.',
  decididoEnOtroCenso: (fecha) => `Se decidió en el censo del ${fecha}.`,
  // Va después del color y el nombre.
  pasoARevisados: 'pasó a «Ya revisados».',

  rojoAnterior: (fecha, nombre) => `El ${fecha} se marcó como NO entrevistar (por ${nombre || 'otra persona'}).`,

  yaRevisado: (nombre) => `${nombre || 'Otra persona'} ya revisó a este paciente.`,
  entrevistaHecha: 'Este paciente ya tiene la entrevista hecha.',

  faltaCensoDeHoy: 'Todavía no se ha subido el censo de hoy.',
  desdeEl: (fecha) => `Desde el ${fecha}`,
  enCurso: (nombre) => `En curso · ${nombre || 'otra persona'}`,
  sinPendientes: 'No hay entrevistas pendientes.',
  sinEntrevistados: 'Todavía no hay entrevistas hechas este día.',
  sinSalieron: 'Ningún paciente salió este día.',
  // El texto rojo que sale debajo del campo del día mientras lo escrito está mal. Lo muestra public/js/fecha-escrita.js.
  fechaAvisos: (ejemplo) => {
    const con = (texto) => (ejemplo ? `${texto}: ${ejemplo}.` : `${texto}.`);
    return {
      separador: con('La fecha debe tener «/» o «-» después del año y del mes'),
      soloNumeros: con('Escribe solo números y «/»'),
      anio: con('El año va primero y tiene 4 números'),
      mes: 'El mes va de 1 a 12.',
      dia: 'Ese día no existe en ese mes.',
      demasiadas: con('La fecha lleva solo dos «/»'),
      incompleta: con('Falta completar la fecha'),
    };
  },
  censoDel: (fecha) => `Censo del ${fecha}`,

  entrevistaGuardada: 'Entrevista guardada.',
  faltaDato: 'Falta este dato.',
  edadFuera: 'La edad debe estar entre 0 y 120.',
  telefonoFuera: 'El teléfono debe tener entre 7 y 10 números.',
  fechaAccidenteFutura: 'La fecha del accidente no puede ser posterior a hoy.',
  placaFuera: 'La placa tiene hasta 7 letras o números.',
  cambiosSinGuardar: 'Tienes cambios sin guardar. ¿Salir sin guardar?',
  haciendoEntrevista: (nombre) => `${nombre || 'Otra persona'} está haciendo esta entrevista. ¿Abrirla igual?`,
  noSeGuardo: 'No se pudo guardar. Revisa la conexión e inténtalo de nuevo.',
  guardadaPorOtro: (nombre) => `${nombre || 'Otra persona'} guardó esta entrevista hace un momento. Recarga para ver sus datos.`,
  entrevistaNoExiste: 'No encontramos esa entrevista.',
  muchasEntrevistas: 'Abriste muchas entrevistas muy rápido. Espera 5 minutos y vuelve a intentar.',
  noPendiente: 'Esta entrevista ya no está pendiente.',
  salioPorOtro: (nombre) => `${nombre || 'Otra persona'} marcó que este paciente salió. No se guardó: lo escrito sigue aquí.`,
  entrevistaBorrada: 'Esta entrevista ya no existe: alguien la marcó como «No entrevistar».',

  pedirRojo: (nombre) => `${nombre || 'Otra persona'} está haciendo esta entrevista. ¿Pedirle que la pase a «No entrevistar»?`,
  pedirRojoSi: 'No entrevistar',
  pedidoEsperando: (nombre, hora) => `Le avisamos a ${nombre || 'quien la está haciendo'}. Si no responde a las ${hora}, pasa a «No entrevistar».`,
  pedidoParaTi: (quien, paciente, hora) => `${quien || 'Otra persona'} quiere pasar a ${paciente} a «No entrevistar». Si no respondes a las ${hora}, pasa sola.`,
  pedidoConfirmar: 'Confirmar',
  pedidoCancelar: 'Cancelar, sigo entrevistando',
  pedidoCancelado: (nombre) => `${nombre || 'Quien la está haciendo'} canceló: sigue haciendo la entrevista.`,
  pasoANoEntrevistar: (paciente) => `${paciente} pasó a «No entrevistar».`,
  retirarPedido: 'Retirar pedido',
  pedidoDeOtro: (nombre, hora) => `${nombre || 'Otra persona'} pidió pasarlo a «No entrevistar». Si no responden a las ${hora}, pasa solo.`,
  pedidoSinEfecto: 'El pedido no siguió: la entrevista cambió mientras esperabas.',

  salioPregunta: (nombre) => `¿Marcar que ${nombre} salió sin entrevista?`,
  salioSi: 'Sí, salió',
  pasoASalieron: (nombre) => `${nombre} pasó a «Salieron».`,
  deshacerPregunta: (nombre) => `¿Devolver a ${nombre} a «Pendientes»?`,
  deshacerSi: 'Sí, devolver',
  volvioAPendientes: (nombre) => `${nombre} volvió a «Pendientes».`,
  noSePuedeDeshacer: 'Ya no se puede deshacer.',
  cancelar: 'Cancelar',
  yaSalio: (nombre) => `${nombre || 'Otra persona'} ya marcó que este paciente salió.`,
  yaNoSalio: 'Esta entrevista ya no está en «Salieron».',
  soloQuienLaHace: (nombre) => `${nombre || 'Otra persona'} está haciendo esta entrevista. Solo esa persona puede marcar «Salió».`,
  salioBloqueado: 'Salió hace más de 3 días: ya no se puede cambiar.',

  nuevaEntrevista: 'Nueva entrevista',
  confirmarNueva: 'Entrevista nueva: confirma que todos los datos están correctos.',
  confirmarGuardar: 'Guardar',
  confirmarRevisar: 'Revisar',
  sinCenso: 'Sin censo',
  pacienteConPendiente: 'Este paciente ya tiene una entrevista pendiente.',
  abrirPendiente: 'Abrir la entrevista pendiente',
  pacienteConEntrevistaDeHoy: 'Este paciente ya tiene una entrevista de hoy.',
  verLaEntrevista: 'Ver la entrevista',
  cedulaFuera: 'La cédula tiene hasta 20 letras o números.',
  cedulaEnUso: 'Esa cédula ya tiene otra entrevista ese día.',

  corregirTitulo: 'Corregir entrevista',
  guardarCambios: 'Guardar cambios',
  cambiosGuardados: 'Cambios guardados.',
  noSePuedeCorregir: 'Ya no se puede corregir.',
  hechaPor: (nombre, cuando) => `Hecha por ${nombre || 'otra persona'} el ${cuando}`,
  corregidaPor: (nombre, cuando) => `Corregida por ${nombre || 'otra persona'} el ${cuando}`,

  copiar: 'Copiar',
  copiado: 'Copiado',
  mantenPresionado: 'Mantén presionado para copiar.',
  estadoEntrevistado: 'Entrevistado',
  estadoSalio: 'Salió',
  estadoPendiente: 'Pendiente',
  loMarco: (nombre, cuando) => `Lo marcó ${nombre || 'otra persona'} el ${cuando}`,
  placaNoSabe: 'No sabe',

  campoBuscar: 'Cédula o nombre',
  botonBuscar: 'Buscar',
  escribeAlMenos3: 'Escribe al menos 3 letras o números.',
  sinResultados: (texto) => `No hay entrevistas con «${texto}».`,
  hayMas: 'Hay más de 50: escribe más letras o la cédula para afinar.',
  // Solo para el lector de pantalla (no se ve).
  encontradas: (n) => (n === 1 ? '1 entrevista encontrada.' : `${n} entrevistas encontradas.`),

  sinPermiso: 'No tienes permiso para ver esta página.',

  sesionVencida: 'Tu sesión se cerró. Toca «Iniciar sesión» (se abre en otra pestaña), entra y vuelve a tocar Guardar: lo que escribiste sigue aquí.',

  nombreFalta: 'Escribe el nombre.',
  nombreLargo: 'El nombre puede tener hasta 120 caracteres.',
  correoNoValido: 'Escribe un correo válido.',
  contrasenaCorta: 'La contraseña debe tener al menos 8 caracteres.',
  contrasenaLarga: 'La contraseña puede tener hasta 72 caracteres.',
  correoRepetido: 'Ya existe una cuenta con ese correo.',
  cuentaCreada: 'Cuenta creada.',
  cuentaDesactivadaAviso: 'Cuenta desactivada.',
  cuentaReactivada: 'Cuenta reactivada.',
  cuentaBorrada: 'Cuenta borrada.',
  contrasenaRestablecida: (nombre) => `Contraseña cambiada. Dásela a ${nombre} en persona.`,
  preguntaDesactivar: (nombre) => `¿Desactivar la cuenta de ${nombre}? No podrá entrar hasta que la reactives.`,
  preguntaBorrar: (nombre) => `¿Borrar la cuenta de ${nombre}? Esto no se puede deshacer.`,
  cuentaConActividad: 'Esta cuenta ya tiene revisiones o entrevistas: desactívala en vez de borrarla.',
  ultimoAdmin: 'Debe quedar al menos un administrador activo.',
  propiaCuenta: 'No puedes desactivar ni borrar tu propia cuenta.',
  pedirContrasena: 'Escribe tu contraseña para confirmar',
  confirmar: 'Confirmar',
  contrasenaIncorrecta: 'Tu contraseña no es correcta. No se hizo ningún cambio.',
  intentosAlConfirmar: 'Demasiados intentos. Vuelve a iniciar sesión.',

  contrasenaCambiada: 'Contraseña cambiada.',
  contrasenaActualIncorrecta: 'La contraseña actual no es correcta.',
  contrasenasNoCoinciden: 'Las contraseñas nuevas no coinciden.',
  contrasenaIgual: 'La contraseña nueva debe ser distinta de la actual.',
  contrasenaTemporal: 'Tu contraseña es temporal. Cámbiala para seguir.',

  sinPermisoCuenta: 'No tienes permiso para cambiar esta cuenta.',

  registroVacio: 'No hay movimientos este día.',
  registroVacioMes: 'No hay movimientos este mes.',
  descargarViendo: (titulo) => `Lo que estoy viendo (${titulo})`,
  descargarMes: 'Último mes (30 días hasta hoy)',
  descargarAnio: 'Último año (365 días)',
};

module.exports = { MENSAJES };
