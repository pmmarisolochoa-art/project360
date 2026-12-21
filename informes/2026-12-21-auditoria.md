# Auditoría — 21 de diciembre de 2026

## Resumen

Ayer entraron **16 commits de Contenido/Meta** (unas 2.900 líneas: publicar y programar en Instagram, aprobación por enlace, historias, hooks y CTA) y uno de recordatorios. Encontré **4 hallazgos nuevos**, de los que quedan 3 abiertos: el de pérdida de datos (las 99 piezas de Alejo) se cerró porque la founder confirmó que las borró a propósito. Siguen 1 de permisos (un miembro de solo lectura puede publicar en el Instagram real del cliente) y 2 de prioridad 3. No reproduje nada en producción: todo sale de leer el código y el historial.

---

## Hallazgos nuevos

### ~~[1] Las 99 piezas de contenido de Alejo ya no existen y no hay respaldo~~ — CERRADO
**Resuelto el mismo 21-dic:** la founder confirmó que las borró a propósito. No hubo pérdida de datos. Lo único que sigue en pie es que Supabase no tiene respaldos, y eso ya lo recoge la regla propuesta R-58.

*Texto original del hallazgo:*
**Dónde:** `Historial_Decisiones_Project360.md:1677-1679` (lo anotó otra terminal y todavía no está commiteado). El código solo tiene dos caminos que borran piezas: `repositories.ts:549` (una por id; el borrado en lote de `ContentModule.tsx:76-81` lo repite en bucle) y el borrado en cascada al eliminar el cliente (`005_remaining_tables.sql:32`, `on delete cascade`).
**Qué pasa:** según las estadísticas de Postgres, en `content_pieces` se insertaron 107 filas y se borraron 107. Las 99 piezas que se importaron de "Cerebro Alejo" el 22-oct ya no están. El plan de Supabase no tiene respaldos. Leyendo el código no se sabe qué las borró. Hay dos sospechosos: el borrado en lote (pide confirmación) o que se haya eliminado y vuelto a crear un cliente "Alejo Luengas". El 17-dic se creó "Alejo Luengas Racing (US)", así que conviene revisarlo. Desde el 20-dic, además, cuelgan de cada cliente sus hooks (`content_hooks`, también en cascada), métricas e historias que ya no se pueden pedir otra vez a Meta.
**Regla:** R-05 (mismo patrón que el riesgo de borrar en cascada que ya está anotado) y R-13.
**Propuesta:** (a) la founder confirma si el borrado fue a propósito. Si no lo fue, el CSV original de Cerebro Alejo sigue siendo la única copia y se puede volver a importar (el importador no duplica). (b) Activar respaldos, o exportar `content_pieces` cada noche, antes de que las historias se acumulen: esas no se pueden recuperar de Meta. (c) Cuidado: cambiar la cascada sin decidir qué pasa con lo que queda huérfano solo cambia un problema por otro.

### [2] Un miembro de solo lectura, o de Dirección, puede publicar en el Instagram real del cliente
**Dónde:** `api/meta/instagram.ts:67, 75` usan `callerCanAccessClient` (`api/meta/_lib/clientAccess.ts:4`), que según su propio comentario responde a "¿puede **ver**…?". Esa comprobación protege 4 acciones que escriben: `vincular`, `desvincular`, `sincronizar` y **`publicar`** (`instagram.ts:77-108`).
**Qué pasa:** el endpoint usa la service key, así que no pasa por RLS. Un miembro con `access_level = 'viewer'`, que la base trata como solo lectura (`is_client_editor`, `018_client_access.sql:74-87`), o un usuario de Dirección (R-12: "lee todo, no administra") que llame al endpoint con su sesión puede publicar en la cuenta pública del cliente y cambiar el estado de las piezas a "publicada". En la interfaz el botón se esconde con `readOnly`, pero esconder el botón no es una barrera (R-07).
**Regla:** R-07, R-12, R-28.
**Propuesta:** crear un `callerCanEditClient` con la misma lógica que `is_client_editor` (dueña o miembro `editor`; Dirección no) y usarlo en las 4 acciones que escriben. `GET media` y `campanas`/`metricas` pueden seguir con el de lectura. Si se hace mal y se cambia la función que ya existe en vez de crear otra, Dirección deja de ver las métricas de Meta (`metricas.ts:63`, `campanas.ts:62`, `instagram-status.ts:37`).

