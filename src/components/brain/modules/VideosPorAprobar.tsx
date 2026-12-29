import { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Loader2, AlertTriangle } from 'lucide-react';
import type { ContentPiece } from '@/types/content';
import { useContentStore } from '@/store/useContentStore';
import { useAuthStore } from '@/store/useAuthStore';
import { getContentPiece } from '@/services/repositories';
import { supabase } from '@/services/supabase';
import { toast } from '@/store/useToastStore';
import { withAlpha } from '@/utils/colorGenerator';

/**
 * "Videos por aprobar" (29-dic-2026).
 *
 * El equipo entrega el video final por la API (/api/v1/content/video) y la
 * pieza queda en revisión, pendiente y SIN programar. Aquí la dueña lo ve, lo
 * reproduce y lo aprueba con un toque: recién entonces queda programada y el
 * publicador (cada 10 min) la saca a la hora pedida.
 *
 * Pensado para el celular: una tarjeta por video, a lo ancho, botón grande.
 * La regla de la hora vencida y de quién puede aprobar vive en la base
 * (contenido_aprobar_programar); aquí solo se explica lo que respondió.
 */

const ZONA = 'America/Bogota';

const horaBogota = (iso: string) =>
  new Intl.DateTimeFormat('es-CO', {
    timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
  }).format(new Date(iso));

/** "2026-12-30T19:00" en hora de Bogotá → ISO. */
const desdeInputBogota = (v: string) => new Date(`${v}:00-05:00`).toISOString();

