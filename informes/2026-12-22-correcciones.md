# Correcciones — 22 de diciembre de 2026

Respuesta a los hallazgos [1] y [2] de `informes/2026-12-22-auditoria.md`.

---

## ✅ Ya corregido en producción

**[1] Los arreglos del 21-dic ya están en producción.** Cuando revisé, el commit `344da2c` ya estaba subido a GitHub (subió junto con el informe de la auditoría, `4d0d12d`). Vercel desplegó esa versión y salió en verde. O sea que hoy, en la app en vivo:
- un miembro de solo lectura o de Dirección ya **no** puede publicar en el Instagram del cliente;
- el botón "Nuevo enlace" ya no cancela publicaciones programadas.

**[2] Se acabó el doble post** (con tu OK del 22-dic; commits `11536ca` y `0bbd4dd`). Lo dejé así:
- **Migración 073 corrida en producción.** Verifiqué que la columna `publicando_desde` existe y que las 53 piezas siguen sin cambios (ninguna reservada).
- **Código subido a `main`.** Vercel lo publicó en verde y el CI pasó. El endpoint del cron responde 401 sin credenciales: está vivo y protegido.
- **Qué hace:** el cron diario de Vercel y el de cada 10 minutos de Supabase coincidían a las 6:00 a. m. (Colombia). Si una pieza vencía entre las 5:50 y las 6:00, las dos corridas la publicaban, y el cliente amanecía con **el mismo post dos veces**. Ahora, antes de publicar, cada corrida "aparta" la pieza (como poner tu nombre en una reserva) y solo una lo consigue. La otra no hace nada. Si alguien pulsa "Publicar" en ese momento, ve "ya se está publicando". Si la publicación falla, la reserva se suelta. Si el proceso se cae, vence sola a los 15 minutos. El cron diario pasó a las **6:05**.
- **Cómo sé que funciona:** una prueba simula dos corridas a la vez. Con el código de antes muestra el doble post; con el nuevo, sale uno solo.
- **Falta verlo con una pieza real:** todavía nadie ha publicado una pieza de verdad de punta a punta desde la app (R-45).

---

## ⏳ Espera una acción tuya

### Correr la migración 072 (el cron dentro del repo) — **todavía no se puede**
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

1. ~~OK para subir `11536ca` y correr la 073~~ → **hecho el 22-dic.**
2. **Crear el secreto en Vault** (ver arriba) para poder correr la 072.
3. **¿Se escribe la regla R-59 en `REGLAS_del_Sistema.md`?** Dice: *"lo que sale hacia afuera y no se puede deshacer se reserva antes de hacerse"*. El código ya la cumple; falta decidir si queda como regla oficial. Siguen pendientes también R-56, R-57 y R-58.
4. **Riesgo que acepté al elegir que la reserva venza a los 15 min:** si una corrida se cae justo en el milisegundo después de publicar y antes de guardar el resultado, a los 15 minutos otra corrida podría publicar de nuevo. Es muy improbable. La otra opción (que la reserva no venza nunca) deja piezas trabadas sin aviso. Si prefieres esa, se cambia.
5. **Higiene del repo:** en la carpeta principal hay **90 líneas sin guardar en git** en `Historial_Decisiones_Project360.md` (y 2 en `CLAUDE.md`). Hoy agregué una entrada nueva al mismo archivo, en esta rama. Cuando se junten, git va a pedir resolver los dos cambios en el mismo lugar del archivo. Conviene guardar (commitear) esas 90 líneas antes de traer estos cambios a la carpeta principal. No las toqué porque no son mías.
