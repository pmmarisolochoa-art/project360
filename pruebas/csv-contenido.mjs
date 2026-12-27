/**
 * Pruebas del importador de contenido por CSV (entrega semanal de la Content
 * Manager, 27-dic-2026). Compila `src/utils/csvContenido.ts` con esbuild y
 * ejercita el código real, sin navegador ni base.
 *
 * Lo que protege: que los archivos de SIEMPRE (5 columnas) sigan entrando
 * igual, y que las columnas nuevas fecha_grabacion / fecha_edicion se lean,
 * sean opcionales y rechacen la fila si traen una fecha que no se entiende.
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';

const aqui = dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: { csvcontenido: join(aqui, '../src/utils/csvContenido.ts') },
  bundle: true, format: 'esm', platform: 'neutral',
  outdir: join(aqui, '.build'), logLevel: 'error',
  alias: { '@': join(aqui, '../src') },
});
const { leerContenidoCSV, CSV_PLANTILLA_CONTENIDO } = await import('./.build/csvcontenido.js?t=' + Date.now());

let fallos = 0, total = 0;
const ok = (cond, msg) => { total++; if (!cond) { console.log('  ❌', msg); fallos++; } else console.log('  ✅', msg); };
const seccion = (t) => console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 58 - t.length))}`);
const CLI = 'cli-1';
const dia = (iso) => iso?.slice(0, 10);

seccion('Archivos de siempre (sin columnas nuevas)');
let r = leerContenidoCSV('titulo,formato,fecha_publicacion,guion,caption\nUno,reel,2026-12-29,G,C', CLI, []);
ok(!r.error && r.piezas.length === 1, 'un archivo de 5 columnas sigue entrando');
ok(r.piezas[0].recordingDate === undefined && r.piezas[0].editingDate === undefined, 'sin columnas nuevas no inventa fechas');
ok(r.piezas[0].status === 'not_started' && r.piezas[0].approval === 'pending', 'entra Sin empezar y pendiente');

seccion('Columnas nuevas: fecha_grabacion y fecha_edicion');
r = leerContenidoCSV('titulo,formato,fecha_publicacion,guion,caption,fecha_grabacion,fecha_edicion\nUno,reel,2026-12-29,G,C,2026-12-27,28/12/2026', CLI, []);
ok(dia(r.piezas[0]?.recordingDate) === '2026-12-27', 'lee la fecha de grabación (AAAA-MM-DD)');
ok(dia(r.piezas[0]?.editingDate) === '2026-12-28', 'lee la fecha de edición (DD/MM/AAAA)');
ok(r.columnasIgnoradas.length === 0, 'las columnas nuevas no salen como ignoradas');

r = leerContenidoCSV('titulo,formato,fecha_publicacion,guion,caption,fecha_grabacion,fecha_edicion\nUno,reel,2026-12-29,G,C,,', CLI, []);
ok(r.piezas.length === 1 && r.piezas[0].recordingDate === undefined, 'columna presente pero vacía → la fila entra sin esa fecha');

r = leerContenidoCSV('titulo,formato,fecha_publicacion,guion,caption,fecha_grabacion\nUno,reel,2026-12-29,G,C,el sábado', CLI, []);
ok(r.piezas.length === 0 && r.filas[0].estado === 'rechazada' && /grabación/.test(r.filas[0].motivo), 'fecha de grabación ilegible → fila rechazada con motivo');

r = leerContenidoCSV('fecha_edicion,caption,guion,fecha_publicacion,formato,titulo,fecha_grabacion\n2026-12-28,C,G,2026-12-29,reel,Uno,2026-12-27', CLI, []);
ok(dia(r.piezas[0]?.recordingDate) === '2026-12-27' && dia(r.piezas[0]?.editingDate) === '2026-12-28' && dia(r.piezas[0]?.publishDate) === '2026-12-29',
   'el orden de las columnas no importa (no confunde publicación con grabación)');

seccion('Plantilla y archivo real');
r = leerContenidoCSV(CSV_PLANTILLA_CONTENIDO, CLI, []);
ok(!r.error && r.piezas.length === 1 && !!r.piezas[0].recordingDate, 'la plantilla descargable se importa con sus fechas');

const real = join(homedir(), 'Documents/GitHub/marisol_cerebro/marca-personal-contexto/contenido/planes/2026-12-28_project360.csv');
if (existsSync(real)) {
  r = leerContenidoCSV(readFileSync(real, 'utf8'), CLI, []);
  ok(!r.error && r.piezas.length === 9 && r.filas.every((f) => f.estado === 'creada'), `el archivo real de la Content Manager entra completo (${r.piezas.length} de 9)`);
} else {
  console.log('  (archivo real no disponible en esta máquina: se salta)');
}

console.log(fallos === 0 ? `🟢 ${total}/${total} PASARON` : `🔴 ${fallos} de ${total} FALLARON`);
process.exit(fallos ? 1 : 0);
