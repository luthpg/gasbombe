declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Google Apps Script Library `DayJS`
     * Default locale is set to `ja`.
     * @scriptId 1ShsRhHc8tgPy5wGOzUvgEhOedJUQD53m-gd8lG2MOgs-dXC_aCZn9lFB
     * @version based on dayjs@1.9.3
     */
    namespace dayjs {
      namespace dayjs {
        type ConfigType = string | number | Date | Dayjs | null | undefined;

        type OptionType =
          | { locale?: string; format?: string; utc?: boolean }
          | string
          | string[];

        type UnitTypeShort = "d" | "D" | "M" | "y" | "h" | "m" | "s" | "ms";
        type UnitType =
          | "millisecond"
          | "second"
          | "minute"
          | "hour"
          | "day"
          | "month"
          | "year"
          | "date"
          | UnitTypeShort;

        type OpUnitType = UnitType | "week" | "w";
        type QUnitType = UnitType | "quarter" | "Q";

        interface ILocale {
          name: string;
          weekdays?: string[];
          months?: string[];
          weekStart?: number;
          weekdaysShort?: string[];
          monthsShort?: string[];
          weekdaysMin?: string[];
          ordinal?: (n: number) => number | string;
          formats: Partial<{
            LT: string;
            LTS: string;
            L: string;
            LL: string;
            LLL: string;
            LLLL: string;
          }>;
          relativeTime: Partial<{
            future: string;
            past: string;
            s: string;
            m: string;
            mm: string;
            h: string;
            hh: string;
            d: string;
            dd: string;
            M: string;
            MM: string;
            y: string;
            yy: string;
          }>;
        }

        interface Dayjs {
          clone(): Dayjs;
          isValid(): boolean;
          year(): number;
          year(value: number): Dayjs;
          month(): number;
          month(value: number): Dayjs;
          date(): number;
          date(value: number): Dayjs;
          day(): number;
          day(value: number): Dayjs;
          hour(): number;
          hour(value: number): Dayjs;
          minute(): number;
          minute(value: number): Dayjs;
          second(): number;
          second(value: number): Dayjs;
          millisecond(): number;
          millisecond(value: number): Dayjs;
          set(unit: UnitType, value: number): Dayjs;
          get(unit: UnitType): number;
          add(value: number, unit: OpUnitType): Dayjs;
          subtract(value: number, unit: OpUnitType): Dayjs;
          startOf(unit: OpUnitType): Dayjs;
          endOf(unit: OpUnitType): Dayjs;
          format(template?: string): string;
          diff(
            date: ConfigType,
            unit?: QUnitType | OpUnitType,
            float?: boolean,
          ): number;
          valueOf(): number;
          unix(): number;
          daysInMonth(): number;
          toDate(): Date;
          toJSON(): string;
          toISOString(): string;
          toString(): string;
          utcOffset(): number;
          isBefore(date: ConfigType, unit?: OpUnitType): boolean;
          isSame(date: ConfigType, unit?: OpUnitType): boolean;
          isAfter(date: ConfigType, unit?: OpUnitType): boolean;
          locale(): string;
          locale(preset: string | ILocale, object?: Partial<ILocale>): Dayjs;
        }

        interface DayjsConstructor {
          new (config?: ConfigType): Dayjs;
          prototype: Dayjs;
        }

        type PluginFunc<T = unknown> = (
          option: T,
          c: DayjsConstructor,
          d: typeof dayjs,
        ) => void;

        function extend<T = unknown>(plugin: PluginFunc<T>, option?: T): Dayjs;

        function locale(
          preset?: string | ILocale,
          object?: Partial<ILocale>,
          isLocal?: boolean,
        ): string;

        function isDayjs(d: unknown): d is Dayjs;

        function unix(t: number): Dayjs;

        const Ls: Record<string, ILocale>;
      }

      function dayjs(config?: dayjs.ConfigType): dayjs.Dayjs;
    }
  }
}
