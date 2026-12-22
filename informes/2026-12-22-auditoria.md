# Auditoría — 22 de diciembre de 2026

## Resumen

Desde ayer entró un solo commit: el que arregla los 3 hallazgos del 21-dic (`344da2c`). El arreglo está bien hecho, pero **está solo en este computador y no se ha subido**, así que en producción los 3 problemas siguen abiertos. Además hay **un hallazgo nuevo**: dos corridas del cron a la misma hora pueden publicar dos veces la misma pieza en el Instagram real del cliente.

---

## Hallazgos nuevos

### [1] Los arreglos del 21-dic llevan más de un día sin subir: en producción no existen
**Dónde:** `git status` dice `main...origin/main [ahead 1]`, y `git log origin/main..HEAD` muestra solo `344da2c fix(contenido): 3 hallazgos de la auditoría del 21-dic` (hecho el 21-dic a las 08:15). `git fetch` no trajo nada nuevo de GitHub, así que no hay conflicto que lo esté frenando.
**Qué pasa:** el commit cierra el permiso para publicar (un miembro de solo lectura o de Dirección todavía puede publicar en el Instagram real del cliente), el botón "Nuevo enlace" que cancela publicaciones programadas y la migración 072 del cron. Mientras no se suba, Vercel sigue sirviendo la versión de antes. Ojo con la migración 072: no hay ninguna nota que diga si ya se corrió en producción, ni si el secreto `contenido_cron_secret` ya está en Vault. Si se corre sin ese secreto, falla a propósito y con instrucciones, que es lo correcto.
**Regla:** R-38 (un commit hecho no es un commit subido).
**Propuesta:** subir `344da2c` desde la terminal de Contenido. Después, comprobar en el panel de Vercel que se desplegó. Antes de correr la 072, mirar en Supabase cómo se llama el job que se creó a mano (`select jobname, schedule from cron.job;`). La 072 solo borra el job si se llama `contenido-publicar`. **Si el de a mano se llama distinto, quedarían dos jobs** cada 10 minutos, y eso empeora el hallazgo [2]. El auditor no sube código: eso le toca a quien lo escribió.

### [2] Dos corridas del cron a la vez pueden publicar dos veces la misma pieza en Instagram
**Dónde:** `vercel.json:13-14` corre `/api/cron/contenido?modo=todo` todos los días a las **11:00 UTC** (6:00 a. m. en Colombia). El job de Supabase (`072_cron_contenido_vault.sql:40`, `*/10 * * * *`) también corre a las 11:00 en punto. Las dos corridas hacen el paso 1 (`api/cron/contenido.ts:35-52`): leen las piezas `scheduled` con `ig_media_id` vacío **sin reservarlas**. Después, `publicarPieza` (`api/meta/_lib/instagram.ts:414-460`) crea el contenedor y publica sin comprobar si otra corrida ya lo está haciendo.
**Qué pasa:** el equipo programa un post de imagen para las 5:55 a. m. de Colombia. La corrida de las 5:50 no lo toma porque todavía no es la hora. A las 6:00 arrancan las dos corridas al mismo tiempo, las dos leen la pieza con `ig_container_id` vacío, cada una crea su contenedor y las dos llaman a `media_publish`. **El cliente amanece con el mismo post dos veces en su cuenta pública.** En la app, la pieza queda con el `ig_media_id` de la que terminó última, y el otro post no aparece en ningún lado. Lo mismo puede pasar si alguien pulsa "Publicar" a mano (`instagram.ts:103-108`) mientras el cron está publicando esa pieza: esa acción solo frena si la pieza ya está `published`. Va a pasar poco, porque la pieza tiene que vencer entre las 5:50 y las 6:00, pero el error es público y no se puede deshacer desde la app. Si quedaran dos jobs en Supabase (hallazgo [1]), pasaría cada 10 minutos.
**Regla:** R-44 (lo que se puede repetir es idempotente en todas sus capas). En este caso la capa que falta es "dos procesos a la vez".
**Propuesta:** reservar la pieza antes de publicar, con un `update` condicional que solo gana una corrida. Por ejemplo, pasar `status` a un estado intermedio o poner una marca `publicando_desde = now()` con `.eq('status','scheduled').is('publicando_desde', null)`, y seguir solo si el `update` devolvió la fila. Lo más simple, como complemento: mover el cron diario de Vercel a un minuto que no sea múltiplo de 10 (por ejemplo `5 11 * * *`). Eso solo baja la probabilidad, no cierra el problema. Si se hace mal y la marca no se limpia cuando la publicación falla, la pieza se queda trabada sin publicarse y sin aviso. La reserva tiene que liberarse en el `catch` y caducar sola (por ejemplo, a los 15 minutos).

