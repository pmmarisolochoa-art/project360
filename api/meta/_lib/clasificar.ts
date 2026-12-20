/**
 * Clasificación de hooks y CTA (20-dic-2026, "medir y replicar los hooks y
 * CTA que mejores resultados tienen").
 *
 * Corre cada 10 min (pg_cron → /api/cron/contenido?modo=publicar), un lote
 * de 20 piezas sin tipo por pasada. No va dentro de la sincronización diaria
 * porque juntas pasaban los 60 s de Vercel (medido el 20-dic-2026).
 *  - hook_tipo: patrón del hook (se clasifica el hook real si existe; si no,
 *    la primera línea del caption, marcada hook_fuente='caption', que NO
 *    entra al ranking porque puede no ser lo que se dijo en el video).
 *  - cta_type + cta_text: el llamado a la acción, que vive en el caption.
 * Un solo llamado a Claude Haiku por lote de 20 piezas. Si falla, no rompe
 * la sincronización: se reintenta en la siguiente.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

const HOOK_TIPOS = ['pregunta', 'contraintuitivo', 'dolor', 'historia', 'numero', 'frase_comun', 'promesa', 'confesion', 'otro'];
const CTA_TIPOS = ['lead_magnet', 'buy_now', 'comment_info', 'dm_keyword', 'subscribe', 'save', 'tag_friend', 'share', 'click_link', 'webinar', 'book_call', 'no_cta'];

const PROMPT = `Eres analista de contenido de Instagram. Para cada pieza clasifica:
1. "hook_tipo": el patrón del HOOK (lo primero que se dice/lee). Uno de:
   pregunta | contraintuitivo (contradice una creencia) | dolor (nombra una frustración) | historia (anécdota personal) | numero (cifra o lista) | frase_comun (cita una frase que todos dicen) | promesa (beneficio concreto) | confesion (revela algo íntimo) | otro
2. "hook": si la pieza NO trae hook, escribe la frase de apertura del caption (máx. 20 palabras, textual). Si trae hook, devuelve null.
3. "cta_type": el llamado a la acción del CAPTION. Uno de:
   lead_magnet (descargar/link en bio) | buy_now | comment_info (comentar una palabra) | dm_keyword (escribir al DM) | subscribe (seguir) | save (guardar) | tag_friend | share (compartir) | click_link | webinar | book_call | no_cta (no pide nada)
4. "cta_text": la frase textual del llamado a la acción (máx. 15 palabras) o null si no_cta.
Responde SOLO un arreglo JSON: [{"id":"…","hook_tipo":"…","hook":null,"cta_type":"…","cta_text":"…"}]`;

export async function clasificarPiezas(admin: SupabaseClient, clientId: string): Promise<number> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return 0;
  const { data: piezas } = await admin.from('content_pieces')
    .select('id, hook, hook_fuente, caption, format')
    .eq('client_id', clientId).eq('status', 'published')
    .or('hook_tipo.is.null,cta_type.is.null')
    .limit(20);
  if (!piezas?.length) return 0;

  let n = 0;
  for (let i = 0; i < piezas.length; i += 20) {
    const lote = piezas.slice(i, i + 20).map((p) => ({
      id: p.id, formato: p.format, hook: p.hook || null, caption: (p.caption || '').slice(0, 900),
    }));
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-haiku-4-5',
        max_tokens: 4000,
        system: PROMPT,
        messages: [{ role: 'user', content: JSON.stringify(lote) }],
      }),
    });
    if (!r.ok) throw new Error(`Clasificación IA: HTTP ${r.status}`);
    const j = await r.json();
    const texto: string = j.content?.[0]?.text ?? '';
    const arr = JSON.parse(texto.slice(texto.indexOf('['), texto.lastIndexOf(']') + 1));
    for (const c of arr) {
      const original = piezas.find((p) => p.id === c.id);
      if (!original) continue;
      const cambios: Record<string, unknown> = {
        hook_tipo: HOOK_TIPOS.includes(c.hook_tipo) ? c.hook_tipo : 'otro',
        cta_type: CTA_TIPOS.includes(c.cta_type) ? c.cta_type : 'no_cta',
        cta_text: typeof c.cta_text === 'string' ? c.cta_text.slice(0, 200) : null,
      };
      if (!original.hook && typeof c.hook === 'string' && c.hook.trim()) {
        cambios.hook = c.hook.trim().slice(0, 300);
        cambios.hook_fuente = 'caption';
      }
      await admin.from('content_pieces').update(cambios).eq('id', c.id);
      n++;
    }
  }
  return n;
}
