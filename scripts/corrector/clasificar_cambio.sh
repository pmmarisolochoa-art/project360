#!/bin/bash
#
# Corrector diario de Project360 — ¿este cambio se publica solo o va a PR?
#
# Regla de la founder (22-dic-2026): lo normal se publica solo a producción;
# lo SENSIBLE queda en un PR para ella. Sensible = pagos, permisos/auth,
# borrados y migraciones destructivas.
#
# USO:  bash scripts/corrector/clasificar_cambio.sh [base]   (base = origin/main)
# Imprime NORMAL o SENSIBLE y, si es sensible, por qué. Sale con 0 si es
# NORMAL, 10 si es SENSIBLE, 2 si no hay cambios. La decisión la toma este
# script y no el agente: un agente que decide si su propio cambio es
# "sensible" es juez y parte.

set -uo pipefail
BASE="${1:-origin/main}"
ARCHIVOS="$(git diff --name-only "$BASE"...HEAD)"
[ -z "$ARCHIVOS" ] && { echo "SIN CAMBIOS"; exit 2; }

motivos=()

# 1. Rutas sensibles por sí mismas.
while IFS= read -r f; do
  case "$f" in
    api/*auth*|api/*login*|api/*invitar*|api/*password*|src/services/auth.ts|src/components/auth/*|src/routes/AppRouter.tsx)
      motivos+=("auth/acceso: $f") ;;
    api/meta/_lib/clientAccess.ts|src/hooks/useClientMode.ts|src/config/departments.ts|api/v1/_lib/*)
      motivos+=("permisos: $f") ;;
    api/*stripe*|api/*hotmart*|api/*pago*|api/*cobro*|src/utils/planCuotas.ts|src/utils/finanzas*|src/components/brain/modules/Finanzas*)
      motivos+=("pagos/dinero: $f") ;;
    supabase/migrations/*)
      motivos+=("migración: $f") ;;   # toda migración va a PR: no hay forma segura de deshacerla sola
    .github/*|vercel.json|package.json|package-lock.json|.claude/settings*.json|scripts/corrector/*)
      motivos+=("configuración/despliegue: $f") ;;
  esac
done <<< "$ARCHIVOS"

# 2. Contenido sensible en lo agregado (borrados, RLS, secretos).
AGREGADO="$(git diff "$BASE"...HEAD -U0 | grep '^+' | grep -v '^+++')"
echo "$AGREGADO" | grep -qiE '\.delete\(|drop (table|column|policy|function)|truncate |delete from ' && motivos+=("borra datos o estructura")
echo "$AGREGADO" | grep -qiE 'create policy|alter policy|security definer|service_role|SUPABASE_SERVICE' && motivos+=("toca RLS o la llave de servicio")
echo "$AGREGADO" | grep -qiE '(sk_live|secret|token|password)\s*[:=]\s*["'"'"'][A-Za-z0-9_\-]{12,}' && motivos+=("posible secreto escrito en el código")

# 3. Tamaño: un arreglo "normal" no reescribe medio repo.
LINEAS="$(git diff --shortstat "$BASE"...HEAD | grep -oE '[0-9]+ insertion' | grep -oE '[0-9]+' || echo 0)"
[ "${LINEAS:-0}" -gt 300 ] && motivos+=("cambio grande ($LINEAS líneas nuevas)")

if [ ${#motivos[@]} -eq 0 ]; then
  echo "NORMAL"; exit 0
fi
echo "SENSIBLE"; printf ' - %s\n' "${motivos[@]}"; exit 10
