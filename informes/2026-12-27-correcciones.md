# Correcciones — 27 de diciembre de 2026

Esta es la sección "Corrector" de `informes/2026-12-27-auditoria.md`. Ese informe, y los del 23, 25 y 26-dic, siguen solo en la carpeta principal, sin subir. Por eso va en un archivo aparte, como el 23-dic: si se agregara aquí el mismo informe, chocaría al traer los cambios de GitHub a la carpeta principal.

## Corrector

**Publicado (NORMAL según el clasificador, despliegue en Vercel: success):**
- `08f4dcc`: **[3 · latente, del 25-dic] La Agenda global y el Dashboard abren las reuniones en solo lectura para Dirección.** `AgendaPage.tsx` y `DashboardMacro.tsx` pasan `readOnly={role === 'direccion'}` al `MeetingDrawer`. Además, la Agenda esconde "Traer de Paralelo" para Dirección, igual que Tareas global (`7f60404`). Solo afecta a Dirección: los miembros editores siguen igual (no se usó `!administra(role)`). Se verificó con tsc, eslint (0 errores), los 13 scripts `test:*` y build. No tiene prueba automática: es una prop de React y el repo no tiene pruebas de componentes. Sin sesión no se puede comprobar en producción. Solo se confirmó que `/agenda` responde 200.

**En PR:** ninguno. **Descartados:** ninguno.

**Revisado y no tocado:** `teamMemberToRow` sin `departamentos` (Codex 7-oct). Los departamentos se guardan al invitar, en el servidor (`inviteMember`, `TeamMembersPanel.tsx:357-368`), y deciden qué ve cada miembro. No hay un caso concreto donde se pierda algo, y cambiarlo toca permisos. Necesita que el auditor diga qué pantalla falla.

**Sigue abierto:** la red de seguridad `.select('id')` en los `update` (23-dic) · el enlace de Instagram que se pierde si falla `permalink` · botón para reconectar Instagram · la rama `corrector/2026-12-24-departamentos` (commit `d4662da`, sobre `setup_all.sql`/RLS) quedó local y nunca se subió. Tiene además cambios sin commitear en `instagram.ts`.

**Para la founder:** los informes de auditoría del 23 al 27-dic no están en GitHub. Hay que commitear lo pendiente en la carpeta principal, traer lo de GitHub y subir.
