# Auditoría — 17 de diciembre de 2026

> Primer informe del auditor diario desde el 21-ago. Entre medias solo hubo uno de Codex (7-oct) y la inquisición de hoy (que es la que avisó de que el auditor llevaba casi cuatro meses sin correr). Por eso este informe mira sobre todo el código de octubre a diciembre: Finanzas, Contenido/Meta e `/v1/leads`.

## Resumen

**La tabla de Finanzas, tal como está en el repo, no deja entrar a la dueña de la agencia. Además, ninguna tabla creada después de agosto deja entrar a dirección: es el hueco del 21-ago y ha crecido.** Lo nuevo de Instagram tiene tres puntos flojos antes de la primera conexión real.

---

## Hallazgos nuevos

### [1 · Pérdida de datos / R-18] Finanzas: el repo solo da acceso a miembros del equipo, no a la dueña

**Dónde:** `supabase/migrations/065_finanzas_mensual.sql:42-65`. Las 4 policies (`read`, `insert`, `update`, `delete`) usan solo `is_client_member()` o `is_client_editor()`. Esas dos funciones (`018_client_access.sql:56-68`) miran **únicamente** `team_members.user_id = auth.uid()`. Ninguna policy mira `agencies.owner_id`.

**Medido, comparando con las tablas hermanas:**
- `leads` sí tiene la policy de la dueña: `leads_via_client` (`047_ventas_pipeline.sql:84-90`, `a.owner_id = auth.uid()`).
- `content_piece_metrics`, creada un día después, también la tiene: `content_piece_metrics_via_client` (`066_content_piece_metrics.sql:60-75`).
- `finanzas_mensual` es **la única de las tres sin ella**. El comentario de la propia migración (línea 37) dice "mismo patrón ya corregido para leads", pero copió solo la mitad de los miembros.

**Qué pasa:** el Estado del `CLAUDE.md` dice que Finanzas se verificó en producción el 23-nov (escribir, recargar y ver que persiste). Eso solo cuadra con el repo en uno de estos dos casos, y los dos son malos:
1. **Producción tiene una policy de la dueña creada a mano.** En ese caso se incumple R-18 (✅): reconstruir la base desde el repo deja a la founder sin Finanzas, y cualquier migración futura puede pisar una policy que no sabe que existe. Es el mismo origen que el agujero de privacidad del 10-ago.
2. **La founder figura como miembro de equipo (con su `user_id`) en el cliente con el que se probó.** En ese caso, en cualquier cliente donde no figure, abre Finanzas y lo ve **vacío, sin ningún motivo**. `FinanzasRepo.listByClientIds` (`repositories.ts:1236-1240`) no recibe ningún error, porque RLS filtra y no falla, así que no hay ni siquiera `console.warn`. Si escribe "Inversión en ads: 500", el insert se rechaza. Sale el aviso y la fila se retira (R-13 y R-14 se cumplen), pero no puede usar el módulo. Además, el vacío no se distingue de "este cliente no tiene gastos cargados" (R-36).

**No pude saber cuál de los dos es** sin consultar producción, y este auditor no toca la base. Basta una consulta para decidirlo:
```sql
select policyname, cmd, qual from pg_policies where tablename = 'finanzas_mensual';
```

**Regla:** R-18, R-36. Y R-39, porque se aplicó a medias el "mismo patrón" de leads.

**Propuesta:** una migración nueva (no editar la 065, que ya está aplicada) con `finanzas_mensual_via_client` calcada de la de `content_piece_metrics`, `for all`, `to authenticated` y `owner_id = auth.uid()`. Si en producción ya existe una con otro nombre, la migración la elimina por su nombre antes de crear la nueva. Así el repo pasa a describir lo que de verdad hay. **Qué se rompería si se hace mal:** si se crea sin eliminar la que hay a mano, quedan dos policies que se suman (R-08). Hoy son equivalentes, pero la próxima vez que alguien cambie una se olvidará de la otra.

---

### [3 · No hace lo que la founder dice] Dirección lee 4 de los 10 módulos del cliente, y ya no son 5 de 7: el hueco creció

**Dónde:** solo existen 5 policies de dirección en todo el repo, todas de la migración 040: `clients`, `tasks`, `meetings`, `team_members` y `ropre_items`. Se midió con `grep "create policy .*direccion"` sobre `supabase/migrations/`. El nav del cerebro (`BrainNav.tsx:27-36`) muestra **10 módulos**.

**Medido, módulo por módulo:**