---

## Seguimiento

**Cerrado en el código, pero sin subir (ver [1]):**
- [2] del 21-dic, permiso para publicar: `callerCanEditClient` (`api/meta/_lib/clientAccess.ts:68-95`) sigue la misma lógica que `is_client_editor` (`018_client_access.sql:74-87`) y además acepta a la dueña. Las 4 acciones que escriben lo usan (`instagram.ts:67, 77`). La lectura de métricas, campañas y estado sigue con el de lectura, así que Dirección no pierde nada. Prueba `pruebas/permisos-meta.mjs`: la corrí y pasa (7/7 en el último bloque).
- [3] del 21-dic, "Nuevo enlace": ahora hay una sola regla en `src/utils/contentAprobacion.ts` y la usan el servidor y el panel. Bien resuelto, sin la segunda copia.
- [3b] del 21-dic, cron fuera del repo: la migración 072 lo trae al repo y lee el secreto desde Vault. No hay ningún secreto escrito en el SQL. Falta confirmar que se corrió.

**Sigue abierto desde el 21-dic:** la tarjeta de Instagram avisa "vuelve a conectar", pero cuando ya hay conexión no muestra ningún botón para reconectar (`ConectarInstagramCard.tsx`: el botón solo aparece si `!connected`; el archivo no cambió desde el 20-dic). `connected_by` sigue sin guardarse.

**Abierto desde el 17-dic, sin cambios:** Finanzas sin policy de la dueña en el repo (`065_finanzas_mensual.sql:42-65`) · Dirección lee 4 de 10 módulos (falta decidir si Dirección ve dinero) · casilla "Espacio de Agencia" (`ProfileModule.tsx:52-70`) · programas y embudos sin pausar, archivar ni borrar · lista de fuentes de lead repetida en tres sitios.

**Abiertos desde el 21-ago. Este es el séptimo informe que los menciona: son decisiones que nadie ha tomado.** `CopiarEquipoModal.tsx:90-96` · `ClientsPage.tsx:89` · Dirección ve botones que la base le rechaza (`useClientMode.ts:17`, `BrainNav.tsx:103`).

**Abiertos de Codex (7-oct), sin cambios:** `setup_all.sql:212` · `supabase/README.md:17` · `teamMemberToRow` sin `departamentos` · `cash_collected` editable por cualquier editor.

**❌ sin cambios:** R-29 (Paralelo usa la sesión de la founder) y R-32 (interruptores de Configuración que no hacen nada).

**Higiene del repo:** igual que ayer. Siguen sin commitear `.codex/`, `AGENTS.md`, `scripts/codex-audit.sh`, `Datos_Entrada/` (2 archivos), cuatro informes sueltos, `CLAUDE.md` (+2 líneas) y las **90 líneas nuevas de `Historial_Decisiones_Project360.md`**. Ese historial explica cómo se montó el cron y las historias, y hoy solo existe en este computador. No toqué ninguno de esos archivos.

---

## Salud del sistema

**✅ que siguen cumpliéndose:** R-16. El arreglo de ayer eliminó una copia duplicada en vez de parchear las dos. R-21: la 072 falla con un mensaje claro si falta el secreto, en vez de crear un job que respondería 401 sin que nadie se entere.

**⚠️ comprobadas hoy:** R-45 sigue pendiente. Nadie ha publicado todavía una pieza de verdad de punta a punta (el historial solo menciona contenedores "sin publicar").

**Empeoraron:** ninguna. R-38 se incumple hoy (hallazgo [1]).

**Regla que sigue envejecida (del 21-dic):** R-28 todavía no nombra sus excepciones (el cron y la aprobación por enlace escriben con la service key). El arreglo de ayer aplica exactamente lo que se propuso, comprobar el permiso de escritura y no el de lectura, pero la regla escrita no lo dice.

---

## Regla nueva propuesta

**R-59 — Lo que sale hacia afuera y no se puede deshacer se reserva antes de hacerse.** Publicar en una red social, mandar un correo o cobrar no se puede revertir. Si dos procesos, o un proceso y una persona, pueden llegar a la vez, el primero marca el registro como "en curso" con una escritura condicional, y el segundo, al ver la marca, no hace nada. Que una operación sea idempotente dentro de la base (R-44) no sirve cuando el efecto ya salió de la base.
*Origen:* el cron diario de Vercel y el de cada 10 minutos de Supabase coinciden a las 11:00 UTC y pueden publicar dos veces el mismo post en el Instagram de un cliente.

Siguen pendientes de decidir R-56 (18-dic), R-57 (19-dic) y R-58 (21-dic).
