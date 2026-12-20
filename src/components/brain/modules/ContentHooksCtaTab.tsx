import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { toast } from '@/store/useToastStore';
import { BookmarkPlus, Check, Info, Pencil } from 'lucide-react';
import type { ContentPiece, HookTipo } from '@/types/content';
import { CTA_TYPE_LABEL, HOOK_TIPO_LABEL } from '@/types/content';
import { useContentMetricsStore } from '@/store/useContentMetricsStore';
import { useContentStore } from '@/store/useContentStore';
import { useLeadsStore } from '@/store/useLeadsStore';
import { ContentHooksRepo } from '@/services/repositories';
import { withAlpha } from '@/utils/colorGenerator';
import { ACCION_LABEL, ALCANCE_MINIMO, medirPieza, promedioPor, type MedicionPieza } from '@/utils/hooksCta';

/**
 * Pestaña "Hooks y CTA" (20-dic-2026): medir qué aperturas y qué llamados a
 * la acción funcionan, para REPLICARLOS. Ver utils/hooksCta.ts para cómo se
 * calcula cada puntaje y por qué un hook sacado del caption no entra.
 */
export function ContentHooksCtaTab({
  pieces, clientId, accent, readOnly = false, onOpen,
}: {
  pieces: ContentPiece[];
  clientId: string;
  accent: string;
  readOnly?: boolean;
  onOpen: (p: ContentPiece) => void;
}) {
  const snaps = useContentMetricsStore((s) => s.snapshots);
  const leads = useLeadsStore((s) => s.leads);
  const update = useContentStore((s) => s.update);
  const [verTodos, setVerTodos] = useState(false);

  const medidas = useMemo(() => {
    const dmPor = new Map<string, number>();
    for (const l of leads) if (l.originContentPieceId) dmPor.set(l.originContentPieceId, (dmPor.get(l.originContentPieceId) ?? 0) + 1);
    return pieces
      .filter((p) => p.status === 'published' && p.format !== 'story')
      .map((p) => medirPieza(p, snaps, dmPor.get(p.id) ?? 0));
  }, [pieces, snaps, leads]);

  const hooks = useMemo(() => medidas.filter((m) => m.hookScore != null).sort((a, b) => b.hookScore! - a.hookScore!), [medidas]);
  const ctas = useMemo(() => medidas.filter((m) => m.ctaScore != null).sort((a, b) => b.ctaScore! - a.ctaScore!), [medidas]);
  const porTipoHook = useMemo(() => promedioPor(hooks, (m) => m.piece.hookTipo, (m) => m.hookScore), [hooks]);
  const porTipoCta = useMemo(() => promedioPor(ctas, (m) => m.piece.ctaType, (m) => m.ctaScore), [ctas]);
  const porConfirmar = useMemo(
    () => medidas.filter((m) => m.piece.format === 'reel' && m.piece.hookFuente === 'caption' && m.skipRate != null),
    [medidas],
  );
  const sinVoz = medidas.filter((m) => m.piece.format === 'reel' && !m.piece.hook?.trim()).length;

  const promedioRetencion = hooks.length ? Math.round(hooks.reduce((a, m) => a + m.hookScore!, 0) / hooks.length) : null;
  const tipoConfiable = porTipoHook.find((g) => g.n >= 2);
  const ctaConfiable = porTipoCta.find((g) => g.n >= 2);

  const guardarEnBanco = async (m: MedicionPieza) => {
    try {
      await ContentHooksRepo.create({
        clientId,
        text: m.piece.hook!.trim(),
        category: m.piece.hookTipo ? HOOK_TIPO_LABEL[m.piece.hookTipo].replace(/^\S+\s/, '') : undefined,
        notes: `Retención ${m.hookScore}% · ${fecha(m.piece.publishDate)}`,
      });
      toast.success('Guardado en el banco de hooks');
    } catch (e) {
      const msg = (e as Error).message;
      toast.error(msg.includes('duplicate') ? 'Ese hook ya está en el banco.' : `No se pudo guardar: ${msg}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile label="Hooks medidos" value={String(hooks.length)} hint={`de ${medidas.filter((m) => m.piece.format === 'reel').length} reels`} />
        <Tile label="Retención promedio" value={promedioRetencion != null ? `${promedioRetencion}%` : '—'} hint="se quedan después de 3 s" />
        <Tile label="Mejor tipo de hook" value={tipoConfiable ? HOOK_TIPO_LABEL[tipoConfiable.clave] : '—'} hint={tipoConfiable ? `${tipoConfiable.promedio}% · ${tipoConfiable.n} reels` : 'faltan datos'} />
        <Tile label="Mejor CTA" value={ctaConfiable ? CTA_TYPE_LABEL[ctaConfiable.clave].replace(/\s*\(.*\)/, '') : '—'} hint={ctaConfiable ? `${ctaConfiable.promedio} por 1.000 · ${ctaConfiable.n} piezas` : 'faltan datos'} />
      </div>

      <div className="rounded-[10px] border border-border-default bg-bg-surface p-3 text-[11.5px] text-text-secondary flex gap-2">
        <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        <span>
          <b>Hook</b> = % que se quedó después de los primeros 3 segundos del reel (dato de Meta). Solo cuenta el hook real: transcrito del video, del guion o confirmado por ti.{' '}
          <b>CTA</b> = cuántas personas hicieron lo que pedía el llamado, por cada 1.000 de alcance (pedir guardar se mide con guardados, pedir comentar con comentarios + DM).{' '}
          Piezas con menos de {ALCANCE_MINIMO} de alcance no entran.
        </span>
      </div>

      <div className="grid md:grid-cols-2 gap-3">
        <Barras
          titulo="Qué tipo de hook retiene más"
          grupos={porTipoHook.map((g) => ({ label: HOOK_TIPO_LABEL[g.clave as HookTipo], n: g.n, valor: g.promedio, texto: `${g.promedio}%` }))}
          max={100}
          accent={accent}
          vacio="Aún no hay hooks medidos."
        />
        <Barras
          titulo="Qué tipo de CTA convierte más"
          grupos={porTipoCta.map((g) => ({
            label: CTA_TYPE_LABEL[g.clave].replace(/\s*\(.*\)/, ''),
            n: g.n, valor: g.promedio, texto: `${g.promedio} / 1.000`,
          }))}
          accent={accent}
          vacio="Ninguna pieza tiene un CTA medible todavía."
        />
      </div>

      <Seccion titulo="🏆 Hooks que más retienen" sub="Replícalos: guárdalos en el banco y la IA los usa de modelo al generar.">
        {hooks.length === 0 ? <Vacio /> : (
          <ol className="divide-y divide-border-subtle">
            {(verTodos ? hooks : hooks.slice(0, 5)).map((m, i) => (
              <FilaHook key={m.piece.id} m={m} pos={i + 1} accent={accent} onOpen={onOpen} onGuardar={readOnly ? undefined : guardarEnBanco} />
            ))}
          </ol>
        )}
        {hooks.length > 5 && (
          <button type="button" onClick={() => setVerTodos((v) => !v)} className="mt-2 text-[11px] text-text-secondary hover:underline">
            {verTodos ? 'Ver solo los 5 mejores' : `Ver los ${hooks.length} ordenados`}
          </button>
        )}
      </Seccion>

      {hooks.length > 5 && (
        <Seccion titulo="⚠️ Hooks que menos retienen" sub="Patrones a evitar o reescribir.">
          <ol className="divide-y divide-border-subtle">
            {hooks.slice(-3).reverse().map((m) => (
              <FilaHook key={m.piece.id} m={m} pos={hooks.indexOf(m) + 1} accent={accent} onOpen={onOpen} />
            ))}
          </ol>
        </Seccion>
      )}

      <Seccion titulo="🎯 CTA que más funcionan" sub="Acciones por cada 1.000 personas alcanzadas.">
        {ctas.length === 0 ? <Vacio texto="Ninguna pieza tiene un CTA medible todavía." /> : (
          <ol className="divide-y divide-border-subtle">
            {ctas.slice(0, 5).map((m, i) => (
              <li key={m.piece.id} className="py-2 flex items-start gap-3">
                <span className="text-[11px] font-mono text-text-muted w-5 pt-0.5">{i + 1}</span>
                <button type="button" onClick={() => onOpen(m.piece)} className="flex-1 min-w-0 text-left">
                  <div className="text-[12.5px] text-text-primary">«{m.piece.ctaText || '—'}»</div>
                  <div className="text-[10.5px] text-text-muted mt-0.5">
                    {m.piece.ctaType ? CTA_TYPE_LABEL[m.piece.ctaType] : ''} · {fecha(m.piece.publishDate)} · alcance {m.alcance.toLocaleString('es-CO')}
                  </div>
                </button>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold font-mono" style={{ color: accent }}>{m.ctaScore}</div>
                  <div className="text-[9.5px] text-text-muted">{m.ctaAccion ? ACCION_LABEL[m.ctaAccion] : ''} / 1.000</div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Seccion>

      {(porConfirmar.length > 0 || sinVoz > 0) && (
        <Seccion
          titulo={`✍️ Por confirmar (${porConfirmar.length})`}
          sub="Reels donde el hook no salió del audio (música con derechos, o canción/sin voz al inicio). El texto mostrado sale del caption: si es lo que dijiste o escribiste en pantalla al inicio, confírmalo; si no, corrígelo. Solo así entra al ranking."
        >
          {porConfirmar.length === 0 ? null : (
            <ul className="divide-y divide-border-subtle">
              {porConfirmar.map((m) => (
                <li key={m.piece.id} className="py-2 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-[12.5px] text-text-primary">«{m.piece.hook}»</div>
                    <div className="text-[10.5px] text-text-muted mt-0.5">
                      {fecha(m.piece.publishDate)} ·{' '}
                      {m.alcance >= ALCANCE_MINIMO ? `retención ${Math.round(100 - (m.skipRate ?? 0))}%` : `poco alcance (${m.alcance}), no entra al ranking`}
                    </div>
                  </div>
                  {!readOnly && (
                    <div className="flex gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => { update(m.piece.id, { hookFuente: 'manual' }); toast.success('Hook confirmado: ya cuenta en el ranking'); }}
                        className="inline-flex items-center gap-1 rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary hover:bg-bg-elevated"
                      >
                        <Check className="h-3 w-3" /> Es este
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpen(m.piece)}
                        className="inline-flex items-center gap-1 rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary hover:bg-bg-elevated"
                      >
                        <Pencil className="h-3 w-3" /> Corregir
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {sinVoz > 0 && (
            <p className="mt-2 text-[11px] text-text-muted">
              {sinVoz} reel{sinVoz === 1 ? '' : 's'} sin voz en los primeros segundos (solo música o texto en pantalla): no tienen hook hablado que medir. Si el hook era un texto en pantalla, escríbelo en la pieza y entra al ranking.
            </p>
          )}
        </Seccion>
      )}
    </div>
  );
}

function fecha(d?: string) {
  if (!d) return '';
  try { return format(parseISO(d), 'd MMM yyyy', { locale: es }); } catch { return ''; }
}

function FilaHook({ m, pos, accent, onOpen, onGuardar }: {
  m: MedicionPieza; pos: number; accent: string; onOpen: (p: ContentPiece) => void; onGuardar?: (m: MedicionPieza) => void;
}) {
  return (
    <li className="py-2 flex items-start gap-3">
      <span className="text-[11px] font-mono text-text-muted w-5 pt-0.5">{pos}</span>
      <button type="button" onClick={() => onOpen(m.piece)} className="flex-1 min-w-0 text-left">
        <div className="text-[12.5px] text-text-primary">«{m.piece.hook}»</div>
        <div className="text-[10.5px] text-text-muted mt-0.5">
          {m.piece.hookTipo ? HOOK_TIPO_LABEL[m.piece.hookTipo] : ''} · {fecha(m.piece.publishDate)}
          {m.avgWatch != null ? ` · ven ${m.avgWatch} s en promedio` : ''}
        </div>
      </button>
      <div className="text-right shrink-0">
        <div className="text-sm font-bold font-mono" style={{ color: accent }}>{m.hookScore}%</div>
        <div className="text-[9.5px] text-text-muted">se quedan</div>
      </div>
      {onGuardar && (
        <button type="button" title="Guardar en el banco de hooks" onClick={() => onGuardar(m)} className="shrink-0 rounded-md p-1 text-text-muted hover:bg-bg-elevated hover:text-text-primary">
          <BookmarkPlus className="h-4 w-4" />
        </button>
      )}
    </li>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[10px] border border-border-default bg-bg-surface p-3">
      <div className="text-[9.5px] uppercase tracking-wide text-text-muted font-semibold">{label}</div>
      <div className="text-[15px] font-bold mt-1 truncate">{value}</div>
      {hint && <div className="text-[10.5px] text-text-muted mt-0.5">{hint}</div>}
    </div>
  );
}

function Seccion({ titulo, sub, children }: { titulo: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[10px] border border-border-default bg-bg-surface p-4">
      <div className="text-[13px] font-semibold">{titulo}</div>
      {sub && <div className="text-[11px] text-text-muted mt-0.5 mb-2">{sub}</div>}
      {children}
    </div>
  );
}

function Vacio({ texto = 'Aún no hay hooks medidos.' }: { texto?: string }) {
  return <div className="text-[12px] text-text-muted py-3">{texto}</div>;
}

function Barras({ titulo, grupos, max, accent, vacio }: {
  titulo: string;
  grupos: Array<{ label: string; n: number; valor: number; texto: string }>;
  max?: number;
  accent: string;
  vacio: string;
}) {
  const tope = max ?? Math.max(1, ...grupos.map((g) => g.valor));
  return (
    <div className="rounded-[10px] border border-border-default bg-bg-surface p-4">
      <div className="text-[13px] font-semibold mb-2">{titulo}</div>
      {grupos.length === 0 ? <Vacio texto={vacio} /> : (
        <div className="space-y-2">
          {grupos.map((g) => (
            <div key={g.label}>
              <div className="flex justify-between text-[11.5px]">
                <span className="text-text-secondary">{g.label} <span className="text-text-muted">· {g.n}{g.n === 1 ? ' (poca muestra)' : ''}</span></span>
                <span className="font-mono">{g.texto}</span>
              </div>
              <div className="h-1.5 rounded-full mt-1" style={{ background: withAlpha(accent, 0.12) }}>
                <div className="h-1.5 rounded-full" style={{ width: `${Math.max(3, (g.valor / tope) * 100)}%`, background: g.n === 1 ? withAlpha(accent, 0.45) : accent }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
