export type PropertiesScope = "script" | "user" | "document";

export type WebhookPayloadFormat = "text" | "content";

export interface RequiredPropertyDef<T = string> {
  readonly required: true;
  readonly parse?: (raw: string) => T;
}

export type OptionalWithDefaultPropertyDef<T = string> =
  | {
      readonly required?: false;
      readonly defaultValue: string;
      readonly parse?: (raw: string) => string;
    }
  | {
      readonly required?: false;
      readonly defaultValue: T;
      readonly parse: (raw: string) => T;
    };

export interface OptionalPropertyDef<T = string> {
  readonly required?: false;
  readonly defaultValue?: undefined;
  readonly parse?: (raw: string) => T;
}

export type PropertyDefinition<T = string> =
  | RequiredPropertyDef<T>
  | OptionalWithDefaultPropertyDef<T>
  | OptionalPropertyDef<T>;

export type PropertiesSchema = Record<string, PropertyDefinition<unknown>>;

type WidenLiteral<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T;

type InferBaseType<TDef> = TDef extends {
  readonly parse: (raw: string) => infer R;
}
  ? R
  : TDef extends { readonly defaultValue: infer D }
    ? Exclude<D, undefined> extends never
      ? string
      : WidenLiteral<Exclude<D, undefined>>
    : string;

export type InferPropertyValue<TDef> = TDef extends { readonly required: true }
  ? InferBaseType<TDef>
  : TDef extends { readonly defaultValue: infer D }
    ? Exclude<D, undefined> extends never
      ? InferBaseType<TDef> | undefined
      : InferBaseType<TDef>
    : InferBaseType<TDef> | undefined;

export type InferSchemaValues<TSchema extends PropertiesSchema> = {
  readonly [K in keyof TSchema]: InferPropertyValue<TSchema[K]>;
};

export class MissingPropertyError extends Error {
  readonly propertyKey: string;

  constructor(propertyKey: string) {
    super(
      `Required property "${propertyKey}" is not configured in PropertiesService.`,
    );
    this.name = "MissingPropertyError";
    this.propertyKey = propertyKey;
  }
}

export class InvalidPropertyValueError extends Error {
  readonly propertyKey: string;
  readonly rawValue: string;

  constructor(propertyKey: string, rawValue: string, cause?: unknown) {
    const detail = cause instanceof Error ? `: ${cause.message}` : "";
    super(`Invalid value for property "${propertyKey}"${detail}`);
    this.name = "InvalidPropertyValueError";
    this.propertyKey = propertyKey;
    this.rawValue = rawValue;
  }
}

