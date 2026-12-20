/**
 * Estado de conexión de Instagram orgánico por cliente (Fase 2, 14-dic-2026).
 * El navegador nunca ve el access_token — solo si está conectado y el username.
 *
 * Requiere en Vercel: SUPABASE_SERVICE_ROLE_KEY, VITE_SUPABASE_URL.
 */

import { createClient } from '@supabase/supabase-js';
import { callerCanAccessClient } from './_lib/clientAccess';

export const config = { runtime: 'edge' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);

  const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supaUrl || !serviceKey) return json({ error: 'Falta config Supabase.' }, 500);

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'No autorizado.' }, 401);

  const admin = createClient(supaUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: caller, error: callerErr } = await admin.auth.getUser(token);
  if (callerErr || !caller?.user) return json({ error: 'Sesión inválida.' }, 401);

  const clientId = new URL(req.url).searchParams.get('clientId')?.trim() || '';
  if (!clientId) return json({ error: 'Falta clientId.' }, 400);

  const autorizado = await callerCanAccessClient(admin, caller.user.id, clientId);
  if (!autorizado) return json({ error: 'No tienes acceso a este cliente.' }, 403);

  const { data: conexion } = await admin
    .from('meta_instagram_connections')
    .select('ig_username, connected_at, token_expires_at, last_sync_at, last_sync_error')
    .eq('client_id', clientId)
    .maybeSingle();

  return json({
    connected: !!conexion,
    username: conexion?.ig_username ?? null,
    connectedAt: conexion?.connected_at ?? null,
    expiresAt: conexion?.token_expires_at ?? null,
    lastSyncAt: conexion?.last_sync_at ?? null,
    lastSyncError: conexion?.last_sync_error ?? null,
  });
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