| Módulo | Tabla | ¿Dirección la lee? |
|---|---|---|
| Perfil, Tareas, Agenda, Equipo | clients, tasks, meetings, team_members | sí |
| Proyección, Programas | projections, programs | no (ya reportado el 21-ago) |
| **Ventas** | leads, lead_events | **no (nuevo, 047/060)** |
| **Finanzas** | finanzas_mensual | **no (nuevo, 065)** |
| **Contenido** | content_pieces, content_piece_metrics | **no (nuevo, 066)** |
| Métricas | mezcla de CRM (leads) y Meta | a medias, ver abajo |

**La incoherencia que se puede medir:** el servidor y la base aplican reglas distintas a la misma persona. `api/meta/_lib/clientAccess.ts:44-51` deja explícitamente que dirección lea las campañas y métricas de Meta de toda su agencia. RLS no le deja leer los leads de ese mismo cliente. Lorenzo vería la inversión de Meta y Ventas vacío.

**Qué pasa:** cuando Lorenzo o Juan Camilo entren por fin, verán seis de diez módulos vacíos, sin decir por qué, en clientes que tienen datos. Además, `useClientMode.ts:17` y `BrainNav.tsx:103` siguen preguntando `role === 'member'`, así que dirección ve botones de edición que la base le va a rechazar. Esto ya estaba en el informe del 21-ago y sigue sin cambios.

**Impacto real hoy: ninguno**, porque nadie entra con el rol de dirección. Es una mina que estalla el día que entren.

**Regla:** R-12, R-36, R-39 y R-31.

**Propuesta:** antes de cualquier policy, **una decisión de la founder: ¿dirección ve dinero?** Ventas, Finanzas y Proyección son facturación del cliente, y el 21-ago ya se marcó que no es lo mismo ver el trabajo del equipo que ver la facturación. Hay tres caminos:
1. Dirección ve todo: una policy `for select` con `direccion_ve_cliente()` por tabla, 7 tablas.
2. Dirección ve trabajo, no dinero: Contenido y Programas sí; Ventas, Finanzas y Proyección se ocultan del nav para ellos, con el motivo. Y `clientAccess.ts` debe dejar de darles Meta.
3. Se aparca el rol de dirección por escrito hasta que alguien lo use.

**Qué se rompería si se hace mal:** abrir `leads` en lectura a dirección también le enseña `cash_collected` y las cuotas, que es justo lo sensible que señaló Codex el 7-oct.

---

### [2 · Permisos] "Conectar Instagram": cualquiera que complete el consentimiento puede sustituir la cuenta conectada de otro cliente, y no queda rastro de quién fue

**Dónde:** `api/meta/oauth/callback.ts:45` toma el cliente de `state`, que es el `client_id` en texto plano y sin firmar (lo arma `ConectarInstagramCard.tsx:78`). En `:103-110` hace `upsert` con `onConflict: 'client_id'`. La columna `connected_by` existe (`068_meta_instagram_connections.sql:14`), pero el callback **nunca la rellena**. El callback no comprueba ninguna sesión de Project360.

**Qué pasa:** el comentario del archivo (líneas 26-30) acepta el riesgo de "conectar la cuenta equivocada". Ese no es el caso grave. El caso grave es este: alguien que tenga el id de un cliente cuya cuenta de Instagram ya está conectada y bien, abre la URL del diálogo con ese `state` y autoriza **su propia** cuenta. El `upsert` **pisa la conexión buena sin aviso**. Desde ese momento las métricas orgánicas de ese cliente serían las de otra cuenta, y en la base no queda quién lo hizo.

**Impacto real hoy: bajo.** Mientras Meta no apruebe la App Review, solo pueden completar el diálogo las cuentas dadas de alta a mano como evaluador. **Se vuelve real el día que se apruebe**, que es justo cuando habrá clientes conectados que perder.

**Regla:** R-07 (la barrera vive en el servidor, no en que nadie conozca un uuid) y R-44 (repetir la operación no debe destruir lo que había).

**Propuesta:** antes de pedir la App Review, que la tarjeta pida primero al servidor un `state` firmado que contenga `client_id`, `user_id` y la caducidad. El callback lo verifica con `callerCanAccessClient` (que ya existe) y guarda `connected_by`. **Qué se rompería si se hace mal:** si el `state` firmado caduca demasiado pronto, quien se entretenga en el diálogo de Meta volverá con un error. Basta con unos 10 minutos.

---

### [4 · Features a medias] "Conectar Instagram": el diálogo y el canje del código apuntan a dos productos de Meta distintos

