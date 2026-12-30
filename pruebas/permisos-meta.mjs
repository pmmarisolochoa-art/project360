/**
 * Permisos de los endpoints de Meta (auditoría 21-dic-2026, hallazgo [2]).
 *
 * `callerCanAccessClient` = puede VER (Dirección incluida).
 * `callerCanEditClient`   = puede ESCRIBIR / publicar (dueña o editor; ni viewer
 *                            ni Dirección por ser Dirección).
 * Se prueba el código real (esbuild) contra una base falsa en memoria.
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const aqui = dirname(fileURLToPath(import.meta.url));
const out = join(aqui, '.build', 'clientAccess.mjs');
await build({ entryPoints: [join(aqui, '../api/meta/_lib/clientAccess.ts')], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'error' });
const { callerCanAccessClient, callerCanEditClient } = await import(pathToFileURL(out).href + '?t=' + Date.now());

const DB = {
  clients: [
    { id: 'C1', agency_id: 'A1', visible_direccion: true },
    { id: 'C2', agency_id: 'A1', visible_direccion: true },
    { id: 'CP', agency_id: 'A1', visible_direccion: false }, // p. ej. la Marca Personal: no es de Ikigai
    { id: 'CX', agency_id: 'A2', visible_direccion: true },
  ],
  agencies: [{ id: 'A1', owner_id: 'duena' }, { id: 'A2', owner_id: 'otra' }],
  team_members: [
    { id: 1, user_id: 'editor', client_id: 'C1', access_level: 'editor', es_direccion: false },
    { id: 2, user_id: 'viewer', client_id: 'C1', access_level: 'viewer', es_direccion: false },
    { id: 3, user_id: 'direccion', client_id: 'C2', access_level: 'viewer', es_direccion: true },
  ],
};
const admin = {
  from(tabla) {
    const f = [];
    const q = {
      select: () => q,
      eq: (c, v) => { f.push((r) => r[c] === v); return q; },
      in: (c, vs) => { f.push((r) => vs.includes(r[c])); return q; },
      limit: () => q,
      _rows: () => DB[tabla].filter((r) => f.every((fn) => fn(r))),
      maybeSingle: async () => ({ data: q._rows()[0] ?? null, error: null }),
      then: (res) => Promise.resolve({ data: q._rows(), error: null }).then(res),
    };
    return q;
  },
};

const casos = [
  ['dueña ve C1', callerCanAccessClient, 'duena', 'C1', true],
  ['dueña publica en C1', callerCanEditClient, 'duena', 'C1', true],
  ['editor publica en C1', callerCanEditClient, 'editor', 'C1', true],
  ['editor NO publica en C2 (no asignado)', callerCanEditClient, 'editor', 'C2', false],
  ['viewer ve C1', callerCanAccessClient, 'viewer', 'C1', true],
  ['viewer NO publica en C1', callerCanEditClient, 'viewer', 'C1', false],
  ['Dirección ve C1 (misma agencia)', callerCanAccessClient, 'direccion', 'C1', true],
  ['Dirección NO publica en C1', callerCanEditClient, 'direccion', 'C1', false],
  ['Dirección NO publica en C2 (asignada como viewer)', callerCanEditClient, 'direccion', 'C2', false],
  ['Dirección NO ve otra agencia', callerCanAccessClient, 'direccion', 'CX', false],
  ['Dirección NO ve un cliente fuera de Ikigai (misma agencia)', callerCanAccessClient, 'direccion', 'CP', false],
  ['dueña SÍ ve el cliente fuera de Ikigai', callerCanAccessClient, 'duena', 'CP', true],
  ['dueña NO publica en otra agencia', callerCanEditClient, 'duena', 'CX', false],
  ['cliente inexistente', callerCanEditClient, 'duena', 'NO', false],
];
let ok = 0;
for (const [nombre, fn, u, c, esperado] of casos) {
  const r = await fn(admin, u, c);
  console.log(`${r === esperado ? '✅' : '❌'} ${nombre}`);
  if (r === esperado) ok++;
}
console.log(ok === casos.length ? `🟢 ${ok}/${casos.length} PASARON` : `🔴 ${casos.length - ok} FALLARON`);
if (ok !== casos.length) process.exit(1);

// ── Regla única de estados por aprobación (hallazgo [3]) ──
const out2 = join(aqui, '.build', 'contentAprobacion.mjs');
await build({ entryPoints: [join(aqui, '../src/utils/contentAprobacion.ts')], bundle: true, format: 'esm', platform: 'neutral', outfile: out2, logLevel: 'error' });
const { estadoTrasAprobacion, piezaPublicable } = await import(pathToFileURL(out2).href + '?t=' + Date.now());
const casos2 = [
  ['nuevo enlace en pieza en revisión → enviada', 'review', 'enlace_enviado', 'sent_to_client'],
  ['nuevo enlace en pieza PROGRAMADA → conserva', 'scheduled', 'enlace_enviado', null],
  ['nuevo enlace en pieza PUBLICADA → conserva', 'published', 'enlace_enviado', null],
  ['cliente aprueba pieza enviada → aprobada', 'sent_to_client', 'aprobada', 'approved'],
  ['cliente pide cambios → rechazada', 'sent_to_client', 'cambios', 'rejected'],
  ['cliente aprueba pieza PROGRAMADA → conserva', 'scheduled', 'aprobada', null],
  ['cliente pide cambios en PUBLICADA → conserva', 'published', 'cambios', null],
];
let ok2 = 0;
for (const [n, e, ev, esp] of casos2) { const r = estadoTrasAprobacion(e, ev); console.log(`${r === esp ? '✅' : '❌'} ${n}`); if (r === esp) ok2++; }
console.log(ok2 === casos2.length ? `🟢 ${ok2}/${casos2.length} PASARON` : `🔴 ${casos2.length - ok2} FALLARON`);
if (ok2 !== casos2.length) process.exit(1);

// ── "Publicar ahora" exige lo mismo que el cron (auditoría 30-dic-2026, hallazgo [3]) ──
const casos3 = [
  ['aprobación aprobada → se publica', { approval: 'approved', status: 'scheduled' }, true],
  ['aprobación aprobada en estado aprobado → se publica', { approval: 'approved', status: 'approved' }, true],
  ['estado aprobado pero aprobación pendiente → NO', { approval: 'pending', status: 'approved' }, false],
  ['programada pero aprobación pendiente → NO', { approval: 'pending', status: 'scheduled' }, false],
  ['programada pero aprobación rechazada → NO', { approval: 'rejected', status: 'scheduled' }, false],
  ['estado aprobado sin aprobación → NO', { approval: null, status: 'approved' }, false],
];
let ok3 = 0;
for (const [n, p, esp] of casos3) { const r = typeof piezaPublicable === 'function' && piezaPublicable(p) === esp; console.log(`${r ? '✅' : '❌'} ${n}`); if (r) ok3++; }
console.log(ok3 === casos3.length ? `🟢 ${ok3}/${casos3.length} PASARON` : `🔴 ${casos3.length - ok3} FALLARON`);
if (ok3 !== casos3.length) process.exit(1);