export function parsePositiveInteger(raw: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Expected a positive integer, received "${raw}".`);
  }
  return parsed;
}

export function parseBoolean(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new Error(`Expected a boolean ("true" | "false"), received "${raw}".`);
}

export function parseWebhookFormat(raw: string): WebhookPayloadFormat {
  if (raw === "text" || raw === "content") {
    return raw;
  }
  throw new Error(
    `Expected webhook format "text" or "content", received "${raw}".`,
  );
}

function resolveProperties(
  scope: PropertiesScope,
): GoogleAppsScript.Properties.Properties {
  const props =
    scope === "script"
      ? PropertiesService.getScriptProperties()
      : scope === "user"
        ? PropertiesService.getUserProperties()
        : PropertiesService.getDocumentProperties();

  if (props == null) {
    throw new Error(
      `PropertiesService for scope "${scope}" is not available in this context.`,
    );
  }
  return props;
}

export interface TypedPropertiesStore<TSchema extends PropertiesSchema> {
  get<K extends keyof TSchema & string>(key: K): InferPropertyValue<TSchema[K]>;
  getOrNull<K extends keyof TSchema & string>(
    key: K,
  ): InferBaseType<TSchema[K]> | null;
  set<K extends keyof TSchema & string>(
    key: K,
    value: InferBaseType<TSchema[K]>,
  ): void;
  remove<K extends keyof TSchema & string>(key: K): void;
  loadAll(): InferSchemaValues<TSchema>;
}

/**
 * スキーマに基づいて型安全に PropertiesService へアクセスするストアを生成する
 */
export function createPropertiesStore<const TSchema extends PropertiesSchema>(
  schema: TSchema,
  scope: PropertiesScope = "script",
): TypedPropertiesStore<TSchema> {
  function parseRawValue<K extends keyof TSchema & string>(
    key: K,
    raw: string,
  ): InferBaseType<TSchema[K]> {
    const def = schema[key];
    if (def?.parse != null) {
      try {
        return def.parse(raw) as InferBaseType<TSchema[K]>;
      } catch (err) {
        throw new InvalidPropertyValueError(key, raw, err);
      }
    }
    return raw as InferBaseType<TSchema[K]>;
  }

  function get<K extends keyof TSchema & string>(
    key: K,
  ): InferPropertyValue<TSchema[K]> {
    const props = resolveProperties(scope);
    const raw = props.getProperty(key);
    const def = schema[key];

    if (raw == null || raw === "") {
      if (def?.required === true) {
        throw new MissingPropertyError(key);
      }
      if (
        def != null &&
        "defaultValue" in def &&
        def.defaultValue !== undefined
      ) {
        return def.defaultValue as InferPropertyValue<TSchema[K]>;
      }
      return undefined as InferPropertyValue<TSchema[K]>;
    }

    return parseRawValue(key, raw) as InferPropertyValue<TSchema[K]>;
  }

  function getOrNull<K extends keyof TSchema & string>(
    key: K,
  ): InferBaseType<TSchema[K]> | null {
    const props = resolveProperties(scope);
    const raw = props.getProperty(key);
    if (raw == null || raw === "") {
      return null;
    }
    return parseRawValue(key, raw);
  }

  function set<K extends keyof TSchema & string>(
    key: K,
    value: InferBaseType<TSchema[K]>,
  ): void {
    const props = resolveProperties(scope);
    props.setProperty(key, String(value));
  }

  function remove<K extends keyof TSchema & string>(key: K): void {
    const props = resolveProperties(scope);
    props.deleteProperty(key);
  }

  function loadAll(): InferSchemaValues<TSchema> {
    const entries: Record<string, unknown> = {};
    for (const key of Object.keys(schema)) {
      entries[key] = get(key as keyof TSchema & string);
    }
    return entries as InferSchemaValues<TSchema>;
  }

  return {
    get,
    getOrNull,
    set,
    remove,
    loadAll,
  };
}

/**
 * Webhook Bot で使用する ScriptProperties のスキーマ定義。
 * プラットフォーム固有のキーは利用するサービスに合わせて Script Properties へ設定してください。
 */
export const APP_PROPERTIES_SCHEMA = {
  WEBHOOK_SECRET: {
    required: false,
    defaultValue: "",
  },
  OUTGOING_WEBHOOK_URL: {
    required: false,
    defaultValue: "",
  },
  OUTGOING_WEBHOOK_FORMAT: {
    required: false,
    defaultValue: "text" as WebhookPayloadFormat,
    parse: parseWebhookFormat,
  },
  LINE_CHANNEL_ACCESS_TOKEN: {
    required: false,
    defaultValue: "",
  },
  SLACK_BOT_TOKEN: {
    required: false,
    defaultValue: "",
  },
  DISCORD_BOT_TOKEN: {
    required: false,
    defaultValue: "",
  },
  ERROR_WEBHOOK_URL: {
    required: false,
    defaultValue: "",
  },
  ERROR_WEBHOOK_FORMAT: {
    required: false,
    defaultValue: "text" as WebhookPayloadFormat,
    parse: parseWebhookFormat,
  },
  LOCK_TIMEOUT_MS: {
    required: false,
    defaultValue: 10_000,
    parse: parsePositiveInteger,
  },
} as const satisfies PropertiesSchema;

export const appProperties = createPropertiesStore(
  APP_PROPERTIES_SCHEMA,
  "script",
);