### [3] "Nuevo enlace" de aprobación cancela en silencio una publicación programada
**Dónde:** `ContentPublicacionPanel.tsx:98-100`. El botón sale para cualquier pieza que no sea de solo lectura (`:201-205`), también si está programada o publicada.
**Qué pasa:** el equipo programa un reel para el martes a las 10:00 y después genera un enlace nuevo para que el cliente vuelva a mirarlo. `crearEnlace` pone `status: 'sent_to_client'` y `approval: 'pending'`. El cron solo publica piezas con `status = 'scheduled'` (`api/cron/contenido.ts:39`), así que el martes no sale nada y no llega ningún aviso: el correo de fallo solo se manda cuando la publicación se intentó y falló. Si después el cliente aprueba, el servidor deja la pieza como "approved" (`aprobacion.ts:67`), con `publish_at` guardado pero sin programar. En una pieza ya publicada, el estado vuelve a "enviada al cliente" aunque siga en Instagram. El arreglo `29246a9` cerró esto **en el servidor**, pero la segunda copia de la misma lógica, la del navegador, retrocede la pieza igual. Es el patrón de "lógica duplicada".
**Regla:** R-16 (dos copias de la misma regla de estados), R-13.
**Propuesta:** que `crearEnlace` no toque `status` si la pieza está `scheduled` o `published`, igual que el servidor. Mejor aún, que las dos copias usen una sola función. Si solo se esconde el botón, la pieza programada ya no se puede volver a mandar a revisión.

### [3] El cron de cada 10 minutos solo existe en la base, no en el repositorio
**Dónde:** `api/cron/contenido.ts:7-9` y `Historial_Decisiones_Project360.md:1663` dicen que lo llama `pg_cron` + `pg_net` de Supabase. `grep -rn "cron.schedule\|pg_cron\|pg_net" supabase/` devuelve **0 líneas**.
**Qué pasa:** si la base se reconstruye a partir de las migraciones, o alguien borra el job desde la consola, las piezas programadas dejan de publicarse, las historias dejan de capturarse (y a las 24 h se pierden) y la clasificación de hooks se detiene. Ninguna de esas cosas da error: simplemente dejan de pasar. Tampoco se puede revisar con qué frecuencia corre ni qué secreto usa.
**Regla:** R-18.
**Propuesta:** una migración idempotente que cree el job (`cron.unschedule` si existe + `cron.schedule`) y lea el secreto desde Vault, no escrito en texto plano en el SQL. Ojo: si el secreto se pone literal en la migración, queda publicado en el repo.

---

## Seguimiento

**Avanzó desde ayer:**
- **Caducidad del token de Instagram (abierto desde el 17-dic):** cerrado en parte. La tarjeta ya avisa cuando faltan 7 días o menos, y también si la última sincronización falló (`ConectarInstagramCard.tsx:147-158`). **Sigue abierto:** el aviso dice "vuelve a conectar", pero cuando hay conexión no aparece ningún botón para reconectar (el botón "Conectar Instagram" solo se pinta si `!connected`, `:162-170`). El aviso manda a hacer algo que la interfaz no ofrece (R-31).
- **`state` sin firmar en "Conectar Instagram":** ahora el código lo registra como "riesgo aceptado" (`callback.ts:25-28`). Eso lo escribió quien programó, no lo decidió la founder. `connected_by` sigue sin guardarse.
- **Recordatorios (`af1c6b8`):** revisado y sin problemas. La pausa usa los nombres "Ikigai Agencia", "David Guerrero" y "Andrea Torres", igual que `paralelo.ts:59`. Con `?seco=1` (pide `CRON_SECRET`, `recordatorios.ts:79-84`) se puede ver la lista de excluidos sin enviar nada.
- **Aprobación por enlace:** el token se genera con `crypto.randomUUID` (`utils/id.ts:10-11`) y el endpoint solo muestra lo que el cliente tiene que revisar. Sin problemas.

