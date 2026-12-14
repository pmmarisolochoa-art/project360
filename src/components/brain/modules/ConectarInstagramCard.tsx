import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Instagram, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/services/supabase';
import { toast } from '@/store/useToastStore';
import { withAlpha } from '@/utils/colorGenerator';

const REDIRECT_URI = 'https://project360-pearl.vercel.app/api/meta/oauth/callback';
/** Identificador de la configuración de login de Meta ("API de Instagram, inicio de sesión unificado"). */
const META_CONFIG_ID = '1703521464784279';

interface Estado {
  connected: boolean;
  username: string | null;
}

/**
 * "Conectar Instagram" por cliente — Fase 2 (14-dic-2026). Mientras Meta no
 * apruebe la revisión de la app, SOLO las cuentas agregadas a mano como
 * "Evaluador de Instagram" en el panel de Meta pueden completar esto.
 */
export function ConectarInstagramCard({ clientId, accent }: { clientId: string; accent: string }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    const metaResultado = searchParams.get('meta');
    if (metaResultado === 'ok') {
      toast.success('Instagram conectado correctamente.');
      const next = new URLSearchParams(searchParams);
      next.delete('meta');
      next.delete('detalle');
      setSearchParams(next, { replace: true });
    } else if (metaResultado === 'error') {
      toast.error(searchParams.get('detalle') || 'No se pudo conectar Instagram.');
      const next = new URLSearchParams(searchParams);
      next.delete('meta');
      next.delete('detalle');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let activo = true;
    (async () => {
      setLoading(true);
      try {
        const { data: sesion } = await supabase?.auth.getSession() ?? { data: { session: null } };
        const jwt = sesion?.session?.access_token;
        if (!jwt) { if (activo) { setEstado({ connected: false, username: null }); setLoading(false); } return; }
        const res = await fetch(`/api/meta/instagram-status?clientId=${clientId}`, {
          headers: { Authorization: `Bearer ${jwt}` },
        });
        const data = await res.json();
        if (activo) setEstado({ connected: !!data.connected, username: data.username ?? null });
      } catch {
        if (activo) setEstado({ connected: false, username: null });
      } finally {
        if (activo) setLoading(false);
      }
    })();
    return () => { activo = false; };
  }, [clientId]);

  const conectar = () => {
    const appId = import.meta.env.VITE_META_APP_ID as string | undefined;
    if (!appId) {
      toast.error('Falta configurar VITE_META_APP_ID — avísale al equipo técnico.');
      return;
    }
    const url = new URL('https://www.facebook.com/v21.0/dialog/oauth');
    url.searchParams.set('client_id', appId);
    url.searchParams.set('config_id', META_CONFIG_ID);
    url.searchParams.set('redirect_uri', REDIRECT_URI);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', clientId);
    window.location.href = url.toString();
  };

  if (loading) return null;

  if (estado?.connected) {
    return (
      <div className="flex items-center gap-2 text-[12px] rounded-[8px] px-3 py-2" style={{ background: withAlpha('#10B981', 0.12), color: '#34D399' }}>
        <CheckCircle2 className="h-3.5 w-3.5" />
        Instagram conectado{estado.username ? ` — @${estado.username}` : ''}
      </div>
    );
  }

  return (
    <button
      onClick={conectar}
      className="inline-flex items-center gap-2 text-[12px] font-semibold rounded-[8px] border px-3 py-2 hover:brightness-125"
      style={{ color: accent, borderColor: withAlpha(accent, 0.4), background: withAlpha(accent, 0.08) }}
    >
      <Instagram className="h-3.5 w-3.5" /> Conectar Instagram
    </button>
  );
}
