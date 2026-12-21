export type PropertyScope = "document" | "script" | "user";

function getBackingProperties(
  scope: PropertyScope,
): GoogleAppsScript.Properties.Properties {
  switch (scope) {
    case "document": {
      const docProps = PropertiesService.getDocumentProperties();
      return docProps ?? PropertiesService.getScriptProperties();
    }
    case "script":
      return PropertiesService.getScriptProperties();
    case "user":
      return PropertiesService.getUserProperties();
  }
}

export interface TypedPropertyStore {
  getJson<T>(key: string, fallback: T): T;
  setJson<T>(key: string, value: T): void;
  getString(key: string, fallback?: string): string;
  setString(key: string, value: string): void;
  remove(key: string): void;
  clearCache(): void;
}

/**
 * PropertiesService を Proxy ベースの実行内メモリキャッシュ付きでラップする。
 * Document / Script / User の3スコープを明示的に分離して誤用を防ぐ。
 */
export function createPropertyStore(scope: PropertyScope): TypedPropertyStore {
  const memoryCache: Record<string, string | null> = {};

  const rawProxy = new Proxy(memoryCache, {
    get(target, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop in target) {
        return target[prop];
      }
      const val = getBackingProperties(scope).getProperty(prop);
      target[prop] = val;
      return val;
    },
    set(target, prop, value: string | null) {
      if (typeof prop !== "string") return false;
      const store = getBackingProperties(scope);
      if (value == null) {
        store.deleteProperty(prop);
        target[prop] = null;
      } else {
        store.setProperty(prop, value);
        target[prop] = value;
      }
      return true;
    },
  });

  return {
    getJson<T>(key: string, fallback: T): T {
      const raw = rawProxy[key];
      if (raw == null || raw === "") return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    },
    setJson<T>(key: string, value: T): void {
      rawProxy[key] = JSON.stringify(value);
    },
    getString(key: string, fallback = ""): string {
      const raw = rawProxy[key];
      return raw ?? fallback;
    },
    setString(key: string, value: string): void {
      rawProxy[key] = value;
    },
    remove(key: string): void {
      rawProxy[key] = null;
    },
    clearCache(): void {
      for (const k of Object.keys(memoryCache)) {
        delete memoryCache[k];
      }
    },
  };
}
