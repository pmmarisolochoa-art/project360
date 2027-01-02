/**
 * `departamentos` de una persona del equipo tiene que llegar a la base.
 *
 * Hallazgo de Codex (7-oct), abierto desde el 17-dic: `rowToTeamMember` LEE
 * `departamentos` pero `teamMemberToRow` no lo escribía. Cualquier alta o
 * edición por `TeamMembersRepo` (crear, actualizar) dejaba la columna en su
 * default `[]` o sin tocar: la persona perdía sus accesos por departamento sin
 * que nada avisara.
 *
 * Se compila `repositories.ts` con un doble de Supabase que guarda lo que se
 * le manda a `insert` y `update`.
 */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const raiz = resolve(import.meta.dirname, '..');
const dir = await mkdtemp(join(tmpdir(), 'p360-equipo-'));
const enviados = [];
globalThis.__p360Equipo = enviados;

try {
  await build({
    entryPoints: [join(raiz, 'src/services/repositories.ts')],
    outfile: join(dir, 'repos.mjs'),
    bundle: true, format: 'esm', platform: 'node', logLevel: 'error',
    plugins: [{ name: 'dobles', setup(b) {
      b.onResolve({ filter: /^(\.\/supabase|@\/store\/|@\/data\/seed)/ }, ({ path }) => ({ path, namespace: 'doble' }));
      b.onResolve({ filter: /^@\// }, ({ path }) => ({ path: join(raiz, 'src', path.slice(2)) + '.ts' }));
      b.onLoad({ filter: /.*/, namespace: 'doble' }, ({ path }) => {
        if (path === './supabase') {
          return { contents: `
            const q = (tabla) => {
              const api = {
                insert(row) { globalThis.__p360Equipo.push({ op: 'insert', tabla, row }); return api; },
                update(row) { globalThis.__p360Equipo.push({ op: 'update', tabla, row }); return api; },
                select() { return api; }, eq() { return api; }, in() { return api; },
                single() { return Promise.resolve({ data: { id: 'm1', client_id: 'c1', nombre: 'Ana', rol: 'pm', departamentos: ['pm'] }, error: null }); },
                then(ok) { return Promise.resolve({ data: null, error: null }).then(ok); },
              };
              return api;
            };
            export const supabase = { from: q };
            export const usingRemote = true;`, loader: 'js' };
        }
        if (path.startsWith('@/store/')) return { contents: 'export const useRopreStore = { getState: () => ({}) };', loader: 'js' };
        return { contents: 'export const seedClients = []; export const seedMeetings = []; export const seedTasks = [];', loader: 'js' };
      });
    } }],
  });

  const { TeamMembersRepo } = await import(pathToFileURL(join(dir, 'repos.mjs')).href);
  let fallidas = 0;
  const caso = async (nombre, fn) => {
    try { await fn(); console.log(`  ✓ ${nombre}`); }
    catch (e) { fallidas++; console.log(`  ✗ ${nombre}\n    ${e.message}`); }
  };

  await caso('crear una persona guarda sus departamentos', async () => {
    enviados.length = 0;
    await TeamMembersRepo.create({
      id: 'm1', clientId: 'c1', nombre: 'Ana', rol: 'pm', departamentos: ['pm', 'content'],
      avatarColor: '#000', funciones: [], kpis: { values: {}, history: {}, targets: {}, custom: [] }, createdAt: '2027-01-02',
    });
    assert.deepEqual(enviados[0].row.departamentos, ['pm', 'content']);
  });

  await caso('crear sin departamentos manda [] (el default de la columna)', async () => {
    enviados.length = 0;
    await TeamMembersRepo.create({ id: 'm2', clientId: 'c1', nombre: 'Leo', rol: 'pm', avatarColor: '#000', funciones: [], kpis: { values: {}, history: {}, targets: {}, custom: [] }, createdAt: '2027-01-02' });
    assert.deepEqual(enviados[0].row.departamentos, []);
  });

  await caso('editar departamentos los guarda', async () => {
    enviados.length = 0;
    await TeamMembersRepo.update('m1', { departamentos: ['ventas'] });
    assert.deepEqual(enviados[0].row, { departamentos: ['ventas'] });
  });

  await caso('editar otro campo NO toca departamentos', async () => {
    enviados.length = 0;
    await TeamMembersRepo.update('m1', { nombre: 'Ana María' });
    assert.equal('departamentos' in enviados[0].row, false);
  });

  console.log(fallidas ? `\n${fallidas} fallida(s)` : '\nequipo-departamentos: todo bien');
  if (fallidas) process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
