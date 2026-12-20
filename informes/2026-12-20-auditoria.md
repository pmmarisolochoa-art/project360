# Auditoría — 20 de diciembre de 2026

## Resumen

**No hay hallazgos nuevos.** Desde ayer solo entró un commit de código, `ed2665c`, que corrige el botón "Conectar Instagram": ahora el botón y el servidor usan el mismo tipo de login de Meta. Eso cierra, en el código, un punto abierto desde el 17-dic. Sigue sin probarse con un clic real.

---

## Hallazgos nuevos

Ninguno.

---

## Seguimiento

**Revisado hoy: `ed2665c` (callback de Meta), `api/meta/oauth/callback.ts`.**
- **Cerrado en código:** el desajuste entre el botón y el servidor. El botón abre `facebook.com/dialog/oauth` con `config_id` (`ConectarInstagramCard.tsx:73-75`). Antes, el servidor canjeaba el código en `api.instagram.com`, que es otro producto. Ahora lo canjea en `graph.facebook.com` (`callback.ts:69-78`). Los dos caminos ya coinciden. **Todavía no está verificado:** faltan las llaves de Meta en Vercel y nadie lo ha probado con un clic real (R-45).
- **Comprobado que no rompe nada:** ahora la fecha de caducidad del token puede quedar vacía (`callback.ts:107-109`). La columna `token_expires_at` la permite (`068_meta_instagram_connections.sql:13`). El único que la lee es `api/meta/instagram-status.ts:42-50`, y ya devuelve `null` cuando no hay fecha. Ningún otro archivo usa el token por ahora, así que no hay una segunda copia del canje que se haya quedado atrás.
- **Detalle menor, no es un hallazgo:** si quien autoriza tiene varias cuentas de Instagram asignadas, el servidor guarda la primera sin preguntar (`callback.ts:90-92`). Solo queda en el log, nadie recibe aviso. Se ve en la tarjeta verde, que muestra el `@usuario` conectado. Conviene revisarlo cuando se haga la prueba real con un cliente que maneje varias cuentas.

**Abierto desde el 17-dic, sin cambios:**
- **[1] Finanzas sin policy de la dueña en el repo** (`065_finanzas_mensual.sql:42-65`). Se resuelve con una consulta en producción: `select policyname from pg_policies where tablename = 'finanzas_mensual';`
- **[2] "Conectar Instagram": el `state` sigue sin firmar.** Es el id del cliente tal cual (`ConectarInstagramCard.tsx:78`, `callback.ts:43`), y `connected_by` sigue sin guardarse. El commit de ayer no lo tocó.
- **[3] Dirección** lee 4 de 10 módulos. Falta la decisión de la founder: ¿dirección ve dinero?
- **[3] Casilla "Espacio de Agencia"** (`ProfileModule.tsx:52-70`). Ya marcó mal a Alejo Luengas dos veces en producción.
- **[4] Token de Instagram:** la tarjeta se pone verde con solo existir la conexión (`ConectarInstagramCard.tsx:84-90`). No mira si el token caducó y no hay botón para reconectar. Ahora la caducidad puede venir vacía, así que con más razón la tarjeta no puede depender de ella.
- **[4] Programas y embudos** se crean pero no se pueden pausar, archivar ni borrar (informe del 19-dic).
- **[5] Lista de fuentes de lead** repetida en tres sitios.

**Abiertos desde el 21-ago. Este es el quinto informe que los menciona: son decisiones que nadie ha tomado.**
- `CopiarEquipoModal.tsx:90-96` dice "N personas copiadas" antes de guardar.
- `ClientsPage.tsx:89` cuenta el espacio de agencia en la cabecera.
- Dirección ve botones de edición que la base le rechaza (`useClientMode.ts:17`, `BrainNav.tsx:103`).

**Abiertos de Codex (7-oct), sin cambios:** `setup_all.sql:212` desactiva RLS; `supabase/README.md:17` manda aplicar `002_disable_rls_dev.sql`; `teamMemberToRow` no escribe `departamentos`; cualquier editor puede cambiar `cash_collected`.

**❌ sin cambios:** R-29 (Paralelo usa la sesión de la founder) y R-32 (interruptores de Configuración que no hacen nada).

**Higiene del repo:** siguen sin commitear `.codex/`, `AGENTS.md`, `scripts/`, `Datos_Entrada/` (2 archivos), cuatro informes sueltos y cambios de otras terminales en `CLAUDE.md` (+2 líneas) y `Historial_Decisiones_Project360.md` (+28). No los toqué.

---

## Salud del sistema

**✅ que siguen cumpliéndose:** R-14. El callback devuelve un error visible en cada paso que falla: canje, cuenta y guardado (`callback.ts:76-79, 85-88, 119-122`). Nada falla en silencio.

**⚠️ comprobadas hoy:** ninguna regla pasó a ✅. El flujo de Meta sigue pendiente de una prueba real (R-45).

**Empeoró:** nada.

---

## Regla nueva propuesta

Ninguna hoy. Siguen pendientes de decidir R-56 (18-dic) y R-57 (19-dic).
