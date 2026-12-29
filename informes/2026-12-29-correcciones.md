# Correcciones — 29 de diciembre de 2026

Primer día con la regla del 28-dic: nada entra a `main` sin la aprobación de Marisol. Los tres arreglos van en un solo PR, rama `corrector/2026-12-29-pendientes`, un commit cada uno.

## En PR (esperan aprobación)

- `64d4e6e`: **[4 · 28-dic] `GET /api/v1/content?hasta=AAAA-MM-DD` ya incluye las piezas de ese día.** `desde`/`hasta` con solo día se leen en hora de Bogotá (inicio y final del día), igual que la fecha con que se guardan. Solo cambia el esquema de contenido. Tareas y reuniones no cambian. Prueba nueva en `test:api`: fallaba (3 casos) y ahora pasa. **Riesgo:** bajo. El clasificador lo marca SENSIBLE porque toca `api/v1/_lib/esquemas.ts`, que también define permisos de la API, pero el cambio no toca permisos.
- `e9451f3`: **[4 · 21-ago] "Copiar equipo" espera a que la base guarde antes de decir "copiadas".** Cuenta solo las altas que de verdad entraron, nombra las que fallaron y, si no entró ninguna, no cierra el modal. `add()` del store de equipo ahora devuelve si se guardó. El otro uso (`TeamMembersPanel`) sigue igual. **Riesgo:** bajo. No tiene prueba automática porque el repo no tiene pruebas de componentes.
- `55f1ea1`: **[5 · 21-ago] La cabecera de Clientes cuenta los mismos cerebros que muestra la rejilla.** Ya no suma el espacio de agencia. **Riesgo:** mínimo.

Verificación: tsc (app + API), eslint con 0 errores (69 avisos, los mismos de antes), los 13 scripts `test:*` y build.

## Descartados

Ninguno.

## No tocado (son decisión de Marisol o falta un caso concreto)

- Casilla "Espacio de Agencia" (`ProfileModule.tsx:52-70`): falta decidir si se bloquea marcar un segundo.
- Finanzas sin policy de la dueña (`065`), `cash_collected` editable por cualquier editor: son migraciones y permisos.
- Botón para reconectar Instagram y `connected_by`: es una feature.
- Programas y embudos sin pausar, archivar ni borrar. Fuentes de lead repetidas en tres sitios.
- R-29 (Paralelo usa la sesión de la founder) y R-32 (interruptores de Configuración que no hacen nada).
- La carpeta principal sigue desalineada con GitHub: 5 commits adelante y 18 atrás, con los informes del 23 al 29-dic sin subir.
