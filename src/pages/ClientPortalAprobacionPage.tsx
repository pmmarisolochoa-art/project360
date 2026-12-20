import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, PencilLine, Loader2 } from 'lucide-react';
import { BRAND } from '@/config/brand';

/**
 * Vista pública para que el CLIENTE apruebe una pieza o pida cambios, sin
 * cuenta (20-dic-2026). /client-portal/aprobar/:token
 *
 * No lee la base: pasa por api/contenido/aprobacion.ts, que solo devuelve lo
 * que el cliente necesita ver (nada de notas internas ni responsables).
 */
interface Datos {
  cliente: { nombre: string; color: string | null };
  pieza: {
    titulo: string; plataforma: string; formato: string; caption: string;
    hook?: string | null; cuerpo?: string | null; cta?: string | null; guion?: string | null;
    archivos: string[]; fechaPublicacion?: string | null;
  };
  respuesta: { decision: 'aprobar' | 'cambios'; comentario?: string | null; fecha?: string | null } | null;
}

const FORMATO: Record<string, string> = { reel: 'Reel', post: 'Post', story: 'Historia', video: 'Video', carousel: 'Carrusel', short: 'Short' };
const esVideo = (u: string) => /\.(mp4|mov|m4v)(\?|$)/i.test(u);

export function ClientPortalAprobacionPage() {
  const { token } = useParams();
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modo, setModo] = useState<'ver' | 'cambios'>('ver');
  const [comentario, setComentario] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    fetch(`/api/contenido/aprobacion?token=${encodeURIComponent(token ?? '')}`)
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'No se pudo abrir el enlace.'); setDatos(j); })
      .catch((e) => setError(e.message));
  }, [token]);

  const responder = async (decision: 'aprobar' | 'cambios') => {
    if (decision === 'cambios' && !comentario.trim()) { setError('Cuéntanos qué cambiarías.'); return; }
    setEnviando(true); setError(null);
    try {
      const r = await fetch('/api/contenido/aprobacion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, decision, comentario }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo enviar.');
      setDatos((d) => (d ? { ...d, respuesta: { decision, comentario, fecha: new Date().toISOString() } } : d));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const color = datos?.cliente.color || '#8B5CF6';

  if (!datos) {
    return (
      <div className="min-h-screen bg-bg-base flex items-center justify-center p-6 text-text-secondary">
        {error ? <div className="max-w-sm text-center">{error}</div> : <Loader2 className="h-5 w-5 animate-spin" />}
      </div>
    );
  }

  const { pieza, respuesta } = datos;
  return (
    <div className="min-h-screen bg-bg-base text-text-primary">
      <div className="mx-auto max-w-xl p-5 space-y-5">
        <header className="pt-4">
          <div className="text-[11px] uppercase tracking-[0.2em]" style={{ color }}>{datos.cliente.nombre}</div>
          <h1 className="text-xl font-bold mt-1">{pieza.titulo}</h1>
          <div className="text-[12px] text-text-muted mt-1">
            {FORMATO[pieza.formato] ?? pieza.formato} · {pieza.plataforma.charAt(0).toUpperCase() + pieza.plataforma.slice(1)}
            {pieza.fechaPublicacion ? ` · sale el ${new Date(pieza.fechaPublicacion).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' })}` : ''}
          </div>
        </header>

        {pieza.archivos.length > 0 && (
          <div className={pieza.archivos.length > 1 ? 'flex gap-2 overflow-x-auto snap-x' : ''}>
            {pieza.archivos.map((u) => (
              <div key={u} className={pieza.archivos.length > 1 ? 'snap-center shrink-0 w-4/5' : ''}>
                {esVideo(u)
                  ? <video src={u} controls playsInline className="w-full rounded-xl bg-black max-h-[70vh]" />
                  : <img src={u} alt="" className="w-full rounded-xl" />}
              </div>
            ))}
          </div>
        )}

        {(pieza.hook || pieza.cuerpo || pieza.cta) && (
          <section className="rounded-xl border border-border-subtle bg-bg-surface p-4 space-y-3 text-[14px]">
            {pieza.hook && <Bloque titulo="Inicio (hook)" texto={pieza.hook} />}
            {pieza.cuerpo && <Bloque titulo="Desarrollo" texto={pieza.cuerpo} />}
            {pieza.cta && <Bloque titulo="Cierre" texto={pieza.cta} />}
          </section>
        )}

        {pieza.caption && (
          <section className="rounded-xl border border-border-subtle bg-bg-surface p-4">
            <div className="text-[11px] uppercase tracking-wider text-text-muted mb-2">Texto de la publicación</div>
            <div className="text-[14px] whitespace-pre-wrap leading-relaxed">{pieza.caption}</div>
          </section>
        )}

        {respuesta ? (
          <div className="rounded-xl p-4 text-[14px]" style={{ background: respuesta.decision === 'aprobar' ? 'rgba(16,185,129,0.12)' : 'rgba(249,115,22,0.12)' }}>
            <div className="font-semibold flex items-center gap-2">
              {respuesta.decision === 'aprobar' ? <><CheckCircle2 className="h-4 w-4 text-status-success" /> Aprobaste esta pieza. ¡Gracias!</> : <><PencilLine className="h-4 w-4" /> Enviaste tus cambios. El equipo ya los ve.</>}
            </div>
            {respuesta.comentario && <div className="mt-2 text-text-secondary whitespace-pre-wrap">“{respuesta.comentario}”</div>}
          </div>
        ) : modo === 'ver' ? (
          <div className="grid grid-cols-2 gap-3 pb-8">
            <button onClick={() => setModo('cambios')} disabled={enviando}
              className="rounded-xl border border-border-default py-3 text-[14px] font-semibold hover:bg-bg-elevated">
              Pedir cambios
            </button>
            <button onClick={() => void responder('aprobar')} disabled={enviando}
              className="rounded-xl py-3 text-[14px] font-semibold text-white hover:brightness-110 disabled:opacity-60" style={{ background: color }}>
              {enviando ? 'Enviando…' : 'Aprobar'}
            </button>
          </div>
        ) : (
          <div className="space-y-3 pb-8">
            <textarea value={comentario} onChange={(e) => setComentario(e.target.value)} rows={5} autoFocus
              placeholder="¿Qué cambiarías? Sé lo más concreto posible."
              className="w-full rounded-xl border border-border-default bg-bg-surface p-3 text-[14px] outline-none" />
            <div className="grid grid-cols-2 gap-3">
              <button onClick={() => setModo('ver')} className="rounded-xl border border-border-default py-3 text-[14px]">Volver</button>
              <button onClick={() => void responder('cambios')} disabled={enviando}
                className="rounded-xl py-3 text-[14px] font-semibold text-white disabled:opacity-60" style={{ background: color }}>
                {enviando ? 'Enviando…' : 'Enviar cambios'}
              </button>
            </div>
          </div>
        )}

        {error && <div className="text-[13px] text-status-danger">{error}</div>}
        <footer className="text-center text-[11px] text-text-muted pb-6">{BRAND.name}</footer>
      </div>
    </div>
  );
}

function Bloque({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-text-muted mb-1">{titulo}</div>
      <div className="whitespace-pre-wrap leading-relaxed">{texto}</div>
    </div>
  );
}
