# Auditoría — 18 de diciembre de 2026

## Resumen

**No hay código nuevo desde el informe de ayer** (el último commit de código es `80cc165`, del 16-dic, y está bien). Lo único nuevo es un dato de producción: **la casilla "Este es el Espacio de Agencia" marcó por error a Alejo Luengas por segunda vez**. El riesgo se reportó el 21-ago, sigue sin cerrarse y ya no es teórico.

---

## Hallazgos nuevos

### [3 · No hace lo que la founder dice] La casilla "Espacio de Agencia" ya marcó mal a un cliente real dos veces, y es el único camino de la app que lo hace

**Dónde:** `src/components/brain/modules/ProfileModule.tsx:52-70`. Es lo primero que aparece en Perfil, y Perfil es el módulo con el que se abre cualquier cliente para la dueña (`ClientBrainPage.tsx:127`, `dest = isMember ? firstAllowed : 'profile'`).

**Medido:**
- `grep "isAgency\|is_agency"` sobre `src/` y `api/`: **el único sitio que escribe `isAgency` es la línea 58 de esa casilla.** Ni el wizard de alta, ni el importador CSV, ni la API lo tocan. En las migraciones solo la 028 lo menciona, y únicamente para leerlo.
- La casilla no pide confirmación, no comprueba si ya existe otro espacio de agencia y no dice cuál es. Un solo clic la marca.
- La entrada del 17-dic en `Historial_Decisiones_Project360.md` (todavía sin commitear, es de otra terminal) dice que Alejo Luengas apareció con `is_agency = true` **por segunda vez**. La primera fue el 02-oct y antes le pasó a Ikigai (15-sep). La entrada añade: *"No se investigó cómo volvió a marcarse"*.

**Qué pasa:** la dueña entra a un cliente y lo primero que tiene bajo el cursor es esa casilla. Si la toca por error (o para ver qué hace), el cliente desaparece de la rejilla de Clientes, del Dashboard y del menú. Además, todas sus reuniones pasan a contarse como **internas** (R-04, `MeetingsModule.tsx:93`) y su Daily cambia de lógica. El aviso verde dice "Marcado como Espacio de Agencia" y promete una sección "Agencia" del menú que no existe. Se ha arreglado tres veces cambiando el dato en Supabase a mano y la puerta sigue abierta.

**No lo puedo probar al 100 %:** no tengo acceso a producción para ver quién lo marcó. Lo que sí está medido es que, salvo que alguien lo haya hecho por SQL, **en el código no hay otra forma**.

**Regla:** R-31 (y R-43: el aviso promete un menú que no existe). Es la segunda mitad de la propuesta del 21-ago, que quedó sin aplicar (R-39).

**Propuesta:** el espacio de agencia es uno por agencia. Opción mínima: esconder la casilla si ya existe otro cliente con `isAgency` y mostrar en su lugar "El espacio de agencia es *X*". Desmarcar, en cambio, debe seguir permitido. Opción completa: quitar la casilla del Perfil y dejarla solo en Configuración. **Qué se rompería si se hace mal:** si se bloquea también el desmarcar, el próximo cliente mal marcado solo se podría arreglar desde la base, que es justo lo que se hace hoy.

---

## Seguimiento

**Revisado hoy y sin problemas:** `80cc165` (`/v1/leads` acepta `instagram`). El parámetro `p_instagram` existe en la versión vigente de `api_lead_crear` (`067_contenido_resultados.sql:46`) y la columna existe desde la 061. Lo que manda la API y lo que acepta la base coinciden.

**Abierto desde ayer (17-dic), sin cambios porque no ha entrado código:**
- **[1] Finanzas sin policy de la dueña en el repo** (`065_finanzas_mensual.sql:42-65`). Se sigue sin saber si producción tiene una creada a mano. Se resuelve con una consulta: `select policyname from pg_policies where tablename = 'finanzas_mensual';`
- **[2] "Conectar Instagram"** con `state` sin firmar y `connected_by` vacío (`api/meta/oauth/callback.ts:45, 103-110`).
- **[3] Dirección** lee 4 de 10 módulos. Falta la decisión de la founder: ¿dirección ve dinero?
- **[4] OAuth de Meta** con el diálogo de Facebook y el canje de Instagram (`ConectarInstagramCard.tsx:73` frente a `callback.ts:68`). Sigue sin probarse con un clic real.
- **[4] Token de Instagram** caducado que sigue en verde y sin botón para reconectar (`ConectarInstagramCard.tsx:84-90`).
- **[5] Lista de fuentes de lead** en tres copias.

**Abiertos desde el 21-ago, ahora en el tercer informe del auditor.** Ya no son hallazgos: **son decisiones que nadie ha tomado.**
- La casilla de Espacio de Agencia (arriba): ya ha fallado en producción.
- `CopiarEquipoModal.tsx:90-96` anuncia "N personas copiadas" antes de guardar.
- `ClientsPage.tsx:89` cuenta el espacio de agencia en la cabecera.
- Dirección ve botones de edición que la base le rechaza (`useClientMode.ts:17`, `BrainNav.tsx:103`).

**Abiertos de Codex (7-oct), sin cambios:** `setup_all.sql:212` desactiva RLS; `supabase/README.md:17` manda aplicar `002_disable_rls_dev.sql`; `teamMemberToRow` no escribe `departamentos`; cualquier editor puede cambiar `cash_collected`.

**❌ sin cambios:** R-29 (Paralelo con la sesión de la founder) y R-32 (interruptores de Configuración).

**Higiene del repo (no es código):** siguen sin commitear `.codex/`, `AGENTS.md`, `scripts/codex-audit.sh` y tres informes sueltos. El 14-dic se anotó como "pendiente sin decidir".

---

## Salud del sistema

**✅ que siguen cumpliéndose:** R-13 y R-14 en `updateClient`: si falla, avisa y revierte (`useClientStore.ts:107-116`). R-19 y R-22: `/v1/leads` y la base coinciden en campos y fuentes.

**⚠️ comprobadas hoy:** ninguna, porque no hubo código nuevo que lo permitiera.

**Empeoró:** el riesgo de la casilla de agencia (R-31) pasó de escenario hipotético (21-ago) a dos incidentes reales con el mismo cliente.

---

## Regla nueva propuesta

**R-56: un dato que se corrige a mano dos veces es un bug de código, no de datos.** Si alguien tiene que entrar a Supabase a arreglar el mismo campo una segunda vez, la segunda corrección no se cierra sin encontrar qué lo escribió. Hoy la entrada del Historial dice literalmente "no se investigó cómo volvió a marcarse". Se comprueba buscando en el Historial correcciones manuales del mismo campo y viendo si cada una nombra la causa.
