import type { AIBrainData } from '@/types/client';
import type { OnboardingData } from '@/onboarding/schema';
import type { TaskPriority, TaskTag } from '@/types/task';
import type { TeamRoleSlug } from '@/types/team';
import { toast } from '@/store/useToastStore';
import { supabase } from './supabase';
import {
  ACTION_VERBS,
  BULLET_REGEXES,
  URGENCY_RULES,
  ROLE_KEYWORDS,
  TAG_KEYWORDS,
  PRIORITY_KEYWORDS,
  EXTRACTION_CONFIG,
} from '@/data/taskExtractionKeywords';

/**
 * Cliente del backend Anthropic (Vercel serverless function en /api/claude).
 *
 * En desarrollo local con `npm run dev` (sin vercel dev) NO existe `/api/claude`.
 * En ese caso caemos al fallback heurístico para que la app siga siendo navegable.
 *
 * En producción y en `vercel dev` el endpoint sí existe y usa ANTHROPIC_API_KEY.
 */

const ENDPOINT = '/api/claude';

/**
 * El backend exige sesión válida (ver api/claude.ts). Sin Supabase configurado
 * (modo LOCAL de desarrollo) no hay token que mandar — el fetch fallará y cada
 * caller cae a su fallback heurístico, como ya hacía antes de este endpoint.
 */
async function authHeaders(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function callBackend<T>(feature: string, context: unknown): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ feature, context }),
  });
  if (!res.ok) {
    /**
     * Se desenvuelve el `{ error }` del backend en vez de arrastrar el JSON
     * crudo. Con el recorte a 200 caracteres, el motivo de Anthropic quedaba
     * fuera del mensaje y en pantalla solo se veía el principio del JSON.
     */
    const errText = await res.text().catch(() => '');
    let motivo = errText.slice(0, 300);
    try { motivo = (JSON.parse(errText) as { error?: string }).error ?? motivo; } catch { /* texto plano */ }
    console.error('[claudeApi]', feature, res.status, motivo);
    throw new Error(motivo);
  }
  return (await res.json()) as T;
}

/* ─────────────── Agente PM (chat multi-turno) ─────────────── */

/**
 * Envía la conversación completa al agente (system ya incluye el contexto del cliente).
 * No tiene fallback heurístico: si el backend falla, el componente muestra el error.
 */
export async function sendAgentMessage(args: {
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  model?: string;
  /** Callback opcional: se llama con el texto acumulado en cada fragmento. */
  onDelta?: (fullText: string) => void;
}): Promise<string> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ feature: 'agent_chat', context: args }),
  });
  if (!res.ok || !res.body) {
    // Los errores llegan como JSON { error }.
    const errText = await res.text().catch(() => '');
    let msg = errText.slice(0, 200);
    try { msg = (JSON.parse(errText) as { error?: string }).error ?? msg; } catch { /* texto plano */ }
    throw new Error(`Claude backend error ${res.status}: ${msg}`);
  }
  // Respuesta en streaming (text/plain) — acumulamos los deltas de texto.
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    args.onDelta?.(text);
  }
  return text.trim();
}

/* ─────────────── BRAIN desde onboarding ─────────────── */

export async function generateBrainFromOnboarding(data: OnboardingData): Promise<AIBrainData> {
  try {
    const { brain } = await callBackend<{ brain: AIBrainData }>('brain_from_onboarding', { onboarding: data });
    return brain;
  } catch (e) {
    console.warn('[claudeApi] brain_from_onboarding falló, usando fallback heurístico.', e);
    return brainFallback(data);
  }
}

/* ─────────────── Meeting Agenda ─────────────── */

export async function generateMeetingAgenda(args: {
  clientName: string;
  industry: string;
  meetingType: string;
  pendingTasksCount: number;
  hasAdsData: boolean;
  notes?: string;
  brainSummary?: string;
  brainOffer?: string;
  brainPersonas?: string;
  recentMeetings?: Array<{
    type: string;
    scheduledAt: string;
    summary?: string;
    notes?: string;
  }>;
  pendingTasks?: Array<{
    title: string;
    priority: string;
    assignedTo: string;
    dueInDays: number;
  }>;
  adsMetrics?: {
    roas?: number;
    cpa?: number;
    ctr?: number;
    spend7d?: number;
    notes?: string;
  };
}): Promise<string> {
  try {
    const { text } = await callBackend<{ text: string }>('meeting_agenda', args);
    return text;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[claudeApi] meeting_agenda falló, usando fallback.', e);
    toast.warning(`IA no disponible — usando plantilla. (${msg.slice(0, 220)})`);
    return meetingAgendaFallback(args);
  }
}