**Dónde:**
- `ConectarInstagramCard.tsx:73` abre `https://www.facebook.com/v21.0/dialog/oauth` con un `config_id`, que es el diálogo de Facebook Login.
- `api/meta/oauth/callback.ts:68` canjea el código en `https://api.instagram.com/oauth/access_token`, que es Instagram Login. El propio archivo lo dice en las líneas 9-11: *"dominio `instagram.com`, NO `facebook.com`"*.

**Qué pasa:** son dos nombres que tienen que coincidir entre dos sitios, y nada lo comprueba. Un código emitido por el diálogo de Facebook no se canjea en el endpoint de Instagram. Lo más probable es que el primer clic real termine en *"No se pudo intercambiar el código de autorización."* (`callback.ts:76`). **No lo he ejecutado:** el flujo no se ha probado nunca de punta a punta, como dicen el propio archivo (líneas 20-25) y el Estado del 14-dic. Es lo primero que conviene mirar cuando se haga esa prueba, antes que los logs de Vercel.

**Regla:** R-37 (nada se da por hecho hasta verificarlo en producción) y R-45.

**Propuesta:** elegir un solo producto y alinear los dos lados. Si es Instagram Login, la tarjeta abre `https://www.instagram.com/oauth/authorize` sin `config_id`. Si es Facebook Login for Business, el callback canjea en `graph.facebook.com` y lee la cuenta de Instagram a través de la página. **No conviene decidirlo leyendo:** hay que hacer una prueba real con una cuenta de evaluador (R-35).

---

### [4 · Features a medias] "Instagram conectado" se queda en verde cuando el token ya ha caducado, y entonces no hay botón para reconectar

**Dónde:**
- `api/meta/instagram-status.ts:50` devuelve `expiresAt`.
- `ConectarInstagramCard.tsx:12-15`: su tipo `Estado` no tiene ese campo, así que se descarta.
- `ConectarInstagramCard.tsx:84-90`: si `connected` es verdadero, se pinta la etiqueta verde y **no se muestra el botón**.
- Renovación del token: `grep "refresh_access_token\|ig_refresh_token"` sobre `api/` y `src/` da **0 resultados**. Nada lo renueva.

**Qué pasa:** el token largo dura 60 días. El día 61, la pestaña Resultados del cliente sigue diciendo **"Instagram conectado — @cuenta"** con un token muerto. Cuando exista la fase que lee los insights, fallará sin que la pantalla lo diga. Y para reconectar no hay botón, porque solo aparece si no está conectado. La única salida es borrar la fila en la base.

Lo mismo pasa al revés: si `instagram-status` responde 403, 500 o hay un fallo de red, el `catch` de la tarjeta (`:59-61`) pinta "no conectado" y ofrece conectar otra vez a un cliente que sí lo está (R-36).

**Regla:** R-32 (ningún control miente), R-43 y R-47 (reconectar no tiene puerta).

**Propuesta:** que la tarjeta lea `expiresAt` y distinga tres estados: conectado, caduca pronto (botón "Renovar") y caducado (botón "Reconectar"). Un error del endpoint se muestra como error, no como "no conectado". La renovación automática con `ig_refresh_token` puede esperar a la fase que use el token, pero el estado en pantalla tiene que ser verdad desde ya.

---

### [5 · Deuda técnica] La lista de fuentes de lead vive en tres sitios, y la API estuvo 73 días rechazando lo que la base y la app aceptaban

**Dónde:** son tres copias de la misma lista:
- el CHECK de la base: `059_leads_fuente_dm.sql:4-5`;
- la API: `api/v1/_lib/esquemas.ts` (`FUENTES_LEAD`);
- la app: `src/types/lead.ts:41-43`.

**Medido:** la 059 (4-oct) añadió `whatsapp` y `dm` a la base y la app los usaba. La API no los aceptó hasta `5713612` (16-dic). Durante **73 días** cualquier integración que mandara `fuente: "whatsapp"` recibía un 400. Hoy coinciden las tres, así que no hay hueco abierto. Pero el comentario de `esquemas.ts` *"se declara aquí una sola vez"* no es cierto: son tres.

**Regla:** R-16 (un solo traductor), en su versión de listas.

**Propuesta:** ver la regla nueva R-55, abajo.

---

## Seguimiento

