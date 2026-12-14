# Bug en producción: "Nuevo cliente" falla en silencio para cuentas de equipo

**Fecha:** 2026-12-07
**Detectado por:** Claude (terminal Project360), al intentar crear el cliente "Alejo Luengas Racing (US)"
**Gravedad:** Alta — la app aparenta éxito (animación "Cerebro activando...", redirección a la página del cliente) cuando en realidad no guardó nada

## Qué pasó

Se completó el wizard de 8 pasos de "Activación de Cerebro" (`/onboarding`) desde el navegador conectado con la cuenta **Correa0923** (cuenta de equipo, no dueña de agencia). Al terminar:

1. La UI mostró la animación de éxito completa: "Procesando ADN del negocio" → "Sintetizando buyer personas" → "Construyendo oferta irresistible" → "Analizando brechas vs metas" → "Activando neuronas del cerebro" (todas marcadas ✓).
2. Se mostró la pantalla final "¿Qué tipo de proyecto vas a gestionar?" con el nombre correcto del cliente ("Alejo Luengas Racing (US)") en el encabezado.
3. Al elegir "Omitir por ahora", la app redirigió a `/client/2b5ee9d2-d771-4693-9c2e-9ce1683d9d8b/planning` — una URL con un ID de cliente aparentemente válido.

Todo esto ocurrió **sin ningún error visible, toast o aviso**.

## La verificación

Navegar de nuevo a esa URL (`/profile`, `/ventas`, `/planning`) — tanto desde la sesión de Correa0923 como desde la sesión de la dueña de agencia (Pmmarisolochoa) — redirige silenciosamente a `/dashboard`. El cliente no aparece en `/clientes`, ni buscándolo por nombre ("Racing"), ni en el contador de clientes totales.

**Confirmado directamente contra la base de datos** (consulta REST a Supabase con el token de sesión de la dueña, tabla `clients`, filtrando por el ID generado): **cero resultados**. La tabla solo tiene los 5 clientes de siempre (Project360, Alejo Luengas, David Guerrero, Andrea Torres, Ikigai Agencia), todos con el mismo `agency_id` (`8b12a05a-177c-45c3-8269-4b2d38c78f0d`). El registro del cliente nuevo **nunca se escribió**.

## Causa más probable

La cuenta de equipo (Correa0923) probablemente no tiene policy de **INSERT** sobre la tabla `clients` en Supabase (solo la dueña de agencia puede dar de alta clientes). El wizard de onboarding:
- No verifica el resultado real de la escritura a la base antes de avanzar a la pantalla de éxito.
- Construye la URL de redirección (`/client/<id>/...`) a partir de un ID generado en el cliente (frontend) **antes** de confirmar que el INSERT se completó.
- No muestra ningún mensaje de error cuando el INSERT falla (ni `console.warn`, a diferencia de otras rutas de escritura que sí lo hacen desde la corrección de agosto).

Esto es el mismo patrón de fondo ya documentado el **10-ago-2026**: *"un miembro NUNCA pudo crear tareas — tenía SELECT y UPDATE, ningún INSERT"*. Aquí el síntoma es peor porque el flujo de onboarding **no tiene ningún `onWriteError`** (la regla establecida el 01-ago: *"toda escritura optimista avisa al fallar"*) — este flujo entero quedó fuera de esa regla.

## Impacto

- **Pérdida de tiempo de la founder/equipo**: se puede completar un wizard de 8 pasos (con información real del cliente) y descubrir recién al final, por cuenta propia, que no sirvió de nada.
- **Riesgo de duplicar trabajo sin saberlo**: si no se verifica contra la base, alguien podría pensar que el cliente está creado y empezar a planear sobre él (agendar reuniones, prometerle acceso al cliente) cuando en realidad no existe.
- Posiblemente afecta a **cualquier acción de escritura iniciada por una cuenta de equipo que no tenga el permiso correspondiente**, no solo "Nuevo cliente" — no se auditaron las demás en esta sesión.

## Qué NO se tocó

No se modificaron policies de RLS ni el código del wizard de onboarding en esta sesión — solo se diagnosticó vía consulta de solo lectura a la tabla `clients`.

## Pendiente recomendado

1. **Arreglo inmediato de UX**: que "Nuevo cliente" / el wizard de onboarding verifique la respuesta real del INSERT antes de mostrar la animación de éxito y la redirección — si falla, mostrar el error explícito (ej. "No tienes permiso para crear clientes, pídele a la dueña de agencia que lo haga").
2. **Confirmar permisos por rol**: decidir si los miembros de equipo (rol `editor`/`viewer`) deberían poder crear clientes nuevos o si eso es exclusivo de la dueña — y que la policy de Supabase y el guard del frontend coincidan explícitamente (hoy el frontend no sabe que no puede, hasta que falla en silencio).
3. **Revisar si otras rutas del wizard de onboarding comparten el mismo hueco** (sin `onWriteError`), ya que ese flujo es relativamente nuevo y no pasó por la auditoría de escrituras optimistas de agosto.
4. **Reintentar la creación de "Alejo Luengas Racing (US)"** desde la cuenta de dueña de agencia, que sí tiene permiso de escritura confirmado contra esta misma base.
