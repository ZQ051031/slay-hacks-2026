const LEGACY_KEY = 'quizforge-v1';
export const SYNC_CHANNEL = 'quizforge-workspace';
const STORE = 'workspace';
const KEY = 'state';

export function readLegacyState(storage) {
  try {
    const state = JSON.parse(storage.getItem(LEGACY_KEY));
    if (state && typeof state.notes === 'string' && Array.isArray(state.cards) && Array.isArray(state.reviewDays)) {
      return { ...state, noteCopies: [], revision: 0 };
    }
  } catch {
    // Local storage may be unavailable in some browser modes.
  }
  return { notes: '', cards: [], reviewDays: [], noteCopies: [], revision: 0 };
}

export function openWorkspace(indexedDB) {
  if (!indexedDB) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(SYNC_CHANNEL, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readWorkspace(database, fallback) {
  if (!database) return fallback;
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE).objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result ?? fallback);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return fallback;
  }
}

export function mergeNoteEdit(state, base, notes) {
  if (state.notes === base) return { ...state, notes };
  if (notes === base || notes === state.notes || state.noteCopies.includes(notes)) return state;
  return { ...state, noteCopies: [...state.noteCopies, notes] };
}

export async function updateWorkspace(database, fallback, change) {
  if (!database) return { state: change(fallback), saved: false };

  let next;
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      const request = store.get(KEY);
      request.onsuccess = () => {
        const latest = request.result ?? fallback;
        next = { ...change(latest), revision: latest.revision + 1 };
        store.put(next, KEY);
      };
      transaction.oncomplete = () => resolve({ state: next, saved: true });
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    return { state: next ?? change(fallback), saved: false };
  }
}
