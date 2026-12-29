/**
 * Lógica compartida de Instagram orgánico (métricas + publicación) — 20-dic-2026.
 *
 * Lo usan `api/meta/instagram.ts` (acciones desde la app) y
 * `api/cron/contenido.ts` (sincronización diaria + publicación programada).
 * El access_token vive solo en `meta_instagram_connections` y nunca sale al
 * navegador.
 *
 * Métricas MEDIDAS contra una cuenta real el 20-dic-2026 (Graph v21):
 *  - REELS: reach, views, likes, comments, shares, saved,
 *           ig_reels_avg_watch_time (milisegundos), total_interactions
 *  - FEED (imagen/carrusel): reach, views, likes, comments, shares, saved,
 *           profile_visits, follows
 *  - STORY: reach, views, replies, navigation (expiran a las 24 h)
 * `impressions` ya no existe en esta versión: `views` ocupa su columna.
 * Si Meta rechaza la lista completa, se piden una por una y se omite la que
 * falle (no se inventa ningún valor).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { liberarPieza, reservarPieza } from './reservaPublicacion.js';

export { PublicacionEnCurso } from './reservaPublicacion.js';

export const GRAPH = 'https://graph.facebook.com/v21.0';

export interface Conexion { igId: string; token: string; username: string | null }

export async function getConexion(admin: SupabaseClient, clientId: string): Promise<Conexion | null> {
  const { data } = await admin
    .from('meta_instagram_connections')
    .select('ig_business_id, access_token, ig_username')
    .eq('client_id', clientId)
    .maybeSingle();
  if (!data?.access_token || !data?.ig_business_id) return null;
  return { igId: data.ig_business_id, token: data.access_token, username: data.ig_username ?? null };
}

export class MetaError extends Error {
  constructor(message: string, public code?: number) { super(message); }
}

export async function graph(path: string, token: string, params: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET'): Promise<any> {
  const url = new URL(`${GRAPH}/${path}`);
  const body = new URLSearchParams({ ...params, access_token: token });
  let res: Response;
  if (method === 'GET') {
    body.forEach((v, k) => url.searchParams.set(k, v));
    res = await fetch(url);
  } else {
    res = await fetch(url, { method: 'POST', body });
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.error) {
    throw new MetaError(String(json?.error?.error_user_msg || json?.error?.message || `Meta respondió ${res.status}`), json?.error?.code);
  }
  return json;
}

// ── Publicaciones recientes (para vincular una pieza con su post real) ──

export interface MediaIG {
  id: string;
  caption: string | null;
  mediaType: string;
  productType: string | null;
  permalink: string;
  timestamp: string;
  thumbnail: string | null;
  /** Archivo reproducible. Meta lo omite en reels con música con derechos. */
  mediaUrl: string | null;
}

export async function listarMedia(c: Conexion, limit = 30): Promise<MediaIG[]> {
  const j = await graph(`${c.igId}/media`, c.token, {
    fields: 'id,caption,media_type,media_product_type,permalink,timestamp,thumbnail_url,media_url',
    limit: String(limit),
  });
  return (j.data ?? []).map((m: any) => ({
    id: m.id,
    caption: m.caption ?? null,
    mediaType: m.media_type,
    productType: m.media_product_type ?? null,
    permalink: m.permalink,
    timestamp: m.timestamp,
    thumbnail: m.thumbnail_url ?? (m.media_type !== 'VIDEO' ? m.media_url : null) ?? null,
    mediaUrl: m.media_url ?? null,
  }));
}

/** Columnas de medios de una pieza a partir de la publicación (enlaces que caducan). */
function columnasMedio(m: Pick<MediaIG, 'thumbnail' | 'mediaUrl' | 'mediaType'>) {
  return {
    ig_thumbnail_url: m.thumbnail,
    ig_media_url: m.mediaType === 'VIDEO' ? m.mediaUrl : null,
    ig_media_type: m.mediaType,
    ig_media_refreshed_at: new Date().toISOString(),
  };
}

// ── Métricas ──

