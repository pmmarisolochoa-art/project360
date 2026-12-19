# Auditoría — 19 de diciembre de 2026

## Resumen

Desde ayer solo entró un commit de código, `ec6152b`, que borró 1.391 líneas muertas de embudos. **Está bien hecho: no quedó nada roto.** Pero confirma un hueco que existe desde el 25-ago: **un embudo o un programa que se crea ya no se puede pausar, archivar, editar ni borrar desde la app.** Es un hallazgo de prioridad 4.

---

## Hallazgos nuevos

### [4 · Feature a medias] Programas y embudos solo se pueden crear: no hay forma de pausarlos, archivarlos ni borrarlos

**Dónde:**
- `src/components/brain/modules/ProgramsModule.tsx:189-191`. Es el único sitio de la interfaz que toca programas, y solo usa `add`, `activateFromTemplate` y `update` (este último solo para enlazar el embudo al programa, línea 227).
- `src/store/useFunnelLaunchStore.ts`: de sus 7 funciones, **3 ya no las llama nadie**: `setStatus` (pausar/activar/archivar), `remove` (borrar) y `activateFromCustom`. Lo medí con `grep` sobre `src/`.
- `src/store/useProgramsStore.ts:12`: `remove` existe y **ningún componente lo llama**. `update` tampoco se usa para programas.

**Medido:**
- Los botones Pausar, Activar, Archivar y Borrar estaban en `FunnelLaunchPanel.tsx` (versión anterior a `ec6152b`, líneas 268-278). Ese panel no tenía puerta desde `a90fbb5` (25-ago, cuando se quitó Planeación). El commit de ayer lo borró, así que ese código ya no se puede volver a enlazar.
- Hoy los embudos y los programas **sí se guardan en la base** (`bootstrap.ts:177`, `FunnelLaunchRepo` y `ProgramsRepo`). No es como en agosto, cuando no se guardaba nada.

**Qué pasa:** la dueña crea un programa en un cliente con un nombre mal escrito o una fecha equivocada. El programa y su embudo quedan para siempre. Siguen apareciendo en el filtro de Tareas (`TasksModule.tsx:165`), en los Informes (`ReportsMenu.tsx:37`), en Exportar portafolio (`ExportarPortafolioModal.tsx:113`), en lo que lee el agente (`agentService.ts:138`) y en el enlace que se le comparte al cliente (`ProgramsModule.tsx:63`). Lo mismo pasa con el embudo que crea el wizard de alta (`OnboardingWizard.tsx:111`). Solo se puede arreglar desde Supabase. Es el mismo patrón que la casilla de agencia: **se corrige a mano en la base**.

**Regla:** R-47 al revés. Todo lo que existe tiene puerta para verlo, pero no para quitarlo. Ninguna regla cubre esto (ver regla propuesta abajo).

**Propuesta:** antes de construir nada, responder la pregunta que dejó abierta la inquisición del 17-dic: **¿alguien usa Programas?**
- **Si se usa:** añadir en cada tarjeta de programa un menú con *Archivar* (`setStatus(..., 'archived')`) y *Borrar*. El store ya tiene las dos funciones. Hay que comprobar qué pasa con las tareas generadas al borrar.
- **Si no se usa:** quitarlo, como se hizo con Planeación el 25-ago.

**Qué se rompería si se hace mal:** si *Borrar* elimina el embudo pero no sus tareas, las tareas quedan con un `funnelId` que no apunta a nada. Se verían en Tareas sin poder filtrarlas por programa.

---

## Seguimiento

**Revisado hoy y sin problemas:** `ec6152b`. Ningún archivo de `src/` ni de `api/` importa ya `FunnelLaunchPanel`, `FunnelImportModal` ni `CustomFunnelBuilder`. Tampoco se usan sus exportaciones (`parseCsv`, `CsvRow`). `exportLaunchReport` sigue vivo porque lo usa `ReportsMenu.tsx:215`, y `FunnelRoadmap` también porque lo usa el portal del cliente (`ClientPortalFunnelPage.tsx:6`). **Cierra el punto 3 de la inquisición del 17-dic.**

**Abierto desde el 17-dic, sin cambios (no ha entrado código que los toque):**
- **[1] Finanzas sin policy de la dueña en el repo** (`065_finanzas_mensual.sql:42-65`). Se resuelve con una consulta en producción: `select policyname from pg_policies where tablename = 'finanzas_mensual';`
- **[2] "Conectar Instagram"** con `state` sin firmar y `connected_by` vacío (`api/meta/oauth/callback.ts:45, 103-110`).
- **[3] Dirección** lee 4 de 10 módulos. Falta la decisión de la founder: ¿dirección ve dinero?
- **[3] Casilla "Espacio de Agencia"** (`ProfileModule.tsx:52-70`). Ya marcó mal a Alejo Luengas dos veces en producción.
- **[4] OAuth de Meta**: sigue sin probarse con un clic real. **Token caducado** que se sigue viendo en verde.
- **[5] Lista de fuentes de lead** repetida en tres sitios.

**Abiertos desde el 21-ago. Ya van en el cuarto informe: son decisiones que nadie ha tomado.**
- `CopiarEquipoModal.tsx:90-96` dice "N personas copiadas" antes de guardar.
- `ClientsPage.tsx:89` cuenta el espacio de agencia en la cabecera.
- Dirección ve botones de edición que la base le rechaza (`useClientMode.ts:17`, `BrainNav.tsx:103`).

**Abiertos de Codex (7-oct), sin cambios:** `setup_all.sql:212` desactiva RLS; `supabase/README.md:17` manda aplicar `002_disable_rls_dev.sql`; `teamMemberToRow` no escribe `departamentos`; cualquier editor puede cambiar `cash_collected`.

**❌ sin cambios:** R-29 (Paralelo usa la sesión de la founder) y R-32 (interruptores de Configuración que no hacen nada).

**Higiene del repo:** siguen sin commitear `.codex/`, `AGENTS.md`, `scripts/` y tres informes sueltos. Además hay 28 líneas nuevas en `Historial_Decisiones_Project360.md` y 2 en `CLAUDE.md`, de otras terminales. No los toqué.

---

## Salud del sistema

**✅ que siguen cumpliéndose:** R-47 en su sentido original. El borrado de ayer no dejó ninguna ruta ni vista sin enlace: lo que se borró ya no tenía puerta.

**⚠️ comprobadas hoy:** ninguna.

**Empeoró:** nada. El hueco de Programas existe desde el 25-ago y hoy solo quedó medido.

---

## Regla nueva propuesta

**R-57: lo que se puede crear se puede deshacer desde la app.** Si un botón crea un registro que se guarda en la base (programa, embudo, cliente, miembro), tiene que haber un camino con clics para archivarlo o borrarlo. Si no lo hay, el error de un clic se arregla en Supabase. Se comprueba así: por cada store con `add` o `create`, buscar con `grep` que su `remove` o `setStatus` tenga al menos un uso en `src/components`. Hoy fallan **2 stores**: `useProgramsStore` y `useFunnelLaunchStore`.
