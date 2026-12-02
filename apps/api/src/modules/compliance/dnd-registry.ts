// M07-08: do-not-disturb registries (India's NCPR / DND, the UAE's DNCR). The Compliance guard asks
// a registry whether each number is registered; what an unknown or stale answer means is pack data
// (`unknownStatus`: both packs block). A real registry connection (the DLT operator's scrubbing
// service, TDRA's DNCR) is a later adapter behind this interface; on this computer the mock list
// below answers (WD-41).

export const DND_REGISTRY = Symbol('DndRegistry');

/** An answer older than this is treated as "not checked" (WD-41). */
export const DND_FRESH_HOURS = 24;

export type DndAnswer = { registered: boolean; checkedAt: Date };

export interface DndRegistry {
  /** Answers per number (E.164). A number missing from the map has no answer (not checked / unavailable). */
  lookup(registry: string, phones: readonly string[], now: Date): Promise<Map<string, DndAnswer>>;
}

/**
 * Sample numbers (fake, from the seeded sample contacts) on the mock registries:
 * - NCPR (India): +919820174218 is registered; +919820126704 has never been checked.
 * - DNCR (UAE): +971501079190 is registered; +971501126704 has never been checked.
 * Every other number is "not registered", checked just now. A number ending in 0098 answers with
 * a check 3 days old (stale), so the guard treats it as not checked.
 */
export const MOCK_DND_LIST: Record<string, { registered: string[]; neverChecked: string[] }> = {
  NCPR: { registered: ['+919820174218'], neverChecked: ['+919820126704'] },
  DNCR: { registered: ['+971501079190'], neverChecked: ['+971501126704'] },
};

export class MockDndRegistry implements DndRegistry {
  private readonly lists: Record<string, { registered: Set<string>; neverChecked: Set<string> }>;

  constructor(lists: Record<string, { registered: string[]; neverChecked: string[] }> = MOCK_DND_LIST) {
    this.lists = Object.fromEntries(
      Object.entries(lists).map(([registry, list]) => [registry, { registered: new Set(list.registered), neverChecked: new Set(list.neverChecked) }]),
    );
  }

  /** Tests add their own numbers. */
  add(registry: string, phone: string, kind: 'registered' | 'neverChecked' = 'registered'): void {
    this.lists[registry] ??= { registered: new Set(), neverChecked: new Set() };
    this.lists[registry]![kind].add(phone);
  }

  async lookup(registry: string, phones: readonly string[], now: Date): Promise<Map<string, DndAnswer>> {
    const list = this.lists[registry];
    const out = new Map<string, DndAnswer>();
    for (const phone of phones) {
      if (list?.neverChecked.has(phone)) continue;
      const checkedAt = phone.endsWith('0098') ? new Date(now.getTime() - 3 * 86_400_000) : now;
      out.set(phone, { registered: list?.registered.has(phone) ?? false, checkedAt });
    }
    return out;
  }
}

/** True / false from a fresh answer; undefined when there is none or it is too old. */
export function dndStatusOf(answer: DndAnswer | undefined, now: Date): boolean | undefined {
  if (!answer) return undefined;
  if (now.getTime() - answer.checkedAt.getTime() > DND_FRESH_HOURS * 3_600_000) return undefined;
  return answer.registered;
}
