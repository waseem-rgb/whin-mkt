// Things remembered on this device until they can be saved on the signed-in person (M00-04):
// Favourites and which Menu group was open. Never throws (private mode, full storage).

const FAVOURITES_KEY = 'whinmkt.favourites';
const OPEN_GROUP_KEY = 'whinmkt.menu.openGroup';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readFavourites(store: Storage | null = storage()): string[] | null {
  try {
    const raw = store?.getItem(FAVOURITES_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : null;
  } catch {
    return null;
  }
}

export function saveFavourites(ids: string[], store: Storage | null = storage()): void {
  try {
    store?.setItem(FAVOURITES_KEY, JSON.stringify(ids));
  } catch {
    // Storage full or blocked: the choice lasts for this visit only.
  }
}

export function readOpenGroup(store: Storage | null = storage()): string | null {
  try {
    return store?.getItem(OPEN_GROUP_KEY) ?? null;
  } catch {
    return null;
  }
}

export function saveOpenGroup(id: string | null, store: Storage | null = storage()): void {
  try {
    if (id) store?.setItem(OPEN_GROUP_KEY, id);
    else store?.removeItem(OPEN_GROUP_KEY);
  } catch {
    // Not important enough to report.
  }
}