const METRICAS: Record<string, string[]> = {
  REELS: ['reach', 'views', 'likes', 'comments', 'shares', 'saved', 'ig_reels_avg_watch_time', 'reels_skip_rate'],
  FEED: ['reach', 'views', 'likes', 'comments', 'shares', 'saved', 'profile_visits', 'follows'],
  STORY: ['reach', 'views', 'replies', 'shares', 'follows', 'profile_visits'],
};

function valor(item: any): number | undefined {
  const v = item?.values?.[0]?.value ?? item?.total_value?.value;
  return typeof v === 'number' ? v : undefined;
}

export async function leerMetricas(c: Conexion, mediaId: string): Promise<Record<string, number>> {
  const info = await graph(mediaId, c.token, { fields: 'media_product_type,media_type' });
  const tipo = info.media_product_type === 'REELS' || info.media_product_type === 'STORY' ? info.media_product_type : 'FEED';
  const lista = METRICAS[tipo];
  const out: Record<string, number> = {};
  try {
    const j = await graph(`${mediaId}/insights`, c.token, { metric: lista.join(',') });
    for (const it of j.data ?? []) { const v = valor(it); if (v !== undefined) out[it.name] = v; }
  } catch {
    for (const m of lista) {
      try {
        const j = await graph(`${mediaId}/insights`, c.token, { metric: m });
        const v = valor(j.data?.[0]); if (v !== undefined) out[m] = v;
      } catch { /* métrica no disponible para esta pieza: se omite */ }
    }
  }
  return out;
}

