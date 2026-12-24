# Supabase — Sales Brain OS

Setup de backend con Supabase. Por defecto la app corre en **modo LOCAL** (seed en memoria). Para activar persistencia remota seguir los pasos abajo.

## 1. Crear proyecto

1. https://supabase.com/dashboard → **New project**
2. Nombre: `project360`, región cercana a ti, password fuerte (guardarlo).
3. Esperar ~2 min a que aprovisione.

## 2. Aplicar migraciones (en orden)

Abre el **SQL Editor** del proyecto y ejecuta, en orden:

1. **`schema.sql`** — schema base: tablas + índices + RLS habilitado + policies.
2. **Todas** las migraciones de `migrations/`, en orden de nombre, **sin saltarte ninguna y sin parar a la mitad**.

⚠️ `migrations/002_disable_rls_dev.sql` es histórica: apaga RLS y la `004_enable_rls_policies.sql` lo vuelve a encender. Nunca dejes un entorno entre la 002 y la 004: sin RLS, cualquier sesión lee los datos de todas las agencias.

⚠️ No uses `setup_all.sql` para un entorno real: es el esquema de los inicios y está obsoleto.

## 3. Configurar `.env.local`

En **Settings → API** del proyecto Supabase copia:

- **Project URL** → `VITE_SUPABASE_URL`
- **anon public key** → `VITE_SUPABASE_ANON_KEY`

Crea `.env.local` en la raíz del proyecto (ya está en `.gitignore`):

```bash
VITE_SUPABASE_URL=https://xxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
```

## 4. Verificar

```bash
npm run dev
```

Debes ver en la consola del browser:

```
[bootstrap] Hidratado desde Supabase: 3 clientes, 9 tareas, 4 reuniones.
```

Ir a `/settings` → sección "Backend & datos" debe mostrar el badge verde **"Supabase remoto"**.

## Producción

La app ya usa Supabase Auth y RLS en todas las tablas (R-07: la privacidad se aplica en la base). Antes de tocar un entorno real:

1. Comprueba que RLS está encendido en las tablas que toca la API (`verificacion_seguridad_api.sql`, bloque 1).
2. No corras `003_seed_data.sql` con datos reales: inserta clientes demo.