**Cerrado desde el 21-ago, comprobado hoy en el código:**
- ✅ Planeación y Agente SOP retirados (R-48). La fila optimista ahora se retira al fallar (R-14).
- ✅ ClientsPage maneja varios espacios de agencia (`ClientsPage.tsx:59`): ya no se pierde un cliente marcado por error.
- ✅ Hallazgos de Codex (7-oct) cerrados: `api/claude.ts:227-230` exige sesión; `api/meta/metricas.ts:63` y `campanas.ts:62` autorizan por cliente; el rate limit de `/v1` ya no deja pasar si falla el conteo (`auth.ts`, devuelve error); y si falla el login, el rol de respaldo es `member`, no `owner` (`AuthGate.tsx:96`).

**Abierto desde el 21-ago, segundo informe del auditor, casi 4 meses.** Ya no son hallazgos: son decisiones que nadie ha tomado.
- `CopiarEquipoModal.tsx:90-96`: sigue anunciando "N personas copiadas" antes de que se guarde nada (`add` devuelve `void`, `useTeamMembersStore.ts:31`). Ojo: el 14-dic se arregló exactamente este patrón en el onboarding (`8f15d3d`) y aquí no se aplicó (R-39).
- `ProfileModule.tsx:66`: el texto sigue prometiendo una sección "Agencia" del menú que no existe.
- `ClientsPage.tsx:89`: la cabecera cuenta `clients.length` cerebros, incluido el espacio de agencia que la rejilla no muestra.
- Dirección: ve botones de edición y módulos vacíos. Ver el hallazgo 2 de hoy, que ha crecido.

**Abierto de Codex (7-oct), sin cambios:**
- `supabase/setup_all.sql:212`: sigue desactivando RLS en las tablas principales.
- `supabase/README.md:17`: sigue indicando aplicar `002_disable_rls_dev.sql`.
- `teamMemberToRow` (`repositories.ts:445`) no escribe `departamentos` (0 apariciones), aunque `rowToTeamMember` sí lo lee (`:434`).
- `leads_client_update` (`060_leads_acceso_miembro.sql:20-23`): cualquier editor puede cambiar `cash_collected` y las cuotas.

**❌ que siguen igual:** R-29 (Paralelo sigue con la sesión de la founder), R-32 (interruptores de Configuración). Las dos llevan **más de tres informes**: necesitan una decisión, no otro aviso.

---

## Salud del sistema

**✅ que siguen cumpliéndose (comprobadas hoy):**
- **R-13 / R-14:** las escrituras de Finanzas avisan y revierten (`useFinanzasStore.ts:52, 68`).
- **R-27:** el token de Instagram nunca llega al navegador. La tabla 068 tiene RLS sin policies, y `instagram-status` devuelve solo el usuario y las fechas.
- **R-19:** las fuentes `whatsapp` y `dm` entraron primero en el CHECK de la base (059) y después en el código.
- **R-22:** `/v1/leads` sigue rechazando lo que no conoce.

**⚠️ comprobadas hoy:** ninguna de las cuatro (R-11, R-21, R-30, R-37) se puede comprobar leyendo. R-37 es la que más pesa hoy: Meta Fase 2 está en `main` sin una sola conexión real.

**Empeoró:** **R-12 / R-39.** Dirección pasa de leer 5 de 7 tablas a leer 4 de 10 módulos. Cada tabla nueva desde agosto (leads, finanzas, contenido) ha nacido sin pensar en dirección.

**Posible incumplimiento sin confirmar:** **R-18** en `finanzas_mensual` (hallazgo 1). Se resuelve con una sola consulta.

---

## Reglas nuevas propuestas

**R-54: toda tabla nueva declara qué ven la dueña, dirección y el miembro.** Los dos hallazgos más graves de hoy son el mismo olvido. Finanzas nació sin la dueña y tres tablas nacieron sin dirección. Las dos veces la migración copió "el patrón" de otra tabla y se trajo solo una parte. Propuesta: la cabecera de cada migración que crea una tabla con `client_id` incluye una línea por rol (*dueña: todo · dirección: lee / no ve · miembro: lee si es miembro, escribe si es editor*). Se comprueba sin ejecutar nada: hay que contar, por tabla, las policies que miran `owner_id`, las que llaman a `direccion_ve_cliente` y las que llaman a `is_client_member`.

**R-55: una lista de valores permitidos vive en un sitio, o una prueba compara las copias.** El CHECK de la base, el esquema de la API y el tipo de la app no pueden ser un solo archivo, así que en el CI tiene que haber una prueba que falle si difieren. Esa prueba habría ahorrado los 73 días de `whatsapp` rechazado.
