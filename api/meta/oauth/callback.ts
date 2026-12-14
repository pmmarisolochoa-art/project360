/**
 * Callback de OAuth — "Conectar Instagram" por cliente (Fase 2, 14-dic-2026).
 *
 * Meta redirige aquí después de que alguien autoriza la app en el diálogo de
 * Instagram Login (la URL se arma en `ConectarInstagramCard.tsx`, con
 * `state` = el id del cliente de Project360 al que se va a asociar esta
 * cuenta de Instagram).
 *
 * Flujo (API de Instagram con Instagram Login — dominio `instagram.com`, NO
 * `facebook.com`, porque el caso de uso de la app es "Instagram API" con
 * login unificado, no Facebook Login clásico):
 *   1. `code` → token de corta duración: POST api.instagram.com/oauth/access_token
 *   2. Token corto → token de LARGA duración (60 días): GET graph.instagram.com/access_token
 *   3. Con el token largo, `GET graph.instagram.com/me` da el id + username
 *      de la cuenta de Instagram — el mismo que se usa luego para pedir
 *      insights de sus publicaciones.
 *   4. Se guarda en `meta_instagram_connections` (service role, sin RLS
 *      expuesta) y se redirige de vuelta a la pestaña Resultados del cliente.
 *
 * ⚠️ ESTADO (14-dic-2026): escrito contra la documentación pública de Meta,
 * SIN probarse todavía con una cuenta real completando el diálogo de
 * principio a fin (solo se probó el token de prueba generado a mano desde
 * el panel de Meta, que es un camino distinto). La primera vez que alguien
 * le dé clic real a "Conectar Instagram", revisar los logs de Vercel si algo
 * falla — es el punto más probable de necesitar un ajuste.
 *
 * Riesgo aceptado: `state` es el client_id en texto plano, sin firmar. Un
 * `code` robado solo sirve una vez y solo si alguien completó el consentimiento
 * real en Instagram — en el peor caso, conecta la cuenta equivocada a un
 * cliente (dato mal asociado), no hay fuga de credenciales de terceros.
 *
 * Requiere en Vercel: META_APP_ID, META_APP_SECRET, SUPABASE_SERVICE_ROLE_KEY,
 *   VITE_SUPABASE_URL.
 */

import { createClient } from '@supabase/supabase-js';

export const config = { runtime: 'edge' };

const REDIRECT_URI = 'https://project360-pearl.vercel.app/api/meta/oauth/callback';

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const clientId = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  if (errorParam) {
    return volver(clientId, 'error', `Instagram: ${errorParam}`);
  }
  if (!code || !clientId) {
    return texto('Faltan parámetros (code/state) en la redirección de Meta.', 400);
  }

  const appId = process.env.META_APP_ID || process.env.VITE_META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret) return texto('Falta META_APP_ID (o VITE_META_APP_ID) / META_APP_SECRET en el servidor.', 503);

  try {
    // 1. Code → token corto
    const form = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      grant_type: 'authorization_code',
      redirect_uri: REDIRECT_URI,
      code,
    });
    const corteRes = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    const corto = await corteRes.json();
    if (!corteRes.ok || !corto.access_token) {
      console.error('[meta-oauth] fallo intercambiando code', corto);
      return volver(clientId, 'error', 'No se pudo intercambiar el código de autorización.');
    }

    // 2. Token corto → token largo (60 días)
    const largoUrl = `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(appSecret)}&access_token=${encodeURIComponent(corto.access_token)}`;
    const largoRes = await fetch(largoUrl);
    const largo = await largoRes.json();
    if (!largoRes.ok || !largo.access_token) {
      console.error('[meta-oauth] fallo generando token largo', largo);
      return volver(clientId, 'error', 'No se pudo generar el token de larga duración.');
    }

    // 3. Perfil de la cuenta conectada
    const perfilRes = await fetch(`https://graph.instagram.com/v21.0/me?fields=id,username&access_token=${encodeURIComponent(largo.access_token)}`);
    const perfil = await perfilRes.json();
    if (!perfilRes.ok || !perfil.id) {
      console.error('[meta-oauth] fallo leyendo perfil', perfil);
      return volver(clientId, 'error', 'Se autorizó, pero no se pudo leer el perfil de Instagram.');
    }

    // 4. Guardar la conexión
    const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supaUrl || !serviceKey) return texto('Falta configuración de Supabase.', 500);
    const admin = createClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const expiresAt = new Date(Date.now() + (Number(largo.expires_in ?? 5184000) * 1000)).toISOString();
    const { error: dbError } = await admin.from('meta_instagram_connections').upsert({
      client_id: clientId,
      ig_business_id: perfil.id,
      ig_username: perfil.username ?? null,
      access_token: largo.access_token,
      token_expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'client_id' });

    if (dbError) {
      console.error('[meta-oauth] fallo guardando conexión', dbError);
      return volver(clientId, 'error', 'Se conectó con Meta, pero no se pudo guardar en la base.');
    }

    return volver(clientId, 'ok', perfil.username ?? '');
  } catch (err) {
    console.error('[meta-oauth] error inesperado', err);
    return volver(clientId, 'error', 'Error inesperado conectando Instagram.');
  }
}

function volver(clientId: string | null, estado: 'ok' | 'error', detalle: string): Response {
  const destino = clientId
    ? `https://project360-pearl.vercel.app/client/${clientId}/content?meta=${estado}&detalle=${encodeURIComponent(detalle)}`
    : `https://project360-pearl.vercel.app/?meta=${estado}`;
  return new Response(null, { status: 302, headers: { Location: destino } });
}

function texto(msg: string, status: number): Response {
  return new Response(msg, { status, headers: { 'Content-Type': 'text/plain' } });
}
