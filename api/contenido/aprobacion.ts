/**
 * Aprobación de una pieza por el cliente, con un enlace (20-dic-2026).
 *
 *   GET  ?token=…  → datos mínimos de la pieza para mostrarla (sin login)
 *   POST { token, decision: 'aprobar'|'cambios', comentario } → registra la respuesta
 *
 * El enlace es la única credencial (approval_token, uuid aleatorio que genera
 * el equipo desde la pieza). Solo expone lo que el cliente necesita revisar:
 * nada de notas internas, responsables ni métricas. Una vez respondido, el
 * enlace sigue mostrando la decisión pero no deja cambiarla — si el equipo
 * necesita otra ronda, genera un enlace nuevo.
 */
import { createClient } from '@supabase/supabase-js';
import { estadoTrasAprobacion } from '../../src/utils/contentAprobacion';

export const config = { runtime: 'edge' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supaUrl || !serviceKey) return json({ error: 'Falta config Supabase.' }, 500);
  const admin = createClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  const token = String(req.method === 'GET' ? new URL(req.url).searchParams.get('token') ?? '' : body.token ?? '');
  if (!UUID.test(token)) return json({ error: 'Enlace no válido.' }, 400);

  const { data: p } = await admin.from('content_pieces')
    .select('id, client_id, title, platform, format, caption, copy_text, hook, body, cta_text, script, media_url, media_urls, publish_date, approval, status, client_feedback, approval_date')
    .eq('approval_token', token).maybeSingle();
  if (!p) return json({ error: 'Este enlace ya no existe o fue reemplazado.' }, 404);
  const { data: cliente } = await admin.from('clients').select('name, primary_color').eq('id', p.client_id).maybeSingle();

  const respondida = p.approval === 'approved' || p.approval === 'rejected';

  if (req.method === 'GET') {
    return json({
      cliente: { nombre: cliente?.name ?? '', color: cliente?.primary_color ?? null },
      pieza: {
        titulo: p.title, plataforma: p.platform, formato: p.format,
        caption: p.caption || p.copy_text || '', hook: p.hook, cuerpo: p.body, cta: p.cta_text, guion: p.script,
        archivos: (Array.isArray(p.media_urls) && p.media_urls.length ? p.media_urls : p.media_url ? [p.media_url] : []),
        fechaPublicacion: p.publish_date,
      },
      respuesta: respondida ? { decision: p.approval === 'approved' ? 'aprobar' : 'cambios', comentario: p.client_feedback, fecha: p.approval_date } : null,
    });
  }

  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (respondida) return json({ error: 'Esta pieza ya fue respondida.' }, 409);
  const decision = body.decision === 'aprobar' ? 'aprobar' : body.decision === 'cambios' ? 'cambios' : null;
  if (!decision) return json({ error: 'Falta la decisión.' }, 400);
  const comentario = String(body.comentario ?? '').trim().slice(0, 4000);
  if (decision === 'cambios' && !comentario) return json({ error: 'Cuéntanos qué cambiarías.' }, 400);

  const ahora = new Date().toISOString();
  const estadoNuevo = estadoTrasAprobacion(p.status, decision === 'aprobar' ? 'aprobada' : 'cambios');
  const { error } = await admin.from('content_pieces').update({
    approval: decision === 'aprobar' ? 'approved' : 'rejected',
    // No retrocede una pieza programada o publicada (regla única en src/utils/contentAprobacion.ts).
    ...(estadoNuevo ? { status: estadoNuevo } : {}),
    client_feedback: comentario || null,
    approval_notes: decision === 'cambios' ? `Cliente pidió cambios: ${comentario}` : null,
    approval_date: ahora,
    approved_by: decision === 'aprobar' ? `Cliente (${cliente?.name ?? 'enlace'})` : null,
  }).eq('id', p.id);
  if (error) return json({ error: 'No se pudo guardar tu respuesta. Intenta de nuevo.' }, 500);
  return json({ ok: true, decision });
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
