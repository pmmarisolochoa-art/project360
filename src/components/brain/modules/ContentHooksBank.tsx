import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Search, Check } from 'lucide-react';
import type { ContentHook } from '@/types/content';
import { ContentHooksRepo } from '@/services/repositories';
import { toast } from '@/store/useToastStore';
import { withAlpha } from '@/utils/colorGenerator';

/**
 * Banco de hooks del cliente (migración 069, 20-dic-2026). Dos usos:
 *  - dentro de una pieza (`onPick`): elegir un hook probado para el guion;
 *  - suelto: administrar el banco (agregar / borrar).
 * Lista corta y buscable a propósito: un banco de hooks sirve si se encuentra
 * el hook en segundos, no si es exhaustivo.
 */
export function ContentHooksBank({
  clientId, accent, readOnly = false, onPick, sugerencia, puntajes,
}: {
  clientId: string;
  accent: string;
  readOnly?: boolean;
  onPick?: (text: string) => void;
  /** Hook escrito en la pieza, para ofrecer guardarlo en el banco. */
  sugerencia?: string;
  /** Retención medida (% que se quedó) por texto de hook en minúsculas — ordena el banco. */
  puntajes?: Map<string, number>;
}) {
  const [hooks, setHooks] = useState<ContentHook[] | null>(null);
  const [q, setQ] = useState('');
  const [nuevo, setNuevo] = useState('');
  const [categoria, setCategoria] = useState('');

  useEffect(() => {
    let vivo = true;
    ContentHooksRepo.listByClient(clientId)
      .then((h) => { if (vivo) setHooks(h); })
      .catch((e) => { if (vivo) { setHooks([]); toast.error(`No se pudo cargar el banco de hooks: ${e.message}`); } });
    return () => { vivo = false; };
  }, [clientId]);

  const filtrados = useMemo(() => {
    const t = q.trim().toLowerCase();
    const lista = (hooks ?? []).filter((h) => !t || h.text.toLowerCase().includes(t) || (h.category ?? '').toLowerCase().includes(t));
    // Lo que más retuvo arriba; los hooks sin medir después, en su orden.
    const score = (txt: string) => puntajes?.get(txt.trim().toLowerCase()) ?? -1;
    return [...lista].sort((a, b) => score(b.text) - score(a.text));
  }, [hooks, q, puntajes]);

  const agregar = async (texto: string) => {
    const limpio = texto.trim();
    if (!limpio) return;
    if ((hooks ?? []).some((h) => h.text.trim().toLowerCase() === limpio.toLowerCase())) {
      toast.error('Ese hook ya está en el banco.');
      return;
    }
    try {
      const h = await ContentHooksRepo.create({ clientId, text: limpio, category: categoria.trim() || undefined });
      setHooks((prev) => [h, ...(prev ?? [])]);
      setNuevo('');
      toast.success('Hook guardado en el banco');
    } catch (e) {
      toast.error(`No se pudo guardar el hook: ${(e as Error).message}`);
    }
  };

  const borrar = async (id: string) => {
    const antes = hooks;
    setHooks((prev) => (prev ?? []).filter((h) => h.id !== id));
    try { await ContentHooksRepo.remove(id); }
    catch (e) { setHooks(antes); toast.error(`No se pudo borrar: ${(e as Error).message}`); }
  };

  const sugerenciaNueva = sugerencia?.trim() && !(hooks ?? []).some((h) => h.text.trim().toLowerCase() === sugerencia.trim().toLowerCase());

  return (
    <div className="rounded-[10px] border border-border-subtle bg-bg-base/30 p-3 space-y-2.5">
      <div className="flex items-center gap-2 rounded-md border border-border-subtle bg-bg-surface px-2">
        <Search className="h-3.5 w-3.5 text-text-muted" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar hook o categoría…"
          className="flex-1 bg-transparent py-1.5 text-[12px] outline-none"
        />
      </div>

      {!readOnly && sugerenciaNueva && (
        <button
          onClick={() => void agregar(sugerencia!)}
          className="w-full text-left text-[11px] rounded-md border border-dashed px-2 py-1.5 hover:brightness-125"
          style={{ color: accent, borderColor: withAlpha(accent, 0.4) }}
        >
          + Guardar el hook de esta pieza en el banco
        </button>
      )}

      <div className="max-h-56 overflow-y-auto space-y-1.5">
        {hooks === null && <div className="text-[11px] text-text-muted">Cargando…</div>}
        {hooks !== null && filtrados.length === 0 && (
          <div className="text-[11px] text-text-muted">
            {hooks.length === 0 ? 'Aún no hay hooks guardados para este cliente.' : 'Ningún hook coincide.'}
          </div>
        )}
        {filtrados.map((h) => (
          <div key={h.id} className="group flex items-start gap-2 rounded-md bg-bg-surface border border-border-subtle px-2 py-1.5">
            <div className="flex-1 min-w-0">
              <div className="text-[12px] text-text-primary leading-snug">{h.text}</div>
              <div className="text-[10px] text-text-muted mt-0.5 flex gap-2">
                {puntajes?.has(h.text.trim().toLowerCase()) && (
                  <span style={{ color: accent }}>{puntajes.get(h.text.trim().toLowerCase())}% se quedó</span>
                )}
                {h.category && <span>{h.category}</span>}
              </div>
            </div>
            {onPick && (
              <button
                onClick={() => onPick(h.text)}
                className="shrink-0 inline-flex items-center gap-1 text-[11px] rounded px-1.5 py-0.5 hover:brightness-125"
                style={{ color: accent, background: withAlpha(accent, 0.12) }}
                title="Usar este hook en la pieza"
              >
                <Check className="h-3 w-3" /> Usar
              </button>
            )}
            {!readOnly && (
              <button onClick={() => void borrar(h.id)} className="shrink-0 text-text-muted hover:text-status-danger opacity-0 group-hover:opacity-100" title="Borrar del banco">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {!readOnly && (
        <div className="flex gap-1.5">
          <input
            value={nuevo}
            onChange={(e) => setNuevo(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void agregar(nuevo); }}
            placeholder="Nuevo hook…"
            className="flex-1 min-w-0 rounded-md border border-border-subtle bg-bg-surface px-2 py-1.5 text-[12px] outline-none"
          />
          <input
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            placeholder="Categoría"
            className="w-24 rounded-md border border-border-subtle bg-bg-surface px-2 py-1.5 text-[12px] outline-none"
          />
          <button
            onClick={() => void agregar(nuevo)}
            className="shrink-0 rounded-md px-2 text-[12px] hover:brightness-125"
            style={{ color: accent, background: withAlpha(accent, 0.12) }}
            title="Agregar al banco"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
