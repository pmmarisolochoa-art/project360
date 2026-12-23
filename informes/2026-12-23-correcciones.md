# Correcciones — 23 de diciembre de 2026

Respuesta a los hallazgos [1] y [2] de `informes/2026-12-23-auditoria.md` (ese informe sigue solo en la carpeta principal, sin subir: el corrector no lo sube porque el clasificador lo marca sensible por una cita de SQL que trae).


**Publicado (NORMAL según el clasificador):**
- `7f60404` — **[1] Tareas global en solo lectura para Dirección.** `AllTasksPage.tsx` pasa `readOnly` cuando el rol es `direccion`: sin arrastre, sin "Nueva tarea", sin borrar y modal solo de lectura. También se oculta "Traer de Paralelo", que crea tareas. La red de seguridad en `repositories.ts` (`.select('id')` + error si vuelve vacío) **no se hizo**: toca el guardado de todas las tareas de todos los usuarios y el informe pide probarla caso por caso. Sin prueba automática: es una prop de React y el repo no tiene pruebas de componentes.
- `5d2d38f` — **[2] Instagram: un fallo después de publicar ya no pide publicar otra vez.** Cuando `media_publish` responde, se guarda primero `ig_media_id` + `status = published` en un update propio. El enlace (`permalink`) se pide después: si falla, la pieza queda publicada **sin enlace**, sin "No se publicó", y el reintento lo frena la reserva. Caso 9 nuevo en `pruebas/reserva-publicacion.mjs`: con el código viejo da 4 fallidas (2 `media_publish` = post duplicado); con el nuevo, 22/22.

**En PR:** ninguno. **Descartados:** ninguno.


**Queda abierto:** si falla la lectura del enlace, la pieza queda sin `permalink` y la sincronización actual no lo completa (solo importa piezas nuevas). Se ve publicada, pero sin el botón "Ver en Instagram".

**Para la founder:** el informe del 23-dic no está en GitHub. Si quieres que quede en el historial, súbelo desde la carpeta principal (`git add informes/2026-12-23-auditoria.md`). La sección "Corrector" de ese informe es este archivo.
