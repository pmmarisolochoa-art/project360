import { onWriteError } from './onWriteError';
import { cambioOptimista, bajaOptimista } from './escrituraOptimista';
import { create } from 'zustand';
import type { TeamMember } from '@/types/teamMember';
import { TeamMembersRepo } from '@/services/repositories';

/**
 * Mete a la persona en la lista: la reemplaza si ya está, la añade si no.
 *
 * Antes se añadía a ciegas, y desde que invitar ACTUALIZA la ficha existente en
 * vez de crear otra, el endpoint devuelve el id que ya estaba — así que un
 * `push` dejaba a la misma persona dos veces en pantalla. Duplicado solo en el
 * navegador, que desaparecía al recargar: peor todavía, porque parece que la
 * base se rompió cuando no le pasa nada.
 *
 * Es la tercera vez esta semana que un "añadir sin mirar si ya está" muerde:
 * la ficha al invitar, el login al crear la cuenta, y ahora la lista en
 * memoria. Si una operación se puede repetir, tiene que ser idempotente en
 * TODAS sus capas — no basta con arreglarla en la base.
 */
function upsert(lista: TeamMember[], nuevo: TeamMember): TeamMember[] {
  return lista.some((m) => m.id === nuevo.id)
    ? lista.map((m) => (m.id === nuevo.id ? { ...m, ...nuevo } : m))
    : [...lista, nuevo];
}

interface TeamMembersState {
  members: TeamMember[];
  /** Reemplaza todo el set (usado en bootstrap). */
  hydrate: (members: TeamMember[]) => void;
  /** Devuelve si la base la guardó de verdad (false = falló y ya se revirtió). */
  add: (member: TeamMember) => Promise<boolean>;
  /** Agrega solo al estado local (la fila ya la creó el backend — no re-inserta). */
  addLocal: (member: TeamMember) => void;
  update: (id: string, patch: Partial<TeamMember>) => void;
  remove: (id: string) => void;
}

export const useTeamMembersStore = create<TeamMembersState>((set, get) => ({
  members: [],

  hydrate: (members) => set({ members }),

  add: (member) => {
    const antes = get().members;
    set({ members: upsert(antes, member) });
    // Aquí el alta puede ser un reemplazo (upsert), así que revertir es
    // devolver la lista a como estaba: no basta con quitar por id.
    const fallo = onWriteError('teamMembers.create', 'No se pudo guardar a esa persona. Se quitó de la lista: vuelve a intentarlo.', () => set({ members: antes }));
    return TeamMembersRepo.create(member).then(
      () => true,
      (e: unknown) => {
        fallo(e);
        return false;
      },
    );
  },

  addLocal: (member) => set((s) => ({ members: upsert(s.members, member) })),

  update: (id, patch) => {
    const revertir = cambioOptimista(() => get().members, (members) => set({ members }), id, patch);
    void TeamMembersRepo.update(id, patch).catch(onWriteError('teamMembers.update', 'No se pudieron guardar los cambios de esa persona. Se deshicieron en pantalla.', revertir));
  },

  remove: (id) => {
    const revertir = bajaOptimista(() => get().members, (members) => set({ members }), id);
    void TeamMembersRepo.remove(id).catch(onWriteError('teamMembers.remove', 'No se pudo eliminar a esa persona. Vuelve a aparecer porque sigue ahí.', revertir));
  },
}));

/** Selector helper para usar fuera de componentes. */
export const teamMembersForClient = (clientId: string): TeamMember[] =>
  useTeamMembersStore.getState().members.filter((m) => m.clientId === clientId);
