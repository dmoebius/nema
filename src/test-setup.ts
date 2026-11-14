import "@testing-library/jest-dom";

// Required for React 19 + testing-library in jsdom
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Node >= 24 ships Web Storage (localStorage/sessionStorage) as globals, on by
// default since Node 26. That built-in shadows jsdom's storage and is unusable
// without --localstorage-file, so `localStorage` is effectively broken in tests.
// Install a deterministic in-memory Storage to make tests runtime-independent.
function memoryStorage(): Storage {
  let store: Record<string, string> = {};
  return {
    get length() {
      return Object.keys(store).length;
    },
    clear: () => {
      store = {};
    },
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = String(v);
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
  } as Storage;
}

for (const name of ["localStorage", "sessionStorage"]) {
  Object.defineProperty(globalThis, name, {
    value: memoryStorage(),
    configurable: true,
    writable: true,
  });
}
