/**
 * Reserva anti-doble publicación (auditoría 22-dic-2026, hallazgo [2], R-59).
 *
 * Prueba el `publicarPieza` REAL (esbuild) contra una base falsa en memoria y
 * un Meta falso. La base falsa aplica cada UPDATE de forma atómica (como
 * Postgres con el bloqueo de fila): evalúa el WHERE y escribe en el mismo paso.
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const aqui = dirname(fileURLToPath(import.meta.url));
const out = join(aqui, '.build', 'instagram.mjs');
await build({ entryPoints: [join(aqui, '../api/meta/_lib/instagram.ts')], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'error', external: ['@supabase/supabase-js'] });
const { publicarPieza, PublicacionEnCurso } = await import(pathToFileURL(out).href + '?t=' + Date.now());

let ok = 0, mal = 0;
const check = (cond, msg) => { if (cond) { ok++; console.log('  ✓', msg); } else { mal++; console.log('  ✗', msg); } };
console.warn = () => {};

// ── Base falsa ──────────────────────────────────────────────────────────────
let DB, sinColumna;
function reset(pieza = {}) {
  sinColumna = false;
  DB = {
    content_pieces: [{ id: 'P1', client_id: 'C1', format: 'post', caption: 'hola', copy_text: null, media_url: 'https://x.com/a.jpg', media_urls: null, ig_container_id: null, ig_media_id: null, publish_error: null, publicando_desde: null, status: 'scheduled', ...pieza }],
    meta_instagram_connections: [{ client_id: 'C1', ig_business_id: 'IG1', access_token: 'tok', ig_username: 'cli' }],
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
function cond(col, op, val) {
  if (op === 'is') return (r) => (val === 'null' || val === null ? r[col] == null : r[col] === val);
  if (op === 'eq') return (r) => r[col] === val;
  if (op === 'lt') return (r) => r[col] != null && r[col] < val;
  throw new Error('op ' + op);
}
const admin = {
  from(tabla) {
    const f = []; let cambios = null; let devolver = false;
    const filas = () => DB[tabla].filter((r) => f.every((fn) => fn(r)));
    const ejecutar = async () => {
      await tick(); // cada consulta es un viaje de red: deja intercalar a la otra corrida
      if (cambios) {
        if (sinColumna && 'publicando_desde' in cambios) return { data: null, error: { code: 'PGRST204', message: "Could not find the 'publicando_desde' column" } };
        const fs = filas(); fs.forEach((r) => Object.assign(r, cambios)); // atómico
        return { data: devolver ? fs.map((r) => ({ ...r })) : null, error: null };
      }
      return { data: filas(), error: null };
    };
    const q = {
      select: () => { devolver = true; return q; },
      update: (c) => { cambios = c; return q; },
      eq: (c, v) => { f.push(cond(c, 'eq', v)); return q; },
      is: (c, v) => { f.push(cond(c, 'is', v)); return q; },
      or: (expr) => {
        const partes = expr.split(',').map((p) => { const [c, op, ...v] = p.split('.'); return cond(c, op, v.join('.')); });
        f.push((r) => partes.some((fn) => fn(r))); return q;
      },
      maybeSingle: async () => { const r = await ejecutar(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (res, rej) => ejecutar().then(res, rej),
    };
    return q;
  },
};
const pieza = () => ({ ...DB.content_pieces[0] });
const fila = () => DB.content_pieces[0];

// ── Meta falso ──────────────────────────────────────────────────────────────
let llamadas, falla, procesando, fallaPermalink;
function resetMeta() { llamadas = { media: 0, publish: 0 }; falla = false; procesando = false; fallaPermalink = false; }
globalThis.fetch = async (url, init) => {
  await tick();
  const u = String(url);
  const r = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });
  if (u.includes('/media_publish')) { llamadas.publish++; return r({ id: 'MEDIA' + llamadas.publish }); }
  if (u.endsWith('/IG1/media') && init?.method === 'POST') {
    llamadas.media++;
    llamadas.ultimoCuerpo = Object.fromEntries(new URLSearchParams(String(init.body ?? '')));
    if (falla) return r({ error: { message: 'archivo inválido' } }, 400);
    return r({ id: 'CONT' + llamadas.media });
  }
  if (/CONT\d|CONTVIEJO|CONTNUEVO/.test(u)) return r({ status_code: procesando ? 'IN_PROGRESS' : 'FINISHED' });
  if (/MEDIA\d/.test(u) && fallaPermalink) return r({ error: { message: 'límite de uso' } }, 400);
  if (/MEDIA\d/.test(u)) return r({ permalink: 'https://instagram.com/p/x', timestamp: '2026-12-22T11:00:00Z' });
  return r({});
};

// ── Casos ───────────────────────────────────────────────────────────────────
console.log('1. Dos corridas a la vez (cron Vercel + cron Supabase)');
reset(); resetMeta();
const res = await Promise.allSettled([publicarPieza(admin, pieza(), 0), publicarPieza(admin, pieza(), 0)]);
check(res.filter((r) => r.status === 'fulfilled').length === 1, 'solo una corrida publica');
check(res.some((r) => r.status === 'rejected' && r.reason instanceof PublicacionEnCurso), 'la otra recibe PublicacionEnCurso');
check(llamadas.publish === 1 && llamadas.media === 1, `Meta recibe 1 contenedor y 1 media_publish (recibió ${llamadas.media} y ${llamadas.publish})`);
check(fila().ig_media_id === 'MEDIA1' && fila().status === 'published', 'la pieza queda publicada con su ig_media_id');
check(fila().publish_error == null, 'la corrida perdedora no escribe publish_error');
check(fila().publicando_desde == null, 'la reserva queda liberada');

console.log('2. Persona pulsa "Publicar" mientras el cron publica');
reset(); resetMeta();
const res2 = await Promise.allSettled([publicarPieza(admin, pieza(), 0), (async () => { await tick(); return publicarPieza(admin, pieza(), 0); })()]);
check(llamadas.publish === 1, 'un solo media_publish');
check(res2[1].status === 'rejected' && res2[1].reason instanceof PublicacionEnCurso, 'el botón recibe "ya se está publicando" (409)');

console.log('3. Falla Meta → se libera la reserva y queda el error visible');
reset(); resetMeta(); falla = true;
let err = null; try { await publicarPieza(admin, pieza(), 0); } catch (e) { err = e; }
check(err && !(err instanceof PublicacionEnCurso), 'lanza el error real de Meta');
check(fila().publish_error === 'archivo inválido', 'publish_error guardado');
check(fila().publicando_desde == null, 'reserva liberada en el catch (la pieza no queda trabada)');

console.log('4. Reel procesando → se libera la reserva y se guarda el contenedor');
reset({ format: 'reel', media_url: 'https://x.com/v.mp4' }); resetMeta(); procesando = true;
const r4 = await publicarPieza(admin, pieza(), 0);
check(r4.estado === 'procesando', "devuelve 'procesando'");
check(fila().ig_container_id === 'CONT1' && fila().publicando_desde == null, 'contenedor guardado y reserva liberada para la próxima corrida');

console.log('5. Reserva viva vs. caducada');
reset({ publicando_desde: new Date(Date.now() - 5 * 60_000).toISOString() }); resetMeta();
err = null; try { await publicarPieza(admin, pieza(), 0); } catch (e) { err = e; }
check(err instanceof PublicacionEnCurso && llamadas.media === 0, 'reserva de hace 5 min: no se toca Meta');
reset({ publicando_desde: new Date(Date.now() - 16 * 60_000).toISOString() }); resetMeta();
const r5 = await publicarPieza(admin, pieza(), 0);
check(r5.estado === 'publicada', 'reserva de hace 16 min (proceso muerto): caducó y se publica');

console.log('6. Pieza ya publicada');
reset({ ig_media_id: 'YA', status: 'published' }); resetMeta();
err = null; try { await publicarPieza(admin, pieza(), 0); } catch (e) { err = e; }
check(err instanceof PublicacionEnCurso && llamadas.media === 0 && llamadas.publish === 0, 'no se vuelve a publicar');

console.log('7. Usa el contenedor leído al reservar, no la copia vieja del llamador');
reset({ ig_container_id: 'CONTNUEVO' }); resetMeta();
const vieja = { ...pieza(), ig_container_id: null };
await publicarPieza(admin, vieja, 0);
check(llamadas.media === 0 && llamadas.publish === 1, 'no crea un contenedor nuevo: termina el que ya existía');

console.log('8. Migración 073 sin correr (columna inexistente)');
reset(); resetMeta(); sinColumna = true;
const r8 = await publicarPieza(admin, pieza(), 0);
check(r8.estado === 'publicada' && fila().ig_media_id === 'MEDIA1', 'publica igual que antes y guarda el ig_media_id');

console.log('9. Meta publica pero falla al leer el enlace (auditoría 23-dic [2], R-60)');
reset(); resetMeta(); fallaPermalink = true;
err = null; let r9 = null; try { r9 = await publicarPieza(admin, pieza(), 0); } catch (e) { err = e; }
check(!err && r9?.estado === 'publicada', 'no se presenta como fallo: el post ya está en Instagram');
check(fila().ig_media_id === 'MEDIA1' && fila().status === 'published', 'la pieza queda publicada con su ig_media_id');
check(fila().publish_error == null, 'no deja "No se publicó" en pantalla');
fallaPermalink = false;
err = null; try { await publicarPieza(admin, pieza(), 0); } catch (e) { err = e; }
check(llamadas.publish === 1, `un reintento no vuelve a llamar a media_publish (llamadas: ${llamadas.publish})`);

console.log('6. Portada del reel (cover_url)');
reset({ format: 'reel', media_url: 'https://x.com/v.mp4', cover_url: 'https://x.com/portada.jpg' }); resetMeta();
await publicarPieza(admin, pieza(), 0);
check(llamadas.ultimoCuerpo?.media_type === 'REELS' && llamadas.ultimoCuerpo?.cover_url === 'https://x.com/portada.jpg',
  `el reel se crea con su portada (cover_url=${llamadas.ultimoCuerpo?.cover_url})`);
reset({ format: 'reel', media_url: 'https://x.com/v.mp4' }); resetMeta();
await publicarPieza(admin, pieza(), 0);
check(llamadas.ultimoCuerpo?.media_type === 'REELS' && !('cover_url' in (llamadas.ultimoCuerpo ?? {})), 'sin portada no se manda cover_url (Instagram usa un cuadro del video)');

console.log(`\n${ok} ok, ${mal} fallidas`);
process.exit(mal ? 1 : 0);