/** Fecha calendario en Colombia (YYYY-MM-DD). */
export function hoyCO(): string {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Guarda (o reemplaza) la lectura del día de una pieza. */
export async function guardarMetricas(admin: SupabaseClient, pieceId: string, m: Record<string, number>): Promise<void> {
  const fila = {
    content_piece_id: pieceId,
    frame_index: 0,
    source: 'meta_api',
    captured_at: new Date().toISOString(),
    captured_day: hoyCO(),
    reach: m.reach ?? null,
    impressions: m.views ?? null,
    likes: m.likes ?? null,
    comments: m.comments ?? null,
    shares: m.shares ?? null,
    saves: m.saved ?? null,
    profile_visits: m.profile_visits ?? null,
    follows: m.follows ?? null,
    replies: m.replies ?? null,
    skip_rate: m.reels_skip_rate ?? null,
    avg_watch_time_seconds: m.ig_reels_avg_watch_time != null ? Math.round(m.ig_reels_avg_watch_time / 100) / 10 : null,
  };
  const { data: existente } = await admin
    .from('content_piece_metrics')
    .select('id')
    .eq('content_piece_id', pieceId).eq('source', 'meta_api').eq('frame_index', 0).eq('captured_day', fila.captured_day)
    .maybeSingle();
  const { error } = existente
    ? await admin.from('content_piece_metrics').update(fila).eq('id', existente.id)
    : await admin.from('content_piece_metrics').insert(fila);
  if (error) throw new Error(`No se pudieron guardar las métricas: ${error.message}`);
}

export interface ResultadoSync { piezas: number; importadas: number; errores: string[] }

const FORMATO_DE_MEDIA = (m: MediaIG): string =>
  m.productType === 'REELS' ? 'reel'
    : m.productType === 'STORY' ? 'story'
    : m.mediaType === 'CAROUSEL_ALBUM' ? 'carousel'
    : m.mediaType === 'VIDEO' ? 'video'
    : 'post';

function tituloDeCaption(caption: string | null, fecha: string): string {
  const primera = (caption ?? '').split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  if (primera) return primera.length > 80 ? `${primera.slice(0, 77)}…` : primera;
  return `Publicación del ${fecha.slice(0, 10)}`;
}

/**
 * Trae como piezas las publicaciones de Instagram que aún no están en la app
 * (20-dic-2026, pedido de la founder: "no veo ninguna publicación de
 * diciembre"). Sin esto, Resultados solo contaba lo que alguien vinculaba a
 * mano. Idempotente: el índice único (client_id, ig_media_id) impide duplicar.
 */
export async function importarPublicaciones(
  admin: SupabaseClient, clientId: string, c: Conexion, limite = 50, media?: MediaIG[],
): Promise<number> {
  media ??= await listarMedia(c, limite);
  const { data: existentes } = await admin.from('content_pieces').select('ig_media_id')
    .eq('client_id', clientId).not('ig_media_id', 'is', null);
  const ya = new Set((existentes ?? []).map((p) => p.ig_media_id));
  const nuevas = media.filter((m) => !ya.has(m.id)).map((m) => ({
    client_id: clientId,
    title: tituloDeCaption(m.caption, m.timestamp),
    platform: 'instagram',
    format: FORMATO_DE_MEDIA(m),
    copy_text: '',
    caption: m.caption,
    status: 'published',
    approval: 'approved',
    has_lead_magnet: false,
    publish_date: m.timestamp,
    ig_media_id: m.id,
    permalink: m.permalink,
    published_via: 'manual',
    created_by: 'Importado de Instagram',
    ...columnasMedio(m),
  }));
  if (!nuevas.length) return 0;
  const { error } = await admin.from('content_pieces').insert(nuevas);
  if (error) throw new Error(`No se pudieron importar las publicaciones: ${error.message}`);
  return nuevas.length;
}

// ── Historias ──

/**
 * Captura las historias activas (20-dic-2026, "no está mostrando las
 * historias"). Meta NO las devuelve en /media y solo las entrega por
 * /stories mientras viven (24 h): pasada esa ventana no hay forma de pedir ni
 * la historia ni sus métricas. Por eso corre cada 10 min desde el pg_cron de
 * Supabase y no solo una vez al día.
 *
 * - Una pieza por historia (formato 'story'), idempotente por ig_media_id.
 * - La miniatura se COPIA al almacenamiento de la app: el enlace de Instagram
 *   muere a los pocos días y la historia ya no existe allá. El video no se
 *   copia (cuesta espacio); se reproduce mientras Meta lo entregue.
 * - Las métricas se reescriben en cada pasada: la última lectura antes de que
 *   expire es la que queda.
 */
export async function capturarHistorias(
  admin: SupabaseClient, clientId: string, c: Conexion,
): Promise<{ activas: number; nuevas: number }> {
  const j = await graph(`${c.igId}/stories`, c.token, {
    fields: 'id,caption,media_type,permalink,timestamp,thumbnail_url,media_url',
  });
  const activas: any[] = j.data ?? [];
  if (!activas.length) return { activas: 0, nuevas: 0 };

  const { data: existentes } = await admin.from('content_pieces').select('id, ig_media_id, ig_thumbnail_url')
    .eq('client_id', clientId).in('ig_media_id', activas.map((h) => h.id));
  const porMedia = new Map((existentes ?? []).map((e) => [e.ig_media_id as string, e]));
  let nuevas = 0;

  for (const h of activas) {
    const miniaturaIG: string | null = h.thumbnail_url ?? (h.media_type !== 'VIDEO' ? h.media_url : null) ?? null;
    let fila = porMedia.get(h.id);
    if (!fila) {
      const hora = new Date(h.timestamp).toLocaleString('es-CO', {
        timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
      });
      const { data, error } = await admin.from('content_pieces').insert({
        client_id: clientId,
        title: h.caption?.trim() ? tituloDeCaption(h.caption, h.timestamp) : `Historia · ${hora}`,
        platform: 'instagram',
        format: 'story',
        copy_text: '',
        caption: h.caption ?? null,
        status: 'published',
        approval: 'approved',
        has_lead_magnet: false,
        publish_date: h.timestamp,
        ig_media_id: h.id,
        permalink: h.permalink ?? null,
        published_via: 'manual',
        created_by: 'Importado de Instagram',
        ig_media_type: h.media_type,
        ig_media_url: h.media_type === 'VIDEO' ? h.media_url ?? null : null,
        ig_thumbnail_url: miniaturaIG,
        ig_media_refreshed_at: new Date().toISOString(),
      }).select('id, ig_media_id, ig_thumbnail_url').single();
      if (error) {
        if (error.code === '23505') continue; // la capturó otra pasada al mismo tiempo
        throw new Error(error.message);
      }
      fila = data;
      nuevas++;
    }

    // Copia permanente de la miniatura (una sola vez).
    const yaArchivada = typeof fila.ig_thumbnail_url === 'string' && fila.ig_thumbnail_url.includes('/client-assets/');
    const cambios: Record<string, unknown> = {
      ig_media_url: h.media_type === 'VIDEO' ? h.media_url ?? null : null,
      ig_media_refreshed_at: new Date().toISOString(),
    };
    if (!yaArchivada && miniaturaIG) {
      const archivada = await archivarImagen(admin, clientId, h.id, miniaturaIG);
      cambios.ig_thumbnail_url = archivada ?? miniaturaIG;
    }
    await admin.from('content_pieces').update(cambios).eq('id', fila.id);

    try { await guardarMetricas(admin, fila.id, await leerMetricas(c, h.id)); }
    catch { /* una historia recién subida puede no tener métricas aún */ }
  }
  return { activas: activas.length, nuevas };
}

async function archivarImagen(admin: SupabaseClient, clientId: string, mediaId: string, url: string): Promise<string | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const tipo = r.headers.get('content-type') || 'image/jpeg';
    const ruta = `contenido/${clientId}/historias/${mediaId}.${tipo.includes('png') ? 'png' : 'jpg'}`;
    const { error } = await admin.storage.from('client-assets')
      .upload(ruta, new Uint8Array(await r.arrayBuffer()), { contentType: tipo, upsert: true });
    if (error) return null;
    return admin.storage.from('client-assets').getPublicUrl(ruta).data.publicUrl;
  } catch {
    return null;
  }
}

