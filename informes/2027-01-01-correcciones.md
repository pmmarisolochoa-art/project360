# Correcciones — 1 de enero de 2027

Corrector diario. Va en la rama `corrector/2027-01-01-finanzas-agencia`, en un PR que espera la aprobación de Marisol. Nada se subió a `main`, nada se desplegó y **la migración no se aplicó en la base**.

**Clasificador: SENSIBLE** (migración nueva que toca RLS; `package.json` por las pruebas nuevas; el "borra" es el `drop policy if exists` previo al `create`, no borra datos).

## En PR

- **`089db8a` — [1 del 17-dic, décimo informe] Finanzas: la dueña tiene su policy.** Migración nueva `078_finanzas_mensual_duena.sql` con `finanzas_mensual_via_client` (`for all`, `to authenticated`, `owner_id = auth.uid()`), calcada de `leads` y `content_piece_metrics`. No toca miembros ni dirección. Prueba `pruebas/politicas-duena.mjs` (en `test:api`): sin la 078 falla (`finanzas_mensual` sin policy de la dueña), con ella pasa 3/3.
  **Riesgo:** si en producción ya hay una policy de la dueña creada a mano **con otro nombre**, quedarían dos que se suman (R-08). Antes de aplicar, correr `select policyname, cmd, qual from pg_policies where tablename = 'finanzas_mensual';`.
- **`c9e092e` — [3 del 18-dic] Casilla "Espacio de Agencia".** Si otro cliente ya es el espacio, en su lugar sale "El Espacio de Agencia es X. Solo puede haber uno". Marcar pide confirmación; desmarcar sigue con un clic. El texto ya no promete una sección "Agencia" del menú que no existe. Regla en `src/utils/espacioAgencia.ts`; prueba `pruebas/espacio-agencia.mjs` (en `test:texto`), 6/6. La prueba es nueva junto con la función, así que no hay "antes" que falle.
  **Riesgo:** bajo. Si hoy hay dos clientes marcados por error, los dos muestran la casilla para desmarcar.

Verificado: `tsc -b`, `tsc -p tsconfig.api.json`, eslint (0 errores), los 13 scripts `test:*` y `npm run build`.

## Descartado / no tocado

- **Reconectar Instagram y `connected_by`:** la rama `corrector/2026-12-31-instagram-ventas` (worktree `p360-corrector-1231`) tiene un commit sin subir (`f0fc010`, borrar un campo del lead) y cambios sin commitear en `ConectarInstagramCard.tsx`. Es trabajo de otra sesión a medias: no lo toqué para no chocar.
- **`teamMemberToRow` sin `departamentos`:** ya revisado el 27-dic, sin escenario concreto.
- Lo que ya espera en PR #3 y #4 (hasta último día, Copiar equipo, conteo de Clientes, Publicar ahora, guía de Supabase).

## Sigue abierto

Programas y embudos sin pausar/archivar/borrar · fuentes de lead repetidas en tres sitios · enlace de Instagram perdido si falla `permalink` · red `.select('id')` en los `update`.

## Para la founder

- ¿Dirección ve dinero? (ventas, finanzas, `cash_collected`) — define `leads_client_update` y lo de Codex.
- R-29 (Paralelo con tu sesión) y R-32 (interruptores de Configuración que no hacen nada).
- La carpeta principal sigue desalineada con GitHub (informes del 23 al 31-dic sin subir, historial que va a chocar).
- La rama del 31-dic quedó a medias sin PR: retomarla o descartarla.
