# Correcciones — 2 de enero de 2027

Respuesta a lo abierto en `informes/2027-01-02-auditoria.md` (y 31-dic, 30-dic). Rama `corrector/2027-01-02-equipo-leads`. Clasificador: **SENSIBLE** (toca `api/v1/_lib/esquemas.ts` y `package.json`).

No repetí lo que ya espera aprobación: PR #3 (último día en la API, Copiar equipo, conteo de Clientes), PR #4 ("Publicar ahora" + guía de Supabase sin apagar RLS) y PR #5 (Finanzas de la dueña + casilla de Espacio de Agencia).

---

## En PR

**1. `3d1b5b0` — Los departamentos de una persona se guardan** (Codex 7-oct, abierto desde el 17-dic).
- Qué: `teamMemberToRow` (`src/services/repositories.ts`) no escribía `departamentos`, aunque `rowToTeamMember` sí lo lee. Crear o editar a alguien por `TeamMembersRepo` dejaba la columna en `[]` o sin tocar.
- Hoy el alta con acceso pasa por `api/invitar-miembro.ts`, que sí lo guarda; el hueco estaba en el otro camino (alta desde el panel, Copiar equipo, ediciones).
- Prueba: `pruebas/equipo-departamentos.mjs` (en `test:sesion`). Con el código anterior fallan 3 de 4 casos; con el nuevo pasan 4/4.
- Riesgo: bajo. Sin departamentos se manda `[]`, que es el default de la columna. Editar otro campo no toca los departamentos.

**2. `test(leads)` — Prueba que compara las tres listas de fuentes de lead** (hallazgo [5] del 17-dic, R-55 propuesta).
- Qué: `pruebas/listas-fuentes-lead.mjs` (en `test:api`) lee el CHECK de la última migración que lo define (hoy la 059), `FUENTES_LEAD` de la API y `LEAD_SOURCES` + etiquetas de la app, y falla si difieren. El comentario de `esquemas.ts` que decía "se declara aquí una sola vez" ahora dice la verdad.
- Prueba: hoy las tres coinciden (9 fuentes), así que pasa. La comprobé quitando a mano `whatsapp` y `dm` de la API (el estado de los 73 días) y falla con el mensaje correcto. Después lo dejé como estaba.
- Riesgo: ninguno en la app; solo agrega una prueba y cambia un comentario.

Verificación de los dos: `tsc -b`, `tsc -p tsconfig.api.json`, eslint (0 errores, 71 avisos como antes), los 13 scripts `test:*` y `npm run build`, todo verde.

## Descartado

Nada.

## No tocado a propósito

- **Reconectar Instagram / `connected_by`:** la carpeta `p360-corrector-1231` tiene cambios sin commitear en `ConectarInstagramCard.tsx` de otra sesión. No lo toqué para no chocar.
- **`cash_collected` editable por cualquier editor** (`060_leads_acceso_miembro.sql:20-23`): es decidir quién puede cambiar plata cobrada y necesita migración. Es de Marisol.
