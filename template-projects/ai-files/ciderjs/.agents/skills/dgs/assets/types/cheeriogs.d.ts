declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Cheerio for Google Apps Script (`cheeriogs`)
     * @scriptId 1ReeQ6WO8kKNxoaA_O0XEQ589cIrRvEBA9qcWpNqdOP17i47u6N9M5Xh0
     * @see https://github.com/tani/cheeriogs
     */
    namespace Cheerio {
      interface CheerioOptions {
        xmlMode?: boolean;
        decodeEntities?: boolean;
        lowerCaseTags?: boolean;
        lowerCaseAttributeNames?: boolean;
        recognizeCDATA?: boolean;
        recognizeSelfClosing?: boolean;
        normalizeWhitespace?: boolean;
        [key: string]: unknown;
      }

      interface CheerioElement {
        type: string;
        name?: string;
        attribs?: Record<string, string>;
        children?: CheerioElement[];
        parent?: CheerioElement | null;
        data?: string;
      }

      interface CheerioSelection {
        readonly length: number;
        [index: number]: CheerioElement;

        attr(): Record<string, string> | undefined;
        attr(name: string): string | undefined;
        attr(name: string, value: string | null): CheerioSelection;
        prop(name: string): unknown;
        data(): Record<string, unknown>;
        data(name: string): unknown;
        val(): string | string[] | undefined;
        val(value: string): CheerioSelection;

        text(): string;
        text(str: string): CheerioSelection;
        html(): string | null;
        html(str: string): CheerioSelection;

        hasClass(className: string): boolean;
        addClass(classNames: string): CheerioSelection;
        removeClass(className?: string): CheerioSelection;
        toggleClass(className: string): CheerioSelection;

        find(selector: string): CheerioSelection;
        parent(selector?: string): CheerioSelection;
        parents(selector?: string): CheerioSelection;
        closest(selector: string): CheerioSelection;
        next(selector?: string): CheerioSelection;
        prev(selector?: string): CheerioSelection;
        siblings(selector?: string): CheerioSelection;
        children(selector?: string): CheerioSelection;
        contents(): CheerioSelection;
        filter(
          selector:
            | string
            | ((
                this: CheerioElement,
                index: number,
                element: CheerioElement,
              ) => boolean),
        ): CheerioSelection;
        not(selector: string): CheerioSelection;
        is(selector: string): boolean;

        first(): CheerioSelection;
        last(): CheerioSelection;
        eq(index: number): CheerioSelection;
        get(): CheerioElement[];
        get(index: number): CheerioElement | undefined;
        slice(start: number, end?: number): CheerioSelection;

        each(
          func: (
            this: CheerioElement,
            index: number,
            element: CheerioElement,
          ) => unknown,
        ): CheerioSelection;
        map<T>(
          func: (
            this: CheerioElement,
            index: number,
            element: CheerioElement,
          ) => T | T[] | null | undefined,
        ): {
          get(): T[];
        };
        toArray(): CheerioElement[];

        append(content: string | CheerioSelection): CheerioSelection;
        prepend(content: string | CheerioSelection): CheerioSelection;
        after(content: string | CheerioSelection): CheerioSelection;
        before(content: string | CheerioSelection): CheerioSelection;
        remove(selector?: string): CheerioSelection;
        replaceWith(content: string | CheerioSelection): CheerioSelection;
        empty(): CheerioSelection;
        clone(): CheerioSelection;
      }

      interface CheerioAPI {
        (
          selector:
            | string
            | CheerioElement
            | CheerioElement[]
            | CheerioSelection,
          context?: string | CheerioElement | CheerioSelection,
        ): CheerioSelection;
        html(dom?: CheerioSelection | CheerioElement): string;
        xml(dom?: CheerioSelection | CheerioElement): string;
        text(dom?: CheerioSelection): string;
        root(): CheerioSelection;
      }

      function load(content: string, options?: CheerioOptions): CheerioAPI;
    }
  }
}