/* ─────────────── Extract Tasks ─────────────── */

export interface ExtractedTask {
  title: string;
  responsibleRole: string;
  dueInDays: number;
  priority?: TaskPriority;
  tag?: TaskTag;
}

export async function extractTasksFromNotes(args: {
  clientName: string;
  industry: string;
  meetingType: string;
  notes: string;
  agenda?: string;
  availableRoles: string[];
  /** Títulos de tareas ya existentes y pendientes, para que la IA no las duplique. */
  existingTasks?: string[];
  /** Equipo real del cliente, para asignar a la PERSONA por nombre. */
  teamMembers?: Array<{ nombre: string; rol: string }>;
}): Promise<ExtractedTask[]> {
  try {
    const { tasks } = await callBackend<{ tasks: ExtractedTask[] }>('extract_tasks', args);
    return tasks;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[claudeApi] extract_tasks falló, usando fallback heurístico.', e);
    toast.warning(`IA no disponible — usando heurístico. (${msg.slice(0, 220)})`);
    return extractTasksFallback(args);
  }
}

/* ─────────────── Reporte ejecutivo de reunión (PM experto) ─────────────── */

export interface MeetingReportData {
  headline: string;
  deck: string;
  kpis: Array<{ label: string; value: string; sub?: string; tone: string }>;
  decisions: string[];
  risks: Array<{ title: string; detail?: string; level: string }>;
  nextSteps: string[];
  nextMeetingFocus?: string;
}

/** La mitad interpretativa del reporte de la Daily. Los hechos se cuentan aparte. */
export interface DailyReportIA {
  estadoEquipo: Array<{ persona: string; area: string; estado: string; observacion?: string }>;
  prioridades: Array<{ area: string; items: string[] }>;
  alertas: string[];
  pulso: string;
}

export async function generateDailyReport(args: {
  titulo: string;
  fecha: string;
  areas: Array<{ area: string; persona?: string }>;
  notas?: string;
  resumen?: string;
  agenda?: string;
  hechos: { vencidas: number; seguimiento: number; nuevas: number; completadas: number };
}): Promise<DailyReportIA> {
  try {
    const { report } = await callBackend<{ report: DailyReportIA }>('daily_report', args);
    return report;
  } catch (e) {
    // Si la IA falla, el reporte NO se cae: las secciones de hechos siguen
    // siendo válidas y son la mitad que más se mira. Se devuelve vacío y el
    // render lo dice — mejor un reporte con la lectura ausente y avisada, que
    // ningún reporte.
    console.warn('[daily_report] la lectura de IA falló, se entrega solo con hechos', e);
    return { estadoEquipo: [], prioridades: [], alertas: [], pulso: '' };
  }
}

export async function generateMeetingReport(args: {
  clientName: string;
  industry: string;
  meetingType: string;
  meetingTitle: string;
  date: string;
  agenda?: string;
  notes?: string;
  summary?: string;
  commitments?: Array<{ title: string; responsible: string; dueInDays: number }>;
}): Promise<MeetingReportData> {
  try {
    const { report } = await callBackend<{ report: MeetingReportData }>('meeting_report', args);
    return report;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[claudeApi] meeting_report falló, usando fallback.', e);
    toast.warning(`IA no disponible — reporte con estructura básica. (${msg.slice(0, 220)})`);
    return meetingReportFallback(args);
  }
}

/** Reporte mínimo sin IA: usa resumen/notas y los compromisos ya extraídos. */
function meetingReportFallback(args: {
  meetingTitle: string;
  summary?: string;
  notes?: string;
  commitments?: Array<{ title: string; responsible: string; dueInDays: number }>;
}): MeetingReportData {
  const firstWords = (t: string, n: number) => {
    const w = t.trim().split(/\s+/);
    return w.length <= n ? t.trim() : w.slice(0, n).join(' ') + '…';
  };
  const deckSource = (args.summary && args.summary.trim()) || (args.notes && args.notes.trim()) || '';
  return {
    headline: args.meetingTitle,
    deck: deckSource ? firstWords(deckSource, 45) : 'Reporte de la reunión con los compromisos acordados.',
    kpis: [],
    decisions: [],
    risks: [],
    nextSteps: (args.commitments ?? []).slice(0, 6).map((c) => `${c.title} (${c.responsible})`),
    nextMeetingFocus: undefined,
  };
}

/* ─────────────── ROPRE from transcription ─────────────── */

