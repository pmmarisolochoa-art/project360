/**
 * R-55 (propuesta del auditor, 17-dic): la lista de fuentes de lead vive en
 * tres sitios que no pueden ser un solo archivo — el CHECK de la base, el
 * esquema de la API y el tipo de la app. Esta prueba falla si difieren.
 *
 * Por qué: la 059 (4-oct) añadió `whatsapp` y `dm` a la base y a la app, pero
 * la API los siguió rechazando con 400 durante 73 días.
 *
 * La base se lee de la ÚLTIMA migración que redefine `leads_fuente_check`.
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readdir, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const raiz = resolve(import.meta.dirname, '..');
const dir = await mkdtemp(join(tmpdir(), 'p360-fuentes-'));

try {
  // 1. Base: última migración que toca el CHECK.
  const carpeta = join(raiz, 'supabase/migrations');
  const archivos = (await readdir(carpeta)).filter((f) => f.endsWith('.sql')).sort();
  let base = null;
  let deDonde = null;
  for (const f of archivos) {
    const sql = await readFile(join(carpeta, f), 'utf8');
    const m = sql.match(/leads_fuente_check\s+check\s*\(\s*fuente\s+in\s*\(([^)]*)\)/i);
    if (m) { base = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]); deDonde = f; }
  }
  assert.ok(base, 'no se encontró ninguna migración con leads_fuente_check');

  // 2. API y 3. app: se compilan los módulos reales.
  await build({
    entryPoints: { api: join(raiz, 'api/v1/_lib/esquemas.ts'), app: join(raiz, 'src/types/lead.ts') },
    outdir: dir, outExtension: { '.js': '.mjs' },
    bundle: true, format: 'esm', platform: 'node', logLevel: 'error',
  });
  const { FUENTES_LEAD } = await import(pathToFileURL(join(dir, 'api.mjs')).href);
  const { LEAD_SOURCES, LEAD_SOURCE_LABELS } = await import(pathToFileURL(join(dir, 'app.mjs')).href);

  const orden = (xs) => [...xs].sort();
  assert.deepEqual(orden(FUENTES_LEAD), orden(base), `la API (esquemas.ts) no coincide con la base (${deDonde})`);
  assert.deepEqual(orden(LEAD_SOURCES), orden(base), `la app (types/lead.ts) no coincide con la base (${deDonde})`);
  assert.deepEqual(orden(Object.keys(LEAD_SOURCE_LABELS)), orden(base), 'falta o sobra una etiqueta en LEAD_SOURCE_LABELS');

  console.log(`listas-fuentes-lead: base (${deDonde}), API y app coinciden — ${base.length} fuentes`);
} finally {
  await rm(dir, { recursive: true, force: true });
}
