/**
 * Toda tabla de datos del cliente tiene una policy de la dueña (owner_id = auth.uid()).
 * Auditoría 17-dic-2026 [1]: finanzas_mensual nació solo con policies de miembros
 * y la dueña veía Finanzas vacío. Prueba estática: lee supabase/migrations/.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../supabase/migrations');
const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');

// Tablas con client_id que la dueña debe poder leer y escribir.
const TABLAS = ['leads', 'finanzas_mensual', 'content_piece_metrics'];
let fallos = 0;
for (const t of TABLAS) {
  const re = new RegExp(`create policy\\s+"[^"]+"\\s+on public\\.${t}\\b[\\s\\S]*?;`, 'gi');
  const policies = sql.match(re) ?? [];
  const deDuena = policies.some((p) => /owner_id\s*=\s*auth\.uid\(\)/i.test(p) && /for all/i.test(p));
  if (deDuena) console.log(`  ✓ ${t}: tiene policy de la dueña`);
  else { console.log(`  ✗ ${t}: NO tiene policy de la dueña (owner_id = auth.uid(), for all)`); fallos++; }
}
if (fallos) { console.error(`\n${fallos} tabla(s) sin policy de la dueña`); process.exit(1); }
console.log(`\npoliticas-duena: ${TABLAS.length}/${TABLAS.length} ok`);