export interface ExtractedRopre {
  results: Array<{ title: string; description?: string }>;
  objectives: Array<{ title: string; targetValue?: string }>;
  premises: Array<{ title: string; description?: string }>;
  risks: Array<{ title: string; riskLevel?: 'low' | 'medium' | 'high'; mitigation?: string }>;
  deliverables: Array<{ title: string; responsible?: string; dueInDays?: number }>;
}

export async function generateRopreFromTranscription(args: {
  clientName: string;
  industry: string;
  meetingType: string;
  transcription: string;
  availableRoles: string[];
}): Promise<ExtractedRopre> {
  try {
    const { ropre } = await callBackend<{ ropre: ExtractedRopre }>('ropre_from_transcription', args);
    return ropre;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[claudeApi] ropre_from_transcription falló', e);
    toast.warning(`IA no disponible para ROPRE. (${msg.slice(0, 220)})`);
    return { results: [], objectives: [], premises: [], risks: [], deliverables: [] };
  }
}

/* ─────────────── Content Copy IA ─────────────── */

export interface GeneratedContent {
  script: string;
  caption: string;
  /** Hook sugerido (frase de apertura), modelado en los que mejor retuvieron. */
  hook?: string;
}

export async function generateContentCopy(args: {
  clientName: string;
  industry: string;
  platform: string;
  format: string;
  title: string;
  hasLeadMagnet: boolean;
  ctaType?: string;
  irresistibleOffer?: string;
  brandMission?: string;
  brandVoiceTone?: string;
  brandDos?: string[];
  brandDonts?: string[];
  brandValues?: string[];
  brandPillars?: Array<{ name: string; description: string }>;
  personas?: Array<{ name: string; description: string; pains: string[]; desires: string[] }>;
  mejoresHooks?: string[];
  mejoresCtas?: string[];
}): Promise<GeneratedContent> {
  try {
    const { copy } = await callBackend<{ copy: GeneratedContent }>('generate_content_copy', args);
    return copy;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[claudeApi] generate_content_copy falló', e);
    toast.warning(`IA no disponible — usando heurístico. (${msg.slice(0, 220)})`);
    return contentCopyFallback(args);
  }
}

function contentCopyFallback(args: { title: string; hasLeadMagnet: boolean }): GeneratedContent {
  const cta = args.hasLeadMagnet ? 'Link en bio para descargar gratis ↓' : 'Comenta INFO y te paso detalles ↓';
  return {
    script: `Ángulo: el avatar siente esto y nadie lo nombra. Estructura: 1) Hook con dolor concreto. 2) Validación corta. 3) Insight contraintuitivo. 4) CTA.`,
    caption: `${args.title}\n\n¿Te suena familiar? La mayoría siente lo mismo.\n\nLa diferencia entre quienes lo logran y quienes no es UNA decisión.\n\n${cta}`,
  };
}

/* ─────────────── Ad Variants IA ─────────────── */

export interface AdVariant {
  angle: string;
  angleLabel: string;
  headline: string;
  primaryText: string;
  description?: string;
  ctaButton: string;
}

export async function generateAdVariants(args: {
  clientName: string;
  industry: string;
  platform: string;
  objective: string;
  productOrOffer: string;
  landingUrl?: string;
  budget?: string;
  irresistibleOffer?: string;
  brandMission?: string;
  brandVoiceTone?: string;
  brandDos?: string[];
  brandDonts?: string[];
  personas?: Array<{ name: string; description: string; pains: string[]; desires: string[] }>;
}): Promise<AdVariant[]> {
  try {
    const { variants } = await callBackend<{ variants: AdVariant[] }>('generate_ad_variants', args);
    return variants;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[claudeApi] generate_ad_variants falló', e);
    toast.warning(`IA no disponible — usando ejemplo. (${msg.slice(0, 220)})`);
    return adVariantsFallback(args);
  }
}

function adVariantsFallback(args: { productOrOffer: string }): AdVariant[] {
  const base = args.productOrOffer.slice(0, 60) || 'tu oferta';
  return [
    { angle: 'pain', angleLabel: 'Dolor', headline: `¿Cansado de no avanzar?`, primaryText: `Sabemos lo que sientes. La mayoría sigue intentando solo. Por eso creamos ${base}.`, ctaButton: 'Más información' },
    { angle: 'desire', angleLabel: 'Deseo', headline: `Imagina llegar a la meta`, primaryText: `${base} te lleva al resultado en menos tiempo del que crees.`, ctaButton: 'Quiero saber más' },
    { angle: 'objection', angleLabel: 'Objeción', headline: `No, no es para "más adelante"`, primaryText: `Cada semana que pasa es revenue que dejas en la mesa. ${base} arranca hoy.`, ctaButton: 'Empezar ahora' },
    { angle: 'social_proof', angleLabel: 'Prueba social', headline: `+200 clientes ya lo aplicaron`, primaryText: `Resultados reales, números reales. Mira cómo ${base} cambió sus números.`, ctaButton: 'Ver casos' },
    { angle: 'curiosity', angleLabel: 'Curiosidad', headline: `El error #1 que nadie te dice`, primaryText: `Si haces esto, todo lo demás falla. ${base} parte de ahí.`, ctaButton: 'Descubrir' },
  ];
}

