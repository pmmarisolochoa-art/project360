# Correcciones — 30 de diciembre de 2026

Dos arreglos en un solo PR, rama `corrector/2026-12-30-aprobacion`, un commit cada uno. Nada entra a `main` sin la aprobación de Marisol.

## En PR (esperan aprobación)

- `3a65951`: **[3 · 30-dic] "Publicar ahora" exige la aprobación de la dueña, igual que el publicador automático.** Antes bastaba con que la pieza estuviera en la columna "Aprobado" o "Programado", aunque su aprobación siguiera pendiente o rechazada, y cualquier editor del cliente podía sacarla al Instagram real. Ahora hay una sola regla, `piezaPublicable()` en `src/utils/contentAprobacion.ts`: solo `approval = 'approved'`. La usan el servidor (`api/meta/instagram.ts`) y el panel (`ContentPublicacionPanel.tsx`). Prueba nueva en `test:api` (6 casos): fallaba antes y ahora pasa. **Riesgo:** bajo. Una pieza vieja que se aprobó solo arrastrándola de columna ya no se publica con un clic: hay que aprobarla primero en "Videos por aprobar".
- `3190362`: **[Codex 7-oct] La guía de Supabase y `setup_all.sql` ya no apagan RLS.** Es el commit que preparó el corrector del 24-dic y nunca llegó a GitHub ni a un PR. Lo traje igual, sin cambios. Solo toca documentación y un script de instalación que la app no corre. **Riesgo:** mínimo.

Verificación: tsc (app + API), eslint con 0 errores (71 avisos, los mismos de `main`), los 13 scripts `test:*` y build. Clasificador: **NORMAL**.

## Descartados

- `teamMemberToRow` sin `departamentos` (Codex 7-oct): no lo toqué. Los departamentos se guardan por otro camino (`TeamMembersPanel`), y sin el informe de Codex en `main` no tengo un escenario concreto de qué se pierde.

## No tocado (son decisión de Marisol o falta un caso concreto)

- Antes de aprobar el PR, contar en la base las piezas con `status='approved' and approval<>'approved' and ig_media_id is null`: son las que dejarían de publicarse con un clic.
- Mismo de días anteriores: casilla "Espacio de Agencia", Finanzas sin policy de la dueña (`065`), `cash_collected` editable, botón para reconectar Instagram y `connected_by`, programas y embudos sin pausar/archivar, fuentes de lead repetidas, R-29, R-32 y R-62 (que la regla "puede salir" viva en la base).
- PR del 29-dic (#3) sigue esperando aprobación.