**Abierto desde el 17-dic, sin cambios:** Finanzas sin policy de la dueña en el repo (`065_finanzas_mensual.sql:42-65`) · Dirección lee 4 de 10 módulos (falta decidir si Dirección ve dinero) · casilla "Espacio de Agencia" (`ProfileModule.tsx:52-70`) · programas y embudos sin pausar, archivar ni borrar · lista de fuentes de lead repetida en tres sitios.

**Abiertos desde el 21-ago. Este es el sexto informe que los menciona: son decisiones que nadie ha tomado.** `CopiarEquipoModal.tsx:90-96` · `ClientsPage.tsx:89` · Dirección ve botones que la base le rechaza (`useClientMode.ts:17`, `BrainNav.tsx:103`).

**Abiertos de Codex (7-oct), sin cambios:** `setup_all.sql:212` · `supabase/README.md:17` · `teamMemberToRow` sin `departamentos` · `cash_collected` editable por cualquier editor.

**❌ sin cambios:** R-29 (Paralelo usa la sesión de la founder) y R-32 (interruptores de Configuración que no hacen nada).

**Higiene del repo:** siguen sin commitear `.codex/`, `AGENTS.md`, `scripts/codex-audit.sh`, `Datos_Entrada/` (2 archivos), cuatro informes sueltos, `CLAUDE.md` y ahora **90 líneas nuevas en `Historial_Decisiones_Project360.md`**, entre ellas el hallazgo de las 107 piezas borradas. Mientras no se commitee, esa nota solo existe en este computador. No toqué ninguno de esos archivos.

---

## Salud del sistema

**✅ que siguen cumpliéndose:** R-13/R-14 en el panel de publicación: cada acción muestra su error (`ContentPublicacionPanel.tsx:78`) y un fallo al publicar queda visible y llega por correo (`cron/contenido.ts:50-53`). R-44: publicar un reel que sigue procesando reutiliza `ig_container_id` y no crea otro (`instagram.ts:414`). Duplicar no arrastra el estado publicado ni el enlace (`ContentModule.tsx:888-911`).

**⚠️ comprobadas hoy:** R-45 sigue pendiente. El historial dice que se crearon contenedores "sin publicar", así que nadie ha publicado de verdad de punta a punta.

**Empeoraron:** R-18 (un job programado que vive solo en la base) y R-07 (una nueva acción que escribe sin pasar por RLS y solo comprueba permiso de lectura).

**La regla que envejeció:** R-28 dice que la service key no escribe datos de negocio. Desde ayer la usan, por necesidad, el cron (no hay sesión de nadie) y la aprobación por enlace (el cliente no tiene cuenta). La regla tiene que nombrar esas excepciones y su condición: el endpoint replica a mano el permiso **de escritura**, no el de lectura. Si no, cada excepción nueva se justificará sola, como pasó con el hallazgo [2].

---

## Regla nueva propuesta

**R-58 — Lo que no se puede volver a pedir se respalda antes de construir encima.** Historias de 24 h, métricas que Meta ya no entrega e importaciones de un archivo externo: si la base las pierde, no hay de dónde recuperarlas. Un módulo que acumula ese tipo de dato no se da por terminado sin un respaldo comprobado (exportar y volver a importar).
*Origen:* las 107 piezas borradas sin respaldo, descubiertas el mismo día en que el módulo empezó a guardar historias que no se pueden recuperar.

Siguen pendientes de decidir R-56 (18-dic) y R-57 (19-dic).