/* ─────────────── Three Options ─────────────── */

export interface AIOption {
  id: string;
  title: string;
  content: string;
}

export async function generateThreeOptions(args: {
  section: 'market' | 'offer' | 'narrative' | 'personas' | 'brand_architecture';
  client: { businessName: string; industry: string; founderName?: string };
  signal?: string;
}): Promise<AIOption[]> {
  try {
    const { options } = await callBackend<{ options: AIOption[] }>('three_options', args);
    return options;
  } catch (e) {
    console.warn('[claudeApi] three_options falló, usando fallback.', e);
    return threeOptionsFallback(args);
  }
}

/* ─────────────── Regenerate Section ─────────────── */

export async function regenerateBrainSection(args: {
  section: 'market' | 'offer' | 'narrative' | 'personas' | 'brand_architecture';
  current: AIBrainData;
  identity?: { businessName?: string; industry?: string; founderName?: string };
}): Promise<Partial<AIBrainData>> {
  try {
    const { patch } = await callBackend<{ patch: Partial<AIBrainData> }>('regenerate_section', args);
    return patch;
  } catch (e) {
    console.warn('[claudeApi] regenerate_section falló, usando fallback.', e);
    return regenerateFallback(args);
  }
}

/* ─────────────── Reporte semanal del cliente ─────────────── */

export interface WeeklyReportInput {
  clientName: string;
  weekStart: string;
  weekEnd: string;
  tasksCompleted: number;
  tasksPending: number;
  compliancePct: number;
  daysToNextEvent: number | null;
  pendingTasksSample: Array<{ title: string; priority: string; role: string; dueInDays: number }>;
}

export interface WeeklyReportOutput {
  summary: string;
  priorities: string[];
}

/**
 * Genera el resumen ejecutivo + las 3 prioridades del reporte semanal.
 * Si la API falla (sin key o sin conexión), devuelve un fallback neutral
 * para que el PDF se siga generando sin bloquear al usuario.
 */
export async function generateWeeklyReport(input: WeeklyReportInput): Promise<WeeklyReportOutput> {
  try {
    return await callBackend<WeeklyReportOutput>('weekly_report', input);
  } catch (e) {
    console.warn('[claudeApi] weekly_report falló, usando fallback.', e);
    const fallbackSummary = `Esta semana avanzamos en ${input.tasksCompleted} tareas y mantenemos ${input.tasksPending} en curso con un cumplimiento del ${input.compliancePct}%. El equipo continúa enfocado en los entregables del próximo hito. La operación está estable y trabajando con foco en los próximos días.`;
    const topPending = input.pendingTasksSample.slice(0, 3);
    const fallbackPriorities = topPending.length === 3
      ? topPending.map((t) => `Cerrar "${t.title}" (${t.role})`)
      : [
          'Completar las tareas pendientes de mayor prioridad',
          'Mantener el ritmo de entrega de la semana',
          'Preparar el siguiente hito del embudo',
        ];
    return { summary: fallbackSummary, priorities: fallbackPriorities };
  }
}

export interface RopreWeeklyInput {
  clientName: string;
  resultadoEsperado: string;
  objetivos: string[];
  premisas: string[];
  riesgos: string[];
  entregablesPendientes: number;
  tareasCompletadas: string[];
  tareasVencidas: string[];
  cumplimientoPct: number;
}

export interface RopreWeeklyOutput {
  estado_resultado: 'En camino' | 'En riesgo' | 'Desviado';
  avance_resultado: number;
  resumen_semana: string;
  alertas_ropre: string[];
  cambios_esta_semana: string;
  semaforo: 'verde' | 'amarillo' | 'rojo';
  recomendacion_pm: string;
}

/**
 * Análisis ROPRE de la semana para el reporte (Sprint E · Sección 1).
 * Intenta el backend (haiku) y degrada a heurística si falla — nunca bloquea el PDF.
 */
