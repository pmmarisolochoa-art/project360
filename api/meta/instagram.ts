/**
 * Acciones de Instagram orgánico desde la app (20-dic-2026):
 *   GET  ?clientId=…&accion=media          → últimas publicaciones (para vincular)
 *   POST { accion:'vincular', pieceId, igMediaId } → vincula pieza ↔ post y trae métricas
 *   POST { accion:'desvincular', pieceId }
 *   POST { accion:'sincronizar', clientId, pieceId? } → "Actualizar ahora"
 *   POST { accion:'publicar', pieceId }    → publica ya (solo piezas aprobadas)
 *
 * Runtime Node (no Edge) a propósito: publicar un reel exige esperar a que
 * Instagram procese el video, más de los 25 s que da Edge. maxDuration en
 * vercel.json. El token nunca sale de aquí.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { callerCanAccessClient, callerCanEditClient } from './_lib/clientAccess.js';
import { getConexion, listarMedia, sincronizarCliente, publicarPieza, MetaError, PublicacionEnCurso } from './_lib/instagram.js';
import { piezaPublicable } from '../../src/utils/contentAprobacion';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

  const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supaUrl || !serviceKey) return json({ error: 'Falta config Supabase.' }, 500);
  const admin = createClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'No autorizado.' }, 401);
  const { data: caller, error: callerErr } = await admin.auth.getUser(token);
  if (callerErr || !caller?.user) return json({ error: 'Sesión inválida.' }, 401);
  const userId = caller.user.id;

  try {
    if (req.method === 'GET') {
      const u = new URL(req.url);
      const clientId = u.searchParams.get('clientId') || '';
      if (!(await callerCanAccessClient(admin, userId, clientId))) return json({ error: 'No tienes acceso a este cliente.' }, 403);
      if (u.searchParams.get('accion') === 'manychat') {
        // URL del webhook de ManyChat (lleva el secreto): solo la dueña de la agencia.
        const { data: cl } = await admin.from('clients').select('agency_id').eq('id', clientId).maybeSingle();
        const { data: ag } = await admin.from('agencies').select('owner_id').eq('id', cl?.agency_id ?? '').maybeSingle();
        if (ag?.owner_id !== userId) return json({ error: 'Solo la dueña de la agencia ve esta URL.' }, 403);
        const secreto = process.env.MANYCHAT_WEBHOOK_SECRET;
        if (!secreto) return json({ error: 'Falta MANYCHAT_WEBHOOK_SECRET en el servidor.' }, 503);
        const base = process.env.APP_URL || 'https://project360-pearl.vercel.app';
        return json({ url: `${base}/api/manychat/webhook?clientId=${clientId}&secret=${secreto}` });
      }
      const c = await getConexion(admin, clientId);
      if (!c) return json({ error: 'Este cliente no tiene Instagram conectado.' }, 409);
      const media = await listarMedia(c, 30);
      const { data: vinculadas } = await admin.from('content_pieces').select('id, title, ig_media_id')
        .eq('client_id', clientId).not('ig_media_id', 'is', null);
      const porMedia = new Map((vinculadas ?? []).map((p) => [p.ig_media_id, { id: p.id, title: p.title }]));
      return json({ media: media.map((m) => ({ ...m, pieza: porMedia.get(m.id) ?? null })) });
    }

    if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
    const body = await req.json().catch(() => ({}));
    const accion = String(body.accion || '');

    if (accion === 'sincronizar') {
      const clientId = String(body.clientId || '');
      if (!(await callerCanEditClient(admin, userId, clientId))) return json({ error: 'Tu acceso a este cliente es de solo lectura.' }, 403);
      const r = await sincronizarCliente(admin, clientId, body.pieceId ? String(body.pieceId) : undefined);
      return json(r);
    }

    const pieceId = String(body.pieceId || '');
    const pieza = await cargarPieza(admin, pieceId);
    if (!pieza) return json({ error: 'Pieza no encontrada.' }, 404);
    // vincular / desvincular / publicar escriben (y publicar sale en el Instagram
    // real del cliente): exigen permiso de EDICIÓN, no solo de lectura.
    if (!(await callerCanEditClient(admin, userId, pieza.client_id))) return json({ error: 'Tu acceso a este cliente es de solo lectura.' }, 403);

    if (accion === 'vincular') {
      const igMediaId = String(body.igMediaId || '');
      const c = await getConexion(admin, pieza.client_id);
      if (!c) return json({ error: 'Este cliente no tiene Instagram conectado.' }, 409);
      const { data: otra } = await admin.from('content_pieces').select('id, title')
        .eq('client_id', pieza.client_id).eq('ig_media_id', igMediaId).neq('id', pieceId).maybeSingle();
      if (otra) return json({ error: `Esa publicación ya está vinculada a "${otra.title}".` }, 409);
      const m = (await listarMedia(c, 50)).find((x) => x.id === igMediaId);
      if (!m) return json({ error: 'Esa publicación no está entre las últimas 50 de la cuenta.' }, 404);
      const { error } = await admin.from('content_pieces').update({
        ig_media_id: m.id, permalink: m.permalink, publish_date: m.timestamp, status: 'published',
        published_via: pieza.published_via ?? 'manual',
      }).eq('id', pieceId);
      if (error) return json({ error: error.message }, 500);
      const r = await sincronizarCliente(admin, pieza.client_id, pieceId);
      return json({ ok: true, permalink: m.permalink, publishDate: m.timestamp, ...r });
    }

    if (accion === 'desvincular') {
      const { error } = await admin.from('content_pieces').update({ ig_media_id: null, permalink: null, ig_thumbnail_url: null, ig_media_url: null, ig_media_type: null, ig_media_refreshed_at: null }).eq('id', pieceId);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    if (accion === 'publicar') {
      if (pieza.status === 'published' && pieza.ig_media_id) return json({ error: 'Esta pieza ya está publicada.' }, 409);
      // Misma regla que el cron: sin aprobación no sale (src/utils/contentAprobacion.ts).
      if (!piezaPublicable(pieza)) {
        return json({ error: 'Solo se publican piezas aprobadas por la dueña. Apruébala primero en "Videos por aprobar".' }, 409);
      }
      const r = await publicarPieza(admin, pieza, 45000);
      return json(r);
    }

    return json({ error: 'Acción desconocida.' }, 400);
  } catch (e) {
    if (e instanceof PublicacionEnCurso) return json({ error: e.message }, 409);
    const status = e instanceof MetaError ? 502 : 500;
    console.error('[meta/instagram]', e);
    return json({ error: (e as Error).message }, status);
  }
}

async function cargarPieza(admin: SupabaseClient, id: string) {
  if (!id) return null;
  const { data } = await admin.from('content_pieces')
    .select('id, client_id, format, caption, copy_text, media_url, media_urls, cover_url, ig_container_id, ig_media_id, status, approval, published_via')
    .eq('id', id).maybeSingle();
  return data;
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

export { handler as fetch };