/** Sincroniza todas las piezas vinculadas de un cliente (o solo una). */
export async function sincronizarCliente(admin: SupabaseClient, clientId: string, soloPieceId?: string): Promise<ResultadoSync> {
  const c = await getConexion(admin, clientId);
  if (!c) throw new Error('Este cliente no tiene Instagram conectado.');
  let importadas = 0;
  const erroresImport: string[] = [];
  const recientes = new Map<string, MediaIG>();
  if (!soloPieceId) {
    try {
      const media = await listarMedia(c, 50);
      for (const m of media) recientes.set(m.id, m);
      importadas = await importarPublicaciones(admin, clientId, c, 50, media);
    } catch (e) { erroresImport.push((e as Error).message); }
    try { importadas += (await capturarHistorias(admin, clientId, c)).nuevas; }
    catch (e) { erroresImport.push(`Historias: ${(e as Error).message}`); }
  }
  // Las historias van aparte (capturarHistorias): Meta solo las entrega 24 h.
  let q = admin.from('content_pieces').select('id, title, ig_media_id').eq('client_id', clientId)
    .not('ig_media_id', 'is', null).neq('format', 'story');
  if (soloPieceId) q = q.eq('id', soloPieceId);
  const { data: piezas, error } = await q;
  if (error) throw new Error(error.message);
  const errores: string[] = [...erroresImport];
  let ok = 0;
  // En paralelo de a 12: una por una, 50 publicaciones pasaban de los 60 s
  // que permite Vercel (medido el 20-dic-2026, FUNCTION_INVOCATION_TIMEOUT).
  const lista = piezas ?? [];
  const procesar = async (p: { id: string; title: string; ig_media_id: string | null }) => {
    try {
      await guardarMetricas(admin, p.id, await leerMetricas(c, p.ig_media_id as string));
      ok++;
      // Renueva miniatura y video (sus enlaces caducan en pocos días).
      let m = recientes.get(p.ig_media_id as string);
      if (!m) {
        const j = await graph(p.ig_media_id as string, c.token, { fields: 'media_type,thumbnail_url,media_url' });
        m = { thumbnail: j.thumbnail_url ?? (j.media_type !== 'VIDEO' ? j.media_url : null) ?? null, mediaUrl: j.media_url ?? null, mediaType: j.media_type } as MediaIG;
      }
      await admin.from('content_pieces').update(columnasMedio(m)).eq('id', p.id);
    } catch (e) {
      errores.push(`${p.title}: ${(e as Error).message}`);
    }
  };
  for (let i = 0; i < lista.length; i += 12) {
    await Promise.all(lista.slice(i, i + 12).map(procesar));
  }
  await admin.from('meta_instagram_connections').update({
    last_sync_at: new Date().toISOString(),
    last_sync_error: errores.length ? errores.slice(0, 5).join(' | ').slice(0, 900) : null,
  }).eq('client_id', clientId);
  return { piezas: ok, importadas, errores };
}

