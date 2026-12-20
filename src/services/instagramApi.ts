/**
 * Cliente del navegador para las acciones de Instagram orgánico
 * (api/meta/instagram.ts). Manda la sesión del usuario; el servidor decide
 * si puede tocar ese cliente. El token de Meta nunca pasa por aquí.
 */
import { supabase } from '@/services/supabase';

export interface MediaIG {
  id: string;
  caption: string | null;
  mediaType: string;
  productType: string | null;
  permalink: string;
  timestamp: string;
  thumbnail: string | null;
  pieza: { id: string; title: string } | null;
}

async function llamar<T>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<T> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  const jwt = data?.session?.access_token;
  if (!jwt) throw new Error('Tu sesión expiró. Vuelve a entrar.');
  const res = await fetch(ruta, {
    method: metodo,
    headers: { Authorization: `Bearer ${jwt}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error || `Error ${res.status}`);
  return json as T;
}

export const InstagramApi = {
  manychatUrl: (clientId: string) => llamar<{ url: string }>('GET', `/api/meta/instagram?accion=manychat&clientId=${encodeURIComponent(clientId)}`),
  media: (clientId: string) => llamar<{ media: MediaIG[] }>('GET', `/api/meta/instagram?clientId=${encodeURIComponent(clientId)}`),
  vincular: (pieceId: string, igMediaId: string) => llamar<{ ok: true; permalink: string; errores: string[] }>('POST', '/api/meta/instagram', { accion: 'vincular', pieceId, igMediaId }),
  desvincular: (pieceId: string) => llamar<{ ok: true }>('POST', '/api/meta/instagram', { accion: 'desvincular', pieceId }),
  sincronizar: (clientId: string, pieceId?: string) => llamar<{ piezas: number; importadas: number; errores: string[] }>('POST', '/api/meta/instagram', { accion: 'sincronizar', clientId, pieceId }),
  publicar: (pieceId: string) => llamar<{ estado: 'publicada' | 'procesando'; permalink?: string }>('POST', '/api/meta/instagram', { accion: 'publicar', pieceId }),
};

export interface EstadoInstagram {
  connected: boolean;
  username: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
}

export async function estadoInstagram(clientId: string): Promise<EstadoInstagram> {
  return llamar<EstadoInstagram>('GET', `/api/meta/instagram-status?clientId=${encodeURIComponent(clientId)}`);
}

/** Sube un archivo final al almacenamiento público y devuelve su URL directa (la que exige Instagram). */
export async function subirArchivoPieza(clientId: string, pieceId: string, file: File): Promise<string> {
  if (!supabase) throw new Error('Sin conexión a la base.');
  if (file.size > 50 * 1024 * 1024) throw new Error(`"${file.name}" pesa ${(file.size / 1048576).toFixed(0)} MB. El máximo es 50 MB: expórtalo más liviano.`);
  const limpio = file.name.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80);
  const ruta = `contenido/${clientId}/${pieceId}/${Date.now()}_${limpio}`;
  const { error } = await supabase.storage.from('client-assets').upload(ruta, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw new Error(`No se pudo subir "${file.name}": ${error.message}`);
  return supabase.storage.from('client-assets').getPublicUrl(ruta).data.publicUrl;
}