export async function generateRopreWeekly(input: RopreWeeklyInput): Promise<RopreWeeklyOutput> {
  try {
    return await callBackend<RopreWeeklyOutput>('ropre_weekly', input);
  } catch (e) {
    console.warn('[claudeApi] ropre_weekly falló, usando fallback.', e);
    const overdue = input.tareasVencidas.length;
    const semaforo: RopreWeeklyOutput['semaforo'] =
      input.cumplimientoPct >= 85 && overdue === 0 ? 'verde'
        : input.cumplimientoPct >= 60 && overdue <= 2 ? 'amarillo'
          : 'rojo';
    const estado_resultado: RopreWeeklyOutput['estado_resultado'] =
      semaforo === 'verde' ? 'En camino' : semaforo === 'amarillo' ? 'En riesgo' : 'Desviado';
    const alertas = [
      ...input.riesgos.slice(0, 2),
      ...(overdue > 0 ? [`${overdue} tarea${overdue === 1 ? '' : 's'} vencida${overdue === 1 ? '' : 's'} esta semana`] : []),
    ];
    return {
      estado_resultado,
      avance_resultado: Math.max(0, Math.min(100, Math.round(input.cumplimientoPct))),
      resumen_semana: `Se completaron ${input.tareasCompletadas.length} tareas con un cumplimiento del ${input.cumplimientoPct}%. ${overdue > 0 ? `Hay ${overdue} tarea(s) vencida(s) que requieren atención.` : 'El equipo mantiene el ritmo previsto.'}`,
      alertas_ropre: alertas.length ? alertas : ['Sin riesgos nuevos'],
      cambios_esta_semana: overdue > 0 ? 'Aumentó el riesgo por tareas vencidas.' : 'Sin cambios relevantes respecto a la semana anterior.',
      semaforo,
      recomendacion_pm: overdue > 0
        ? 'Priorizar el desbloqueo de las tareas vencidas antes de iniciar nuevo trabajo.'
        : 'Mantener el foco en los entregables del próximo hito y sostener el ritmo.',
    };
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   FALLBACKS heurísticos (cuando el endpoint no existe o falla)
   ═══════════════════════════════════════════════════════════════════════════ */

function brainFallback(data: OnboardingData): AIBrainData {
  const business = data.step1.businessName;
  const industry = data.step1.industry;
  const founder = data.step1.founderName;
  const ticket = data.step2.averageTicket;
  const currency = data.step2.currency;
  const idealClient = data.step4.idealClientDescription;
  const goal3m = data.step5.revenue3m;
  const diff = data.step6.differentiator;

  return {
    generatedAt: new Date().toISOString(),
    executiveSummary: `⚠️ Borrador sin IA (no respondió) — revisar antes de usar. ${business} es un negocio de ${industry} liderado por ${founder}. Su ticket promedio es de ${currency} ${ticket}. Su diferenciador clave: "${diff.slice(0, 120)}...". Meta a 3 meses: ${currency} ${goal3m.toLocaleString()}.`,
    /**
     * UN avatar, con lo que el formulario dijo de verdad. Ni dolores ni deseos
     * troceados, y ningún avatar inventado.
     *
     * Antes esto partía la prosa por comas y saltos de línea y llamaba "deseos"
     * a los trozos. En la ficha real de un cliente los "deseos" salieron siendo
     * los TÍTULOS DE SECCIÓN del texto original — "Deseos y Sueños", "Lo que
     * realmente está comprando", y un emoji. Y encima añadía dos avatares
     * enteros ("Secundario", "Aspiracional") con dolores fijos escritos aquí,
     * que no tenían nada que ver con ese cliente.
     *
     * Eso es inventar datos en la ficha de un cliente real. Un campo vacío se
     * ve y se llena; un campo con basura convincente se queda para siempre y
     * alimenta copies y anuncios.
     */
    buyerPersonas: [
      {
        name: 'Avatar principal (borrador)',
        description: idealClient,
        pains: [],
        desires: [],
      },
    ],
    irresistibleOffer: `Sistema integral para ${data.step4.idealClientDescription.split(' ').slice(0, 8).join(' ')}... que ${data.step6.differentiator.split(' ').slice(0, 10).join(' ')}... con garantía de resultados medibles.`,
    gapAnalysis: `Situación actual: ${data.step3.monthlyRevenue}. Meta: ${currency} ${goal3m.toLocaleString()}/mes en 3 meses. Brecha en ${data.step3.acquisitionChannels.length < 3 ? 'diversificación de canales' : 'optimización de conversión'}.`,
    recommendedSystem: inferSystem(data),
    initialDeliverables: [
      { title: 'Auditoría completa de canales y embudo actual', dueInDays: 5, responsibleRole: 'strategist' },
      { title: 'Definición de oferta irresistible v1', dueInDays: 7, responsibleRole: 'strategist' },
      { title: 'Setup de tracking + píxeles', dueInDays: 10, responsibleRole: 'media_buyer' },
      { title: 'Primera ronda de creativos (6 piezas)', dueInDays: 14, responsibleRole: 'copywriter' },
      { title: 'Lanzamiento de campañas de prospección', dueInDays: 18, responsibleRole: 'media_buyer' },
    ],
  };
}

function meetingAgendaFallback(args: {
  clientName: string;
  industry: string;
  meetingType: string;
  pendingTasksCount: number;
  hasAdsData: boolean;
}): string {
  const { clientName, industry, meetingType, pendingTasksCount, hasAdsData } = args;
  const sections: Record<string, string[]> = {
    weekly_metrics: [
      `Revisión de métricas de la semana — ${clientName}`,
      hasAdsData ? 'Performance de campañas activas (ROAS, CPL, CTR)' : 'Setup pendiente de plataformas de ADS',
      `Estado de las ${pendingTasksCount} tareas pendientes`,
      'Ajustes de presupuesto y optimización',
      'Compromisos para la próxima semana',
    ],
    kickoff: [
      'Presentación del equipo y alcance del proyecto',
      `Revisión del cerebro de ${clientName}`,
      'Acceso a plataformas (Meta, Google, GA4)',
      'Definición de canales prioritarios y audiencias',
      'Próximos pasos para los primeros 14 días',
    ],
    content_strategy: [
      'Performance del último ciclo de contenido',
      `Ángulos clave para ${industry}`,
      'Calendario de las próximas 4 semanas',
      'Aprobaciones pendientes',
      'Asignaciones de producción',
    ],
    ads_review: [
      'Snapshot del último periodo',
      'Análisis de creatividades ganadoras / perdedoras',
      'Plan de testing A/B siguiente',
      'Decisión de escala / pausa',
      'Acciones inmediatas',
    ],
    monthly_closing: [
      'Resumen ejecutivo del mes',
      'Cumplimiento de meta de facturación',
      'Lecciones y aprendizajes',
      'Plan del próximo mes',
      'Decisiones estratégicas que necesitan validación',
    ],
    crisis: [
      'Diagnóstico de la situación',
      'Causa raíz identificada',
      'Plan de mitigación inmediato',
      'Asignación de responsables y deadline',
      'Próxima revisión',
    ],
    ropre_strategy: [
      'Revisión de resultados desde última sesión (10 min)',
      'Actualización del Resultado principal (R) (10 min)',
      'Revisión de Objetivos y métricas (O) (15 min)',
      'Validación de Premisas estratégicas (P) (10 min)',
      'Análisis de Riesgos actuales (R) (10 min)',
      'Definición de Entregables del próximo período (E) (15 min)',
      'Conversión de entregables en tareas asignadas (10 min)',
    ],
    weekly_closing: [
      `Resumen de la semana — completado vs pendiente (${pendingTasksCount} tareas abiertas) (10 min)`,
      'Revisión de tareas no completadas — causa: bloqueo, tiempo o estimación (10 min)',
      'Cumplimiento por responsable — reconocer entregas y aclarar atrasos (5 min)',
      'Decisiones sobre pendientes — reprogramar, reasignar o cancelar (10 min)',
      'Aprendizajes de la semana — qué repetir y qué cambiar (5 min)',
      'Compromisos de la próxima semana — responsable y fecha por cada uno (5 min)',
    ],
    general: [
      'Novedades y temas varios del equipo',
      'Puntos pendientes de reuniones anteriores',
      'Alineación rápida de prioridades',
      'Dudas y temas abiertos',
      'Acuerdos y responsables',
    ],
    management: [
      'Estado del sistema y procesos internos (SOPs)',
      'Objetivos y KPIs generales de la agencia',
      'Decisiones estratégicas a tomar',
      'Prioridades transversales del equipo',
      'Asignación de responsables y próximos hitos',
    ],
  };
  // weekly_planning tiene formato distinto (por días) — fallback genérico semanal.
  if (meetingType === 'weekly_planning') {
    return [
      `LUNES: arranque de la semana — alinear con el equipo las prioridades. Revisar las ${pendingTasksCount} tareas pendientes.`,
      'MARTES: ejecución de tareas de alta prioridad (P1). Bloques de trabajo enfocado.',
      'MIÉRCOLES: punto medio — revisión de avance y desbloqueo de tareas atascadas.',
      'JUEVES: cierre de entregables de la semana. Aprobaciones pendientes.',
      'VIERNES: revisión de cumplimiento de la semana + planificación del siguiente lunes.',
    ].join('\n');
  }
  const items = sections[meetingType] ?? sections.weekly_metrics;
  return items.map((s, i) => `${i + 1}. ${s}`).join('\n');
}

function extractTasksFallback(args: {
  notes: string;
  agenda?: string;
  availableRoles: string[];
}): ExtractedTask[] {
  const text = `${args.agenda ?? ''}\n${args.notes}`;
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);

  // Construye regex de verbos a partir del repositorio
  const verbsAlt = ACTION_VERBS
    .map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const actionVerbsRE = new RegExp(`^(?:${verbsAlt})\\b`, 'i');

  const candidates: string[] = [];
  for (const line of lines) {
    let bulletMatch: string | null = null;
    for (const re of BULLET_REGEXES) {
      const m = line.match(re);
      if (m) { bulletMatch = m[1].trim(); break; }
    }
    if (bulletMatch) {
      candidates.push(bulletMatch);
    } else if (
      actionVerbsRE.test(line) &&
      line.length >= EXTRACTION_CONFIG.minLineLength &&
      line.length <= EXTRACTION_CONFIG.maxLineLength
    ) {
      candidates.push(line);
    }
  }

  const fallbackRole: TeamRoleSlug = (args.availableRoles[0] as TeamRoleSlug) ?? 'strategist';
  const tasks: ExtractedTask[] = [];

  for (const raw of candidates.slice(0, EXTRACTION_CONFIG.maxTasks)) {
    // Urgencia + prioridad implícita
    let dueInDays = EXTRACTION_CONFIG.defaultDueInDays;
    let priority: TaskPriority = EXTRACTION_CONFIG.defaultPriority;
    for (const rule of URGENCY_RULES) {
      if (rule.pattern.test(raw)) {
        dueInDays = rule.dueInDays;
        if (rule.priority) priority = rule.priority;
        break;
      }
    }

    // Prioridad explícita (sobreescribe la implícita)
    for (const rule of PRIORITY_KEYWORDS) {
      if (rule.pattern.test(raw)) { priority = rule.priority; break; }
    }

    // Rol
    let role: TeamRoleSlug = fallbackRole;
    for (const rule of ROLE_KEYWORDS) {
      if (rule.pattern.test(raw)) {
        // Verifica que el rol esté disponible (o úsalo de todos modos como sugerencia)
        role = args.availableRoles.includes(rule.role) ? rule.role : rule.role;
        break;
      }
    }

    // Tag
    let tag: TaskTag = EXTRACTION_CONFIG.defaultTag;
    for (const rule of TAG_KEYWORDS) {
      if (rule.pattern.test(raw)) { tag = rule.tag; break; }
    }

    tasks.push({ title: raw, responsibleRole: role, dueInDays, priority, tag });
  }

  return tasks;
}

function threeOptionsFallback(args: {
  section: 'market' | 'offer' | 'narrative' | 'personas' | 'brand_architecture';
  client: { businessName: string; industry: string; founderName?: string };
  signal?: string;
}): AIOption[] {
  const { section, client, signal } = args;
  const ext = signal ? ` Complemento: "${signal}".` : '';

  if (section === 'market') {
    return [
      { id: 'mk_data', title: 'Lectura por datos', content: `${client.businessName} (${client.industry}) muestra tendencia +18% YoY en búsquedas digitales. Oportunidad por contenido educativo de cola larga + paid social.${ext}` },
      { id: 'mk_emotion', title: 'Lectura emocional', content: `${client.businessName} entra a un mercado saturado de promesas vacías. Oportunidad real: construir confianza con narrativa cercana y prueba social fuerte.${ext}` },
      { id: 'mk_competitive', title: 'Lectura competitiva', content: `${client.businessName} compite contra jugadores con presupuesto mayor pero mensaje genérico. Diferenciación: voz personal + sistema premium + nicho específico.${ext}` },
    ];
  }
  if (section === 'offer') {
    return [
      { id: 'of_outcome', title: 'Orientada a resultado', content: `Sistema integral para que ${client.founderName ?? 'el founder'} de ${client.businessName} convierta su autoridad en un flujo predecible de clientes — instalado en 30 días con garantía de resultados.${ext}` },
      { id: 'of_process', title: 'Orientada a proceso', content: `Acompañamiento estratégico semanal para ${client.businessName}: implementación de embudo, optimización continua y reporting ejecutivo — mes a mes.${ext}` },
      { id: 'of_transform', title: 'Transformacional', content: `Más que campañas: transformación completa del sistema de adquisición de ${client.businessName} en 12 semanas, con playbook propio para escalar después.${ext}` },
    ];
  }
  if (section === 'narrative') {
    return [
      { id: 'na_empathic', title: 'Voz empática', content: `Tono: empático, cercano, conversacional. Lenguaje del cliente: "me siento atascada", "necesito algo que funcione". Temas: experiencia personal, casos transformados, ciencia accesible.${ext}` },
      { id: 'na_authority', title: 'Voz experta', content: `Tono: profesional, claro, con datos. Lenguaje: "evidencia muestra que…", "el método consiste en…". Temas: investigación, casos clínicos, frameworks propios.${ext}` },
      { id: 'na_inspirational', title: 'Voz inspiracional', content: `Tono: motivacional, aspiracional. Lenguaje: "imagina si…", "vas a poder…". Temas: transformaciones, historias de éxito, visión de futuro.${ext}` },
    ];
  }
  return [
    { id: 'pe_pro', title: 'Profesional saturada (29-38)', content: 'Mujer profesional, 29-38, ingreso medio-alto. Dolor: estrés crónico, agotamiento. Deseo: recuperar energía sin abandonar carrera. Objeción: "no tengo tiempo".' },
    { id: 'pe_mom', title: 'Madre regulada (32-45)', content: 'Madre 32-45, busca regulación nerviosa para mejor crianza. Dolor: reactividad emocional, culpa. Deseo: ser ancla calmada para familia. Objeción: "ya probé muchas cosas".' },
    { id: 'pe_seek', title: 'Buscadora consciente (24-32)', content: 'Joven adulta interesada en bienestar holístico. Dolor: ansiedad social, presión por tenerlo todo resuelto. Deseo: paz interior real. Objeción: "es caro".' },
  ];
}

function regenerateFallback(args: {
  section: 'market' | 'offer' | 'narrative' | 'personas' | 'brand_architecture';
  current: AIBrainData;
  identity?: { businessName?: string; industry?: string; founderName?: string };
}): Partial<AIBrainData> {
  const { section, current, identity } = args;
  const name = identity?.businessName ?? 'la marca';
  const industry = identity?.industry ?? 'su industria';

  switch (section) {
    case 'market':
      return {
        executiveSummary: `${name} opera en ${industry}. Análisis regenerado: la marca muestra señales de tracción orgánica con margen para escalar mediante paid media. Recomendamos validar oferta con A/B durante 14 días antes de duplicar inversión.`,
        gapAnalysis: `Brecha actualizada: diferencial vs competencia más claro pero falta consistencia en frecuencia de publicación. Oportunidad de capturar SEO con contenido educativo de cola larga.`,
      };
    case 'offer':
      return {
        irresistibleOffer: `Sistema integral para que ${identity?.founderName?.split(' ')[0] ?? 'el founder'} de ${name} convierta su autoridad en un flujo de clientes predecible — instalado en 30 días con garantía de leads.`,
      };
    case 'narrative':
      return { ...current };
    case 'personas':
      return {
        buyerPersonas: (current.buyerPersonas ?? []).map((p, i) => ({
          ...p,
          description: `[Regenerado] ${p.description}`,
          pains: i === 0 ? ['Nuevo dolor primario detectado', ...p.pains.slice(0, 2)] : p.pains,
        })),
      };
    case 'brand_architecture':
      return {
        brandArchitecture: {
          mission: `${name} existe para servir su industria de ${industry} con soluciones diferenciadas.`,
          vision: `Convertir a ${name} en referente de ${industry} en los próximos 3 años.`,
          values: ['Claridad', 'Resultados', 'Cercanía', 'Honestidad'],
          pillars: [
            { name: 'Autoridad', description: 'Demostrar expertise con casos y métricas concretas.' },
            { name: 'Conexión', description: 'Hablar con el avatar como persona, no como número.' },
            { name: 'Educación', description: 'Enseñar el "cómo" para construir confianza.' },
          ],
          voiceTone: 'Cercana, directa y profesional. Evita corporativismos y promesas vacías. Usa verbos en presente y frases cortas.',
          dos: ['Hablar en primera persona', 'Citar casos reales', 'Reconocer dudas del lector'],
          donts: ['Frases hechas', 'Tecnicismos sin explicar', 'Comparativas agresivas con competencia'],
        },
      };
  }
}

function inferSystem(data: OnboardingData): AIBrainData['recommendedSystem'] {
  const bt = data.step2.businessType.toLowerCase();
  if (bt.includes('ecommerce')) return 'ecommerce';
  if (bt.includes('curso') || bt.includes('infoproducto')) return 'launch';
  if (bt.includes('coaching') || bt.includes('marca')) return 'personal_brand';
  return 'evergreen';
}
