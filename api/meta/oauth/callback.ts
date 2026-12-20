/**
 * Callback de OAuth — "Conectar Instagram" por cliente (Fase 2, 14-dic-2026).
 *
 * Meta redirige aquí después de que alguien autoriza la app en el diálogo de
 * Instagram Login (la URL se arma en `ConectarInstagramCard.tsx`, con
 * `state` = el id del cliente de Project360 al que se va a asociar esta
 * cuenta de Instagram).
 *
 * Flujo (API de Instagram con LOGIN UNIFICADO — el mismo que abre el botón:
 * facebook.com/dialog/oauth + config_id; corregido el 19-dic-2026, antes
 * canjeaba por el camino de "Instagram Login", que es otro producto):
 *   1. `code` → token: GET graph.facebook.com/oauth/access_token (App ID/secret de Meta)
 *   2. GET graph.facebook.com/me/assigned_instagram_accounts → id de la cuenta de IG
 *   3. GET graph.facebook.com/{ig-id}?fields=username (solo para mostrar)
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
const GRAPH_VERSION = 'v21.0';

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
    // 19-dic-2026: corregido a "Instagram API con login unificado". El botón
    // (ConectarInstagramCard) abre facebook.com/dialog/oauth con config_id, y
    // ese `code` SOLO se canjea en graph.facebook.com con el App ID/secret de
    // Meta — la versión anterior lo canjeaba en api.instagram.com (producto
    // "Instagram Login", otro distinto) y habría fallado en el primer clic.
    // Doc: developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication
    // Los datos (insights, publicar) también van por graph.facebook.com.

    // 1. Code → token (usuario del sistema de integración; su vencimiento
    //    depende de la configuración de login, por eso expires_in es opcional)
    const tokenUrl = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', appId);
    tokenUrl.searchParams.set('client_secret', appSecret);
    tokenUrl.searchParams.set('redirect_uri', REDIRECT_URI);
    tokenUrl.searchParams.set('code', code);
    const tokenRes = await fetch(tokenUrl);
    const tok = await tokenRes.json();
    if (!tokenRes.ok || !tok.access_token) {
      console.error('[meta-oauth] fallo intercambiando code', tok);
      // El motivo de Meta (sin tokens) va al aviso: sin él no se puede diagnosticar.
      const motivo = String(tok?.error?.message ?? tok?.error_message ?? tok?.error ?? '').slice(0, 200);
      return volver(clientId, 'error', `No se pudo intercambiar el código de autorización. Meta dice: ${motivo || 'sin detalle'}`);
    }

    // 1b. Si es un token de usuario corto, pasarlo a largo (60 días). Con el
    //     login de usuario del sistema esto falla y se conserva el original.
    let accessToken: string = tok.access_token;
    let expiresIn: number | undefined = tok.expires_in;
    try {
      const largoUrl = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`);
      largoUrl.searchParams.set('grant_type', 'fb_exchange_token');
      largoUrl.searchParams.set('client_id', appId);
      largoUrl.searchParams.set('client_secret', appSecret);
      largoUrl.searchParams.set('fb_exchange_token', accessToken);
      const lr = await fetch(largoUrl);
      const lj = await lr.json();
      if (lr.ok && lj.access_token) { accessToken = lj.access_token; expiresIn = lj.expires_in; }
    } catch { /* se queda el token original */ }
    const t = encodeURIComponent(accessToken);

    // 2. Cuenta de Instagram. La app usa "Inicio de sesión con Facebook para
    //    empresas" (20-dic-2026, visto en el panel de Meta): la cuenta cuelga de
    //    una Página de Facebook → /me/accounts. Si no aparece por ahí (login de
    //    usuario del sistema), se prueba /me/assigned_instagram_accounts.
    let igId: string | undefined;
    let username: string | undefined;
    const paginasRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/me/accounts?fields=name,instagram_business_account{id,username}&limit=100&access_token=${t}`);
    const paginas = await paginasRes.json();
    const conIg = (paginas?.data ?? []).filter((p: any) => p?.instagram_business_account?.id);
    if (conIg.length) {
      igId = conIg[0].instagram_business_account.id;
      username = conIg[0].instagram_business_account.username;
      if (conIg.length > 1) console.warn('[meta-oauth] varias páginas con Instagram, se toma la primera', conIg.map((p: any) => p.name));
    } else {
      const asigRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/me/assigned_instagram_accounts?access_token=${t}`);
      const asig = await asigRes.json();
      igId = asig?.data?.[0]?.id;
      username = asig?.data?.[0]?.username;
      if (!igId) {
        console.error('[meta-oauth] sin cuenta de Instagram', { paginas, asig });
        const motivo = String(paginas?.error?.message ?? asig?.error?.message ?? '').slice(0, 160);
        return volver(clientId, 'error', `Se autorizó, pero Meta no devolvió ninguna cuenta de Instagram. Revisa que al aceptar marcaste tu Página y tu Instagram.${motivo ? ' Meta dice: ' + motivo : ''}`);
      }
    }

    // 3. Username (solo para mostrar)
    if (!username) {
      const perfilRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${igId}?fields=id,username&access_token=${t}`);
      const perfilJson = await perfilRes.json();
      if (!perfilRes.ok) console.warn('[meta-oauth] no se pudo leer username', perfilJson);
      username = perfilJson?.username;
    }
    const perfil = { id: igId, username };
    const largo = { access_token: accessToken, expires_in: expiresIn };

    // 4. Guardar la conexión
    const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supaUrl || !serviceKey) return texto('Falta configuración de Supabase.', 500);
    const admin = createClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const expiresAt = largo.expires_in
      ? new Date(Date.now() + Number(largo.expires_in) * 1000).toISOString()
      : null;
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