// ── Publicar ──

const FORMATO_A_TIPO: Record<string, 'IMAGE' | 'REELS' | 'CAROUSEL' | 'STORIES'> = {
  post: 'IMAGE', reel: 'REELS', video: 'REELS', short: 'REELS', carousel: 'CAROUSEL', story: 'STORIES',
};

const ES_VIDEO = /\.(mp4|mov|m4v)(\?|$)/i;

export function validarArchivoPublico(url: string): string | null {
  if (!/^https:\/\//i.test(url)) return 'El archivo debe ser un enlace https público.';
  if (/drive\.google\.com|docs\.google\.com|dropbox\.com\/s\//i.test(url)) {
    return 'Instagram no acepta enlaces de Drive o Dropbox: sube el archivo a la pieza con "Subir archivo".';
  }
  return null;
}

async function esperarContenedor(c: Conexion, containerId: string, maxMs: number): Promise<'FINISHED' | 'IN_PROGRESS'> {
  const fin = Date.now() + maxMs;
  for (;;) {
    const j = await graph(containerId, c.token, { fields: 'status_code,status' });
    if (j.status_code === 'FINISHED' || j.status_code === 'PUBLISHED') return 'FINISHED';
    if (j.status_code === 'ERROR' || j.status_code === 'EXPIRED') {
      throw new MetaError(`Instagram no pudo procesar el archivo (${j.status || j.status_code}). Revisa formato: video MP4 H.264, 9:16, de 3 s a 15 min; imagen JPG.`);
    }
    if (Date.now() > fin) return 'IN_PROGRESS';
    await new Promise((r) => setTimeout(r, 4000));
  }
}

export interface PiezaPublicable {
  id: string; client_id: string; format: string; caption: string | null; copy_text: string | null;
  media_url: string | null; media_urls: string[] | null; ig_container_id: string | null;
  /** Portada del reel (JPEG público). Si no hay, Instagram usa un cuadro del video. */
  cover_url?: string | null;
}

export type ResultadoPublicar =
  | { estado: 'publicada'; permalink: string; igMediaId: string }
  | { estado: 'procesando' };

/**
 * Publica una pieza. Si el video tarda en procesarse, deja el contenedor
 * guardado (ig_container_id) y devuelve 'procesando': el cron lo termina.
 * Cualquier fallo se guarda en publish_error y se lanza — nunca se reintenta
 * en silencio.
 */
export async function publicarPieza(admin: SupabaseClient, p: PiezaPublicable, esperaMs = 40000): Promise<ResultadoPublicar> {
  // Reserva ANTES del try: si otra corrida ya la tiene, se lanza
  // PublicacionEnCurso sin escribir publish_error ni borrar su contenedor.
  const reserva = await reservarPieza(admin, p.id);
  let publicado: string | null = null;
  try {
    const c = await getConexion(admin, p.client_id);
    if (!c) throw new Error('Este cliente no tiene Instagram conectado.');
    // El contenedor leído al reservar: el del llamador puede estar viejo.
    let containerId = reserva.reservada ? reserva.igContainerId : p.ig_container_id;

    if (!containerId) {
      const tipo = FORMATO_A_TIPO[p.format] ?? 'IMAGE';
      const caption = (p.caption || p.copy_text || '').trim();
      const archivos = (p.media_urls && p.media_urls.length ? p.media_urls : p.media_url ? [p.media_url] : []).filter(Boolean);
      if (!archivos.length) throw new Error('La pieza no tiene archivo final. Súbelo antes de publicar.');
      for (const a of archivos) { const e = validarArchivoPublico(a); if (e) throw new Error(e); }

      if (tipo === 'CAROUSEL') {
        if (archivos.length < 2) throw new Error('Un carrusel necesita al menos 2 archivos.');
        if (archivos.length > 10) throw new Error('Instagram admite máximo 10 archivos por carrusel.');
        const hijos: string[] = [];
        for (const a of archivos) {
          const params: Record<string, string> = { is_carousel_item: 'true' };
          if (ES_VIDEO.test(a)) { params.media_type = 'VIDEO'; params.video_url = a; } else { params.image_url = a; }
          const h = await graph(`${c.igId}/media`, c.token, params, 'POST');
          if (ES_VIDEO.test(a)) await esperarContenedor(c, h.id, esperaMs);
          hijos.push(h.id);
        }
        containerId = (await graph(`${c.igId}/media`, c.token, { media_type: 'CAROUSEL', children: hijos.join(','), caption }, 'POST')).id;
      } else if (tipo === 'REELS') {
        if (!ES_VIDEO.test(archivos[0])) throw new Error('Un reel necesita un video (MP4 o MOV).');
        const reel: Record<string, string> = { media_type: 'REELS', video_url: archivos[0], caption, share_to_feed: 'true' };
        if (p.cover_url) reel.cover_url = p.cover_url;
        containerId = (await graph(`${c.igId}/media`, c.token, reel, 'POST')).id;
      } else if (tipo === 'STORIES') {
        const params: Record<string, string> = { media_type: 'STORIES' };
        if (ES_VIDEO.test(archivos[0])) params.video_url = archivos[0]; else params.image_url = archivos[0];
        containerId = (await graph(`${c.igId}/media`, c.token, params, 'POST')).id;
      } else {
        if (ES_VIDEO.test(archivos[0])) throw new Error('Un post de imagen necesita una imagen JPG. Para video usa el formato Reel.');
        containerId = (await graph(`${c.igId}/media`, c.token, { image_url: archivos[0], caption }, 'POST')).id;
      }
      await admin.from('content_pieces').update({ ig_container_id: containerId, publish_error: null }).eq('id', p.id);
    }

    const listo = await esperarContenedor(c, containerId as string, esperaMs);
    if (listo === 'IN_PROGRESS') return { estado: 'procesando' };

    const pub = await graph(`${c.igId}/media_publish`, c.token, { creation_id: containerId as string }, 'POST');
    // Desde aquí el post YA está en el Instagram del cliente (R-60, auditoría
    // 23-dic [2]). Se guarda eso primero, en un update propio y revisado: si
    // algo de lo que sigue falla (leer el enlace, el update de detalles), la
    // pieza no puede quedar como "no se publicó", porque la persona reintenta y
    // el cliente amanece con el post dos veces.
    publicado = pub.id;
    const { error: errPub } = await admin.from('content_pieces').update({
      ig_media_id: pub.id,
      status: 'published',
      published_via: 'app',
      publish_date: new Date().toISOString(),
      publish_error: null,
      ig_container_id: null,
    }).eq('id', p.id);
    if (errPub) console.warn(`[instagram] pieza ${p.id} publicada en Meta (${pub.id}) pero no se pudo guardar: ${errPub.message}`);

    // El enlace y la hora exacta son detalle: si fallan, la pieza sigue
    // publicada, solo que sin enlace. Este update repite ig_media_id y status
    // a propósito: es el segundo intento de guardarlos si el primero falló.
    let permalink: string | null = null;
    try {
      const info = await graph(pub.id, c.token, { fields: 'permalink,timestamp' });
      permalink = info.permalink ?? null;
      const { error: errInfo } = await admin.from('content_pieces').update({
        ig_media_id: pub.id,
        status: 'published',
        permalink,
        ...(info.timestamp ? { publish_date: info.timestamp } : {}),
      }).eq('id', p.id);
      if (errInfo) console.warn(`[instagram] no se guardó el enlace de ${p.id}: ${errInfo.message}`);
    } catch (e) {
      console.warn(`[instagram] publicada ${p.id} pero no se leyó el enlace: ${(e as Error).message}`);
    }
    return { estado: 'publicada', permalink: permalink ?? '', igMediaId: pub.id };
  } catch (e) {
    // Solo llega aquí si media_publish NO respondió: lo de después está
    // protegido arriba. Aun así, si ya hubo id, no se marca como fallida.
    if (publicado) throw e;
    const msg = (e as Error).message.slice(0, 500);
    await admin.from('content_pieces').update({ publish_error: msg, ig_container_id: null }).eq('id', p.id);
    throw e;
  } finally {
    // Update aparte a propósito: si fuera en el mismo update del éxito y la
    // columna faltara, se perdería el ig_media_id de un post ya publicado.
    if (reserva.reservada) await liberarPieza(admin, p.id);
  }
}