/** ISO → valor de <input type="datetime-local"> en hora de Bogotá. */
const aInputBogota = (iso: string) => {
  const d = new Date(new Date(iso).getTime() - 5 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
};

export function esVideoPorAprobar(p: ContentPiece): boolean {
  const video = p.mediaUrl || p.mediaUrls?.[0];
  return !!video && !p.igMediaId && p.status !== 'published' && p.approval !== 'approved' && p.status === 'review';
}

export function VideosPorAprobar({ pieces, accent }: { pieces: ContentPiece[]; accent: string }) {
  const role = useAuthStore((s) => s.role);
  const pendientes = useMemo(
    () => pieces.filter(esVideoPorAprobar).sort((a, b) => (a.publishAt ?? '').localeCompare(b.publishAt ?? '')),
    [pieces],
  );
  const fallidas = useMemo(() => pieces.filter((p) => p.status === 'scheduled' && !!p.publishError), [pieces]);

  if (!pendientes.length && !fallidas.length) return null;

  return (
    <section className="rounded-[14px] border p-3 sm:p-4 space-y-3" style={{ borderColor: withAlpha(accent, 0.35), background: withAlpha(accent, 0.05) }}>
      {fallidas.map((p) => (
        <div key={p.id} className="flex gap-2 rounded-[10px] border border-status-danger/40 bg-status-danger/10 p-3 text-[13px]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-status-danger mt-0.5" />
          <div><strong>No se publicó «{p.title}».</strong> {p.publishError} No se reintenta sola: corrígela y vuelve a aprobarla.</div>
        </div>
      ))}
      {pendientes.length > 0 && (
        <>
          <h3 className="heading text-[15px] font-bold">
            Videos por aprobar <span className="text-text-muted font-normal">({pendientes.length})</span>
          </h3>
          <p className="text-[12px] text-text-secondary -mt-2">
            Nada sale a Instagram hasta que lo apruebes. Si después cambian el video o el caption, vuelve a pedir tu aprobación.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {pendientes.map((p) => (
              <TarjetaVideo key={p.id} piece={p} accent={accent} puedeAprobar={role === 'owner'} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function TarjetaVideo({ piece, accent, puedeAprobar }: { piece: ContentPiece; accent: string; puedeAprobar: boolean }) {
  const replaceLocal = useContentStore((s) => s.replaceLocal);
  const [ocupado, setOcupado] = useState(false);
  const vencida = !piece.publishAt || new Date(piece.publishAt).getTime() < Date.now() + 5 * 60 * 1000;
  const [nuevaHora, setNuevaHora] = useState(piece.publishAt ? aInputBogota(piece.publishAt) : '');
  const [cambiarHora, setCambiarHora] = useState(false);
  const video = piece.mediaUrl || piece.mediaUrls?.[0] || '';
  const pideHora = vencida || cambiarHora;

  const aprobar = async () => {
    if (!supabase) return;
    if (pideHora && !nuevaHora) { toast.error('Elige la nueva fecha y hora.'); return; }
    setOcupado(true);
    try {
      const { error } = await supabase.rpc('contenido_aprobar_programar', {
        p_pieza: piece.id,
        p_publish_at: pideHora ? desdeInputBogota(nuevaHora) : null,
      });
      if (error) {
        const m = error.message || '';
        if (m.includes('hora_vencida')) throw new Error('Esa hora ya pasó o falta menos de 5 minutos. Elige otra.');
        if (m.includes('solo_la_duena_aprueba')) throw new Error('Solo la dueña de la agencia puede aprobar.');
        if (m.includes('pieza_sin_video')) throw new Error('La pieza no tiene video.');
        if (m.includes('pieza_ya_publicada')) throw new Error('Esta pieza ya está publicada.');
        throw new Error(m);
      }
      const fresca = await getContentPiece(piece.id);
      if (fresca) replaceLocal(fresca);
      toast.success(`Aprobada. Sale el ${horaBogota(fresca?.publishAt ?? desdeInputBogota(nuevaHora))}.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <article className="rounded-[12px] border border-border-default bg-bg-surface overflow-hidden flex flex-col">
      <video src={video} controls playsInline preload="metadata" className="w-full h-[42vh] sm:h-auto sm:aspect-[9/16] sm:max-h-[60vh] bg-black object-contain" />
      <div className="p-3 space-y-2 flex-1 flex flex-col">
        <div className="flex gap-3">
          {piece.coverUrl ? (
            <a href={piece.coverUrl} target="_blank" rel="noreferrer" className="shrink-0" title="Ver la portada completa">
              <img src={piece.coverUrl} alt={`Portada de ${piece.title}`} className="w-16 aspect-[9/16] rounded-[6px] object-cover border border-border-default" />
              <span className="block text-center text-[10px] text-text-muted mt-0.5">Portada</span>
            </a>
          ) : null}
          <div className="min-w-0 space-y-1.5">
            <div className="text-[14px] font-semibold leading-snug">{piece.title}</div>
            {!piece.coverUrl && (
              <div className="flex gap-1.5 rounded-[8px] border border-status-warning/40 bg-status-warning/10 px-2 py-1.5 text-[12px] leading-snug">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-status-warning mt-0.5" />
                <span><strong>Sin portada.</strong> Instagram usará un cuadro cualquiera del video.</span>
              </div>
            )}
          </div>
        </div>
        <div className={`flex items-center gap-1.5 text-[12px] ${vencida ? 'text-status-danger' : 'text-text-secondary'}`}>
          <Clock className="h-3.5 w-3.5" />
          {piece.publishAt ? horaBogota(piece.publishAt) : 'Sin hora'}
          {vencida && ' · esa hora ya pasó'}
        </div>
        <p className="text-[12.5px] whitespace-pre-wrap text-text-secondary max-h-40 overflow-y-auto">{piece.caption || piece.copyText}</p>
        {pideHora && (
          <label className="block text-[12px]">
            <span className="text-text-muted">Nueva hora (Bogotá)</span>
            <input type="datetime-local" value={nuevaHora} onChange={(e) => setNuevaHora(e.target.value)}
              className="mt-1 w-full rounded-[8px] border border-border-default bg-bg-base px-2 py-2 text-[14px]" />
          </label>
        )}
        <div className="mt-auto pt-1 space-y-1.5">
          {puedeAprobar ? (
            <>
              <button type="button" onClick={() => void aprobar()} disabled={ocupado}
                className="w-full min-h-[48px] rounded-[10px] text-[15px] font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
                style={{ background: accent, color: '#fff' }}>
                {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {pideHora ? 'Aprobar con esta hora' : 'Aprobar y programar'}
              </button>
              {!vencida && !cambiarHora && (
                <button type="button" onClick={() => setCambiarHora(true)} className="w-full text-[12px] text-text-muted underline py-1">
                  Cambiar la hora
                </button>
              )}
            </>
          ) : (
            <div className="text-[12px] text-text-muted">Pendiente de la aprobación de la dueña.</div>
          )}
        </div>
      </div>
    </article>
  );
}
