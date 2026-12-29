#!/usr/bin/env bash
# Prueba las REGLAS de la migración 077 con datos, en un Postgres desechable con
# el esquema real (el que baja probar_migracion.sh). No toca producción.
#   bash pruebas/contenido-video-sql.sh
set -uo pipefail
export PATH="/usr/local/bin:$PATH"
C=p360_video_reglas
ESQUEMA="${TMPDIR:-/tmp}/p360_schema_real.sql"
[ -f "$ESQUEMA" ] || { echo "❌ Falta el esquema: corre antes bash pruebas/probar_migracion.sh supabase/migrations/077_contenido_video_aprobacion.sql"; exit 1; }
docker rm -f "$C" > /dev/null 2>&1
docker run -d --name "$C" -e POSTGRES_PASSWORD=test postgres:17-alpine > /dev/null
for _ in $(seq 1 30); do docker exec "$C" pg_isready -U postgres > /dev/null 2>&1 && break; sleep 2; done
docker exec -i "$C" psql -U postgres -q > /dev/null 2>&1 <<'SQL'
do $$ begin create role anon;           exception when duplicate_object then null; end $$;
do $$ begin create role authenticated;  exception when duplicate_object then null; end $$;
do $$ begin create role service_role;   exception when duplicate_object then null; end $$;
do $$ begin create role supabase_admin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticator;  exception when duplicate_object then null; end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('prueba.uid', true), '')::uuid $$;
SQL
docker exec -i "$C" psql -U postgres -q < "$ESQUEMA" > /dev/null 2>&1
docker exec -i "$C" psql -U postgres -q -v ON_ERROR_STOP=1 2>/dev/null < supabase/migrations/077_contenido_video_aprobacion.sql || { echo "❌ la 077 no aplicó"; docker rm -f "$C" >/dev/null; exit 1; }
SALIDA=$(docker exec -i "$C" psql -U postgres -q -tA -v ON_ERROR_STOP=1 < pruebas/contenido-video-reglas.sql 2>&1)
docker rm -f "$C" > /dev/null 2>&1
echo "$SALIDA" | grep -E "^(✅|❌)"
echo "$SALIDA" | grep -iE "ERROR" | head -3
if echo "$SALIDA" | grep -q "❌\|ERROR"; then echo "🔴 FALLARON"; exit 1; fi
echo "🟢 $(echo "$SALIDA" | grep -c '^✅') reglas comprobadas"
