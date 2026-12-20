declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Google Apps Script Firestore Library (`FirestoreApp`)
     * @scriptId 1VUSl4b1r1eoNcRWotZM3e87ygkxvXltOgyDZhixqncz9lQ3MjfT1iKFw
     * @see https://github.com/grahamearley/FirestoreGoogleAppsScript
     */
    namespace FirestoreApp {
      type ApiVersion = 'v1' | 'v1beta1' | 'v1beta2';

      type FilterOperator =
        | '<'
        | '<='
        | '>'
        | '>='
        | '=='
        | 'contains'
        | 'in'
        | 'contains_any'
        | 'nan'
        | 'null';

      type OrderDirection = 'asc' | 'desc' | 'ASCENDING' | 'DESCENDING';

      interface Document {
        fields?: Record<string, unknown>;
        createTime?: string;
        updateTime?: string;
        readTime?: string;
        name?: string;
        readonly created: Date;
        readonly updated: Date;
        readonly read: Date;
        readonly path: string | undefined;
        readonly obj: Record<string, unknown>;
        toString(): string;
      }

      interface Query {
        Select(field?: string): Query;
        Where(
          field: string,
          operator: FilterOperator | string | number | null,
          value?: unknown,
        ): Query;
        OrderBy(field: string, dir?: OrderDirection | string): Query;
        Offset(offset: number): Query;
        Limit(limit: number): Query;
        Range(start: number, end: number): Query;
        Execute(): Document[];
      }

      interface Firestore {
        getDocument(path: string): Document;
        getDocuments(path: string, ids?: string[]): Document[];
        getDocumentIds(path: string): string[];
        createDocument(
          path: string,
          fields?: Record<string, unknown>,
        ): Document;
        updateDocument(
          path: string,
          fields: Record<string, unknown>,
          mask?: boolean | string[],
        ): Document;
        deleteDocument(path: string): Record<string, never>;
        query(path: string): Query;
      }

      function getFirestore(
        email: string,
        key: string,
        projectId: string,
        apiVersion?: ApiVersion,
      ): Firestore;
    }
  }
}
