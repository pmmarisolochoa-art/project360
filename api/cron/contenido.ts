/**
 * Cron de Contenido (20-dic-2026).
 *
 *  ?modo=publicar  → publica las piezas programadas cuya hora ya llegó y
 *                    captura las historias activas (viven solo 24 h).
 *                    Lo llama Supabase (pg_cron + pg_net) cada 10 min, con el
 *                    header x-contenido-secret = CONTENIDO_CRON_SECRET. Se hizo
 *                    así porque el plan Hobby de Vercel solo permite crons
 *                    diarios y programar a una hora exige más frecuencia.
 *  ?modo=todo      → además sincroniza las métricas de todas las piezas
 *                    vinculadas. Lo llama Vercel Cron 1 vez al día
 *                    (Authorization: Bearer CRON_SECRET).
 *
 * Cada pieza se RESERVA antes de publicarse (publicarPieza → reservaPublicacion):
 * si dos corridas coinciden, solo una publica (auditoría 22-dic, R-59).
 *
 * Una publicación que falla NO se reintenta sola: queda con publish_error,
 * se ve en la app y se avisa por correo a la dueña de la agencia.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { capturarHistorias, getConexion, publicarPieza, PublicacionEnCurso, sincronizarCliente } from '../meta/_lib/instagram.js';
import { clasificarPiezas } from '../meta/_lib/clasificar.js';

async function handler(req: Request): Promise<Response> {
  const auth = req.headers.get('authorization') || '';
  const secretoSupa = req.headers.get('x-contenido-secret') || '';
  const okVercel = !!process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
  const okSupa = !!process.env.CONTENIDO_CRON_SECRET && secretoSupa === process.env.CONTENIDO_CRON_SECRET;
  if (!okVercel && !okSupa) return json({ error: 'No autorizado.' }, 401);

  const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supaUrl || !serviceKey) return json({ error: 'Falta config Supabase.' }, 500);
  const admin = createClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const modo = new URL(req.url).searchParams.get('modo') === 'todo' ? 'todo' : 'publicar';
  const informe: Record<string, unknown> = { modo };

  // 1. Publicaciones programadas que ya tocan (o reels que quedaron procesando)
  const { data: pendientes } = await admin.from('content_pieces')
    .select('id, client_id, title, format, caption, copy_text, media_url, media_urls, cover_url, ig_container_id')
    .eq('status', 'scheduled')
    // Sin aprobación no sale nunca (29-dic-2026): ni aunque alguien la deje
    // "programada" a mano. Aprobar es de la dueña (contenido_aprobar_programar).
    .eq('approval', 'approved')
    .lte('publish_at', new Date().toISOString())
    .or('publish_error.is.null,publish_error.eq.')
    .is('ig_media_id', null)
    .limit(10);
  const publicadas: string[] = [];
  const fallidas: string[] = [];
  const enCurso: string[] = [];
  for (const p of pendientes ?? []) {
    try {
      const r = await publicarPieza(admin, p, 20000);
      if (r.estado === 'publicada') publicadas.push(p.title);
    } catch (e) {
      // Otra corrida (o una persona) la está publicando: no es un fallo, no se avisa.
      if (e instanceof PublicacionEnCurso) { enCurso.push(p.title); continue; }
      fallidas.push(`${p.title}: ${(e as Error).message}`);
      await avisarFallo(admin, p.client_id, p.title, (e as Error).message);
    }
  }
  informe.publicadas = publicadas;
  informe.fallidas = fallidas;
  informe.enCurso = enCurso;

  // 2. Historias: cada pasada (10 min). Meta solo las entrega mientras viven
  //    24 h; si se esperara al cron diario, las de la tarde se perderían.
  if (modo === 'publicar') {
    const { data: conexiones } = await admin.from('meta_instagram_connections').select('client_id');
    const historias: Record<string, unknown> = {};
    for (const { client_id } of conexiones ?? []) {
      try {
        const c = await getConexion(admin, client_id);
        if (c) historias[client_id] = await capturarHistorias(admin, client_id, c);
      } catch (e) { historias[client_id] = { error: (e as Error).message }; }
    }
    informe.historias = historias;

    // Clasificación de hooks y CTA de piezas nuevas (lote pequeño por pasada).
    const clasificadas: Record<string, unknown> = {};
    for (const { client_id } of conexiones ?? []) {
      try { clasificadas[client_id] = await clasificarPiezas(admin, client_id); }
      catch (e) { clasificadas[client_id] = { error: (e as Error).message }; }
    }
    informe.clasificadas = clasificadas;
  }

  // 3. Métricas diarias (incluye historias, dentro de sincronizarCliente)
  if (modo === 'todo') {
    const { data: conexiones } = await admin.from('meta_instagram_connections').select('client_id');
    const sync: Record<string, unknown> = {};
    for (const c of conexiones ?? []) {
      try { sync[c.client_id] = await sincronizarCliente(admin, c.client_id); }
      catch (e) { sync[c.client_id] = { error: (e as Error).message }; }
    }
    informe.sincronizacion = sync;
  }

  return json(informe);
}

async function avisarFallo(admin: SupabaseClient, clientId: string, titulo: string, motivo: string): Promise<void> {
  try {
    const key = process.env.RESEND_API_KEY;
    if (!key) return;
    const { data: cliente } = await admin.from('clients').select('name, agency_id').eq('id', clientId).maybeSingle();
    const { data: agencia } = await admin.from('agencies').select('owner_id').eq('id', cliente?.agency_id ?? '').maybeSingle();
    if (!agencia?.owner_id) return;
    const { data: u } = await admin.auth.admin.getUserById(agencia.owner_id);
    const to = u?.user?.email;
    if (!to) return;
    const app = process.env.APP_URL || 'https://project360-pearl.vercel.app';
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || 'Project360 <onboarding@resend.dev>',
        to: [to],
        subject: `No se publicó "${titulo}" (${cliente?.name ?? 'cliente'})`,
        html: `<p>La publicación programada <strong>${esc(titulo)}</strong> de <strong>${esc(cliente?.name ?? '')}</strong> no salió en Instagram.</p>
               <p><strong>Motivo:</strong> ${esc(motivo)}</p>
               <p>No se reintentará sola. Corrige la pieza y vuelve a programarla o publícala desde
               <a href="${app}/client/${clientId}/content">Project360</a>.</p>`,
      }),
    });
  } catch (e) {
    console.error('[cron/contenido] no se pudo avisar el fallo', e);
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

export { handler as fetch };
