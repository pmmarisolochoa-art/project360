# Correcciones — 22 de diciembre de 2026

Respuesta a los hallazgos [1] y [2] de `informes/2026-12-22-auditoria.md`.

---

## ✅ Ya corregido en producción

**[1] Los arreglos del 21-dic ya están en producción.** Cuando revisé, el commit `344da2c` ya estaba subido a GitHub (subió junto con el informe de la auditoría, `4d0d12d`). Vercel desplegó esa versión y salió en verde. O sea que hoy, en la app en vivo:
- un miembro de solo lectura o de Dirección ya **no** puede publicar en el Instagram del cliente;
- el botón "Nuevo enlace" ya no cancela publicaciones programadas.

No hizo falta subir nada.

---

## ⏳ Listo, esperando tu OK

### A. Subir el arreglo del doble post (commit `11536ca`)
**Qué arregla:** el cron diario de Vercel y el de cada 10 minutos de Supabase coincidían a las 6:00 a. m. (hora de Colombia). Si una pieza vencía entre las 5:50 y las 6:00, las dos corridas la publicaban, y el cliente amanecía con **el mismo post dos veces**. Lo mismo podía pasar si alguien pulsaba "Publicar" mientras el cron estaba publicando.

**Cómo lo arreglé:** antes de publicar, cada corrida "aparta" la pieza (como poner tu nombre en una reserva). Solo una lo consigue. La otra ve la reserva y no hace nada. Si alguien pulsa "Publicar" en ese momento, ve "ya se está publicando". Si la publicación falla, la reserva se suelta. Si el proceso se cae, la reserva vence sola a los 15 minutos, así que la pieza nunca queda trabada. Además moví el cron diario a las 6:05 para que casi nunca coincida.

**Cómo sé que funciona:** hice una prueba que simula dos corridas a la vez. Con el código de antes, la prueba muestra el doble post. Con el nuevo, sale un solo post. Pasan también el typecheck y todas las demás pruebas.

**Es seguro subirlo antes o después de la migración B:** sin la migración, la app publica igual que hoy (sin la reserva). Con la migración, la reserva se activa.

### B. Correr la migración 073 (columna nueva `publicando_desde`)
Solo agrega una columna vacía a las piezas de contenido. No cambia ningún dato que ya exista. Es lo que activa la reserva del punto A.

### C. Correr la migración 072 (el cron dentro del repo) — **todavía no se puede**
Revisé la base de datos:
- ✅ Hay **un solo** job de cron y se llama `contenido-publicar`, igual que en la 072. Al correrla lo reemplaza. **No quedarían dos jobs.**
- ❌ **El secreto `contenido_cron_secret` no está en Vault.** Si se corre la 072 hoy, falla y avisa (así está hecha, a propósito). El job de ahora sigue funcionando mientras tanto.

**Lo que tienes que hacer tú (el valor del secreto no debe pasar por mí):**
1. En Vercel → Project360 → Settings → Environment Variables, copia el valor de `CONTENIDO_CRON_SECRET`.
2. En Supabase → SQL Editor, corre esto pegando ese valor:
   `select vault.create_secret('PEGA_AQUI_EL_VALOR', 'contenido_cron_secret', 'Header x-contenido-secret del cron de Contenido');`
3. Avísame y corro la 072 y compruebo que el job quedó bien.

---

## 🧭 Decisiones que te tocan

1. **OK para subir `11536ca` y correr la 073** (puntos A y B). Mi recomendación: las dos hoy.
2. **Crear el secreto en Vault** (punto C) para poder correr la 072.
3. **¿Se escribe la regla R-59 en `REGLAS_del_Sistema.md`?** Dice: *"lo que sale hacia afuera y no se puede deshacer se reserva antes de hacerse"*. El código ya la cumple; falta decidir si queda como regla oficial. Siguen pendientes también R-56, R-57 y R-58.
4. **Riesgo que acepté al elegir que la reserva venza a los 15 min:** si una corrida se cae justo en el milisegundo después de publicar y antes de guardar el resultado, a los 15 minutos otra corrida podría publicar de nuevo. Es muy improbable. La otra opción (que la reserva no venza nunca) deja piezas trabadas sin aviso. Si prefieres esa, se cambia.
5. **Higiene del repo:** en la carpeta principal hay **90 líneas sin guardar en git** en `Historial_Decisiones_Project360.md` (y 2 en `CLAUDE.md`). Hoy agregué una entrada nueva al mismo archivo, en esta rama. Cuando se junten, git va a pedir resolver los dos cambios en el mismo lugar del archivo. Conviene guardar (commitear) esas 90 líneas antes de traer estos cambios a la carpeta principal. No las toqué porque no son mías.
