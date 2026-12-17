import { mockChain } from "@ciderjs/vitest-plugin-gas-mock";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  createPropertiesStore,
  InvalidPropertyValueError,
  MissingPropertyError,
  parseBoolean,
  parsePositiveInteger,
} from "@/config/properties";

describe("createPropertiesStore", () => {
  let backingStore: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    backingStore = new Map<string, string>();
    mockChain("PropertiesService.getScriptProperties", () => ({
      getProperty: (key: string) => backingStore.get(key) ?? null,
      setProperty: (key: string, value: string) => {
        backingStore.set(key, value);
        return {} as GoogleAppsScript.Properties.Properties;
      },
      deleteProperty: (key: string) => {
        backingStore.delete(key);
        return {} as GoogleAppsScript.Properties.Properties;
      },
    }));
  });

  const schema = {
    API_KEY: { required: true },
    TIMEOUT_MS: {
      required: false,
      defaultValue: 5_000,
      parse: parsePositiveInteger,
    },
    DEBUG_MODE: {
      required: false,
      defaultValue: false,
      parse: parseBoolean,
    },
    OPTIONAL_LABEL: {
      required: false,
    },
  } as const;

  test("必須プロパティが未設定の場合は MissingPropertyError を投げる", () => {
    const store = createPropertiesStore(schema);
    expect(() => store.get("API_KEY")).toThrow(MissingPropertyError);
  });

  test("デフォルト値とパーサが型安全に動作する", () => {
    const store = createPropertiesStore(schema);
    backingStore.set("API_KEY", "secret-key");

    expect(store.get("API_KEY")).toBe("secret-key");
    expect(store.get("TIMEOUT_MS")).toBe(5_000);
    expect(store.get("DEBUG_MODE")).toBe(false);
    expect(store.get("OPTIONAL_LABEL")).toBeUndefined();

    backingStore.set("TIMEOUT_MS", "15000");
    backingStore.set("DEBUG_MODE", "true");
    expect(store.get("TIMEOUT_MS")).toBe(15_000);
    expect(store.get("DEBUG_MODE")).toBe(true);
  });

  test("パースに失敗した場合は InvalidPropertyValueError を投げる", () => {
    const store = createPropertiesStore(schema);
    backingStore.set("TIMEOUT_MS", "-10");
    expect(() => store.get("TIMEOUT_MS")).toThrow(InvalidPropertyValueError);

    backingStore.set("DEBUG_MODE", "maybe");
    expect(() => store.get("DEBUG_MODE")).toThrow(InvalidPropertyValueError);
  });

  test("set / getOrNull / remove / loadAll が正しく動作する", () => {
    const store = createPropertiesStore(schema);
    store.set("API_KEY", "token-123");
    store.set("TIMEOUT_MS", 8_000);
    store.set("OPTIONAL_LABEL", "bot");

    expect(store.getOrNull("API_KEY")).toBe("token-123");
    expect(store.loadAll()).toEqual({
      API_KEY: "token-123",
      TIMEOUT_MS: 8_000,
      DEBUG_MODE: false,
      OPTIONAL_LABEL: "bot",
    });

    store.remove("OPTIONAL_LABEL");
    expect(store.getOrNull("OPTIONAL_LABEL")).toBeNull();
  });
});
