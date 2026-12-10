# Base de datos de Entrevistas

Regla del proyecto: **CL-11** (`docs/clausulas.md`).

| Archivo | Para qué sirve | Cuándo se pega en el SQL Editor de Supabase |
|---|---|---|
| `global.sql` | **La base completa** en un solo archivo. | En una base **nueva o vacía** (si se borró, o al pasar al Supabase de la clínica). Se pega entero y se corre una vez. |
| `01-esquema.sql` | Historial: las tablas, el RLS y las políticas. | Ya aplicado (2026-11-09). |
| `02-proteger-registros.sql` | Historial: los guardias (triggers) que ponen quién hizo cada cosa y protegen las entrevistas hechas. | Ya aplicado (2026-11-09). |
| `03-limpiar-pruebas.sql` | Historial: `limpiar_pruebas()`, que borra lo creado por las cuentas de prueba (para `npm run test:vivo`). Solo la usa el servidor. | Ya aplicado (2026-11-09). |
| `04-limpiar-solo-pruebas-automaticas.sql` | Historial: la limpieza solo toca las cuentas `tst-…@prueba.test` de las pruebas automáticas; las cuentas de desarrollo de las personas (`martin@prueba.test`, etc.) no se tocan. | Ya aplicado (2026-11-09). |
| `05-guardar-censo.sql` | Historial: `guardar_censo()`, que guarda el censo del día, sus estancias y sus candidatos en un solo paso (HU-04). Corre con los permisos de quien la llama. | Ya aplicado (2026-11-10). |
| `06-revision.sql` | Historial: la revisión del censo (`revision_del_censo()`, HU-05) y la decisión en verde o rojo (`decidir_candidato()`, HU-06), con la regla de "Por revisar" (`por_revisar()`) en un solo lugar. Además, el guardia de candidatos ya no deja que una decisión vuelva a "sin decidir". | Ya aplicado (2026-11-11). |
| `07-decidir-por-una-sola-puerta.sql` | Historial (revisión PYA de la tanda 5): `decidir_candidato()` pasa a ser la **única puerta** para decidir y para crear o borrar entrevistas (las cuentas ya no pueden hacerlo escribiendo directo en las tablas), aparta también la entrevista mientras decide, compara la hora de la decisión que se veía (A→B→A) y una entrevista solo puede apuntar al candidato de su estancia. | Ya aplicado (2026-11-12). |
| `08-recordar-rojo-anterior.sql` | Historial: `revision_del_censo()` devuelve también, para cada candidato, el rojo más reciente de su misma estancia en un censo anterior (la fecha de ese censo y quién lo marcó), para el aviso de HU-07. | Ya aplicado (2026-11-12). |
| `09-entrevistas-por-estado.sql` | Historial: `entrevistas_del_dia()`, todo lo de la pantalla "Entrevistas" en una consulta (HU-08): las pendientes de cualquier censo, con "En curso", y las entrevistadas y las que salieron del censo elegido. Solo lee. | Ya aplicado (2026-11-12). |
| `10-llenar-la-entrevista.sql` | Historial (tanda 9): llenar la entrevista (HU-09) con `ver_entrevista`, `abrir_entrevista`, `soltar_entrevista` y `guardar_entrevista`, que son la **única puerta** (las cuentas ya no cambian `entrevistas` directo); "Entrevistados" y "Salieron" por el día en que se hicieron (enmienda 5); un solo reloj (`hoy_colombia`, `en_curso_vigente`); "En curso" se suelta al cambiar de estado, y un censo con fecha futura se rechaza también en la base. | Ya aplicado (2026-11-13). |
| `11-pedir-el-rojo-salio-e-historial.sql` | Historial (tanda 10, enmienda 6): el **historial** de solo agregar (RN-14) y los **pedidos de rojo** (HU-06.6, 06.7: pasar a rojo una entrevista que otra persona está haciendo se le pide; 3 minutos para responder); `decidir_candidato` con `p_pedir`; "Salió" y "Deshacer" (HU-10, hasta 3 días); y `limpiar_pruebas` borra también el historial y los pedidos de las pruebas. | Ya aplicado (2026-11-17). |
| `12-proteger-el-pedido-de-rojo.sql` | Historial (PYA de la tanda 10 y decisiones de Martín del 2026-11-17): nadie se salta el permiso del pedido de rojo ("Abrir igual" guarda a quién se le quitó; mientras otra persona la está haciendo, solo ella marca "Salió"; si canceló, no se le vuelve a pedir en 15 minutos); un "Salió" de más de 3 días tampoco se cambia en Revisión; el rojo de un pedido sale a nombre de quien lo pidió solo si de verdad lo pidió (y con la hora del vencimiento); siempre se aparta en el mismo orden (paciente, pedido, entrevista) para que nadie se trabe; el historial tampoco se vacía ni lo escribe la llave del servidor; y la limpieza de las pruebas no borra el historial de pacientes de verdad. | Ya aplicado (2026-11-17). |
| `13-corregir-la-entrevista.sql` | Historial (tanda 11, HU-11 y enmienda 9): `corregir_entrevista()`, la **única puerta** para corregir una entrevista hecha, solo hasta **3 días** después de hecha (`se_puede_corregir`); si dos personas corrigen a la vez, gana la primera (por la versión); el historial anota cada corrección con los nombres de los campos que cambiaron (sin sus datos); y `ver_entrevista` y `entrevistas_del_dia` dicen quién la hizo, quién la corrigió y si todavía se puede corregir. | Ya aplicado (2026-11-19). |
| `14-ver-la-entrevista.sql` | Historial (tanda 12, HU-14): `ver_entrevista()` (solo lee) trae también quién marcó "Salió" y cuándo, para la línea del estado de la pantalla de ver ("Salió · Lo marcó [nombre] el [fecha hora]"). | Ya aplicado (2026-11-19). |
| `15-buscar-entrevistas.sql` | Historial (tanda 13, HU-13 y enmienda 10): `buscar_entrevistas()` (solo lee), las entrevistas en cualquier estado cuya cédula empieza por lo escrito o cuyo nombre lo contiene, las 50 más recientes y si hay más. Sin LIKE, así "%" y "_" son texto normal (CB-15). | Ya aplicado (2026-11-19; se corrió otra vez con el arreglo de PYA: la cédula se busca con 1 carácter cuando lo escrito tiene 3). |
| `16-cuentas.sql` | Historial (tanda 14, HU-02 y enmienda 11): las funciones de la pantalla **Usuarios**, solo para el servidor: `lista_de_cuentas` (con `cuenta_con_actividad`), `crear_perfil`, `cambiar_cuenta` (nombre, rol, activa; nunca deja la base sin un administrador activo), `borrar_cuenta` (solo una cuenta sin ningún rastro, y nunca la propia) y `cerrar_otras_sesiones` (al restablecer una contraseña). Todas miran que quien actúa sea un administrador activo. | **Falta aplicarlo** (Martín, en el SQL Editor). |
| `17-contrasena-temporal.sql` | Historial (tanda 15, HU-03 y enmienda 14): la columna `perfiles.contrasena_temporal` (cada quien la lee; solo el servidor la cambia), `crear_perfil` deja temporal la cuenta nueva y `marcar_contrasena_temporal` (al restablecer la de otra persona, y al cambiar la propia en «Mi cuenta»). Va **después** del 16. | **Falta aplicarlo** (Martín, en el SQL Editor, después del 16). |
| `18-entidad-y-placa.sql` | Historial (tanda 16, enmienda 19, CL-02): la columna `candidatos.entidad` (hasta 120; vacía queda en null), que `guardar_censo` guarda y `revision_del_censo` devuelve para mostrarla en Revisión. El guardia `proteger_candidato` no la deja cambiar después. Los censos subidos antes quedan sin entidad. Va **después** del 17. | **Falta aplicarlo** (Martín, en el SQL Editor, después del 17). |

> Cuentas: las de desarrollo de las personas usan `…@prueba.test` (ese dominio nunca recibe correos). Las pruebas automáticas crean y borran cuentas `tst-…@prueba.test`: **no uses ese prefijo para una cuenta tuya**.

## Cómo se hace un cambio

1. Se crea el siguiente archivo numerado (`03-…sql`) con **solo el cambio**. Ese se revisa y se pega en la base que ya existe.
2. Se actualiza `global.sql` para que incluya el cambio, escrito ya en su forma final.
3. `npm test` comprueba que `global.sql` deje la base igual que aplicar `01`, `02`, `03`… en orden. Si falta algo, falla.
4. Después de pegar cualquiera de los dos, `npm run revisar-base` comprueba la base real.

## Qué NO hacer

- No pegar `global.sql` en una base que ya tiene tablas: falla con "already exists".
- No cambiar un archivo numerado que ya se aplicó: el cambio va en uno nuevo.
