import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Instagram, CheckCircle2, RefreshCw, Loader2, AlertTriangle } from 'lucide-react';
import { InstagramApi } from '@/services/instagramApi';
import { ContentMetricsRepo, ContentRepo } from '@/services/repositories';
import { useContentStore } from '@/store/useContentStore';
import { useContentMetricsStore } from '@/store/useContentMetricsStore';
import { supabase } from '@/services/supabase';
import { toast } from '@/store/useToastStore';
import { withAlpha } from '@/utils/colorGenerator';

const REDIRECT_URI = 'https://project360-pearl.vercel.app/api/meta/oauth/callback';
/** Identificador de la configuración de login de Meta ("API de Instagram, inicio de sesión unificado"). */
const META_CONFIG_ID = '1703521464784279';

interface Estado {
  connected: boolean;
  username: string | null;
  lastSyncAt?: string | null;
  lastSyncError?: string | null;
  expiresAt?: string | null;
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
  const [sincronizando, setSincronizando] = useState(false);
  const replaceMetrics = useContentMetricsStore((s) => s.replaceForPieces);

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
        if (activo) setEstado({ connected: !!data.connected, username: data.username ?? null, lastSyncAt: data.lastSyncAt ?? null, lastSyncError: data.lastSyncError ?? null, expiresAt: data.expiresAt ?? null });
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

  /** "Actualizar ahora": trae las métricas de todas las piezas vinculadas del cliente. */
  const actualizar = async (silencioso = false) => {
    setSincronizando(true);
    try {
      const r = await InstagramApi.sincronizar(clientId);
      // Trae las piezas (incluidas las publicaciones recién importadas) y sus métricas.
      const piezas = await ContentRepo.listByClient(clientId);
      const store = useContentStore.getState();
      store.addMany(piezas);
      for (const p of piezas) store.replaceLocal(p);
      const ids = piezas.filter((p) => p.igMediaId).map((p) => p.id);
      replaceMetrics(ids, await ContentMetricsRepo.listByPieceIds(ids));
      setEstado((e) => (e ? { ...e, lastSyncAt: new Date().toISOString(), lastSyncError: r.errores[0] ?? null } : e));
      if (r.errores.length) toast.error(`Instagram: ${r.errores[0]}`);
      else if (!silencioso || r.importadas) {
        toast.success(r.importadas
          ? `${r.importadas} publicación(es) nuevas traídas de Instagram · métricas de ${r.piezas} pieza(s) al día`
          : `Métricas de ${r.piezas} pieza(s) actualizadas`);
      }
    } catch (e) {
      if (!silencioso) toast.error((e as Error).message);
    } finally {
      setSincronizando(false);
    }
  };

  // Se gestiona solo: al abrir Contenido, si la última actualización tiene más
  // de 6 horas (o nunca hubo), trae publicaciones y métricas sin pedir clic.
  useEffect(() => {
    if (!estado?.connected) return;
    const ultima = estado.lastSyncAt ? new Date(estado.lastSyncAt).getTime() : 0;
    if (Date.now() - ultima > 6 * 3600 * 1000) void actualizar(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado?.connected]);

  if (loading) return null;

  if (estado?.connected) {
    const vence = estado.expiresAt ? new Date(estado.expiresAt) : null;
    const venceProntoDias = vence ? Math.ceil((vence.getTime() - Date.now()) / 86400000) : null;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 text-[12px] rounded-[8px] px-3 py-2" style={{ background: withAlpha('#10B981', 0.12), color: '#34D399' }}>
          <CheckCircle2 className="h-3.5 w-3.5" />
          Instagram conectado{estado.username ? ` — @${estado.username}` : ''}
        </div>
        <button
          onClick={() => void actualizar()}
          disabled={sincronizando}
          title={estado.lastSyncAt ? `Última actualización: ${new Date(estado.lastSyncAt).toLocaleString('es-CO')}` : 'Aún no se ha actualizado'}
          className="inline-flex items-center gap-1.5 text-[12px] rounded-[8px] border px-3 py-2 hover:brightness-125 disabled:opacity-50"
          style={{ color: accent, borderColor: withAlpha(accent, 0.4), background: withAlpha(accent, 0.08) }}
        >
          {sincronizando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Actualizar ahora
        </button>
        {venceProntoDias !== null && venceProntoDias <= 7 && (
          <div className="flex items-center gap-1.5 text-[12px] rounded-[8px] px-3 py-2" style={{ background: withAlpha('#F59E0B', 0.12), color: '#FBBF24' }}>
            <AlertTriangle className="h-3.5 w-3.5" />
            {venceProntoDias <= 0 ? 'El permiso de Instagram venció: vuelve a conectar.' : `El permiso de Instagram vence en ${venceProntoDias} día(s): vuelve a conectar.`}
          </div>
        )}
        {estado.lastSyncError && (
          <div className="flex items-center gap-1.5 text-[11px] text-status-danger" title={estado.lastSyncError}>
            <AlertTriangle className="h-3.5 w-3.5" /> Última actualización con errores
          </div>
        )}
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
