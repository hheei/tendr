// @ts-check

const LAZY_CACHE_SYM = Symbol.for("tendr.lazyModules.v1");

/** @returns {Map<string, any>} */
function moduleCache() {
  return /** @type {any} */ (globalThis)[LAZY_CACHE_SYM] ??= new Map();
}

/** @param {string} key @param {any} mod */
export function registerLazyModule(key, mod) {
  moduleCache().set(key, mod);
}

/** @param {string} key */
export function peekLazyModule(key) {
  return moduleCache().get(key) ?? null;
}

/** @param {string} key @param {() => Promise<any>} loader */
export async function loadLazyModule(key, loader) {
  const cache = moduleCache();
  if (cache.has(key)) return cache.get(key);
  const inflightKey = `inflight:${key}`;
  let pending = cache.get(inflightKey);
  if (!pending) {
    pending = Promise.resolve().then(loader).then((mod) => {
      cache.set(key, mod);
      cache.delete(inflightKey);
      return mod;
    }, (err) => {
      cache.delete(inflightKey);
      throw err;
    });
    cache.set(inflightKey, pending);
  }
  return pending;
}
