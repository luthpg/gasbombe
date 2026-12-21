declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Google Apps Script OAuth2 Library
     * @scriptId 1B7FSrk5Zi6L1rSxxTDgDEUsPzlukDsi4KGuTMorsTQHhGBzBkMun4iDF
     * @see https://github.com/googleworkspace/apps-script-oauth2
     */
    namespace OAuth2 {
      const TOKEN_FORMAT: {
        readonly JSON: "application/json";
        readonly FORM_URL_ENCODED: "application/x-www-form-urlencoded";
      };

      type TokenFormat = (typeof TOKEN_FORMAT)[keyof typeof TOKEN_FORMAT];

      interface TokenPayload {
        code?: string;
        client_id?: string;
        client_secret?: string;
        redirect_uri?: string;
        grant_type?: string;
        [key: string]: unknown;
      }

      type TokenPayloadHandler = (
        tokenPayload: TokenPayload,
      ) => Record<string, unknown>;

      interface Token {
        access_token?: string;
        refresh_token?: string;
        id_token?: string;
        token_type?: string;
        expires_in?: number;
        expiresAt?: number;
        granted_time?: number;
        scope?: string;
        [key: string]: unknown;
      }

      interface Storage {
        getValue(key: string, optSkipMemoryCheck?: boolean): unknown;
        setValue(key: string, value: unknown): void;
        removeValue(key: string): void;
        reset(): void;
      }

      interface OAuth2Service {
        setAuthorizationBaseUrl(authorizationBaseUrl: string): OAuth2Service;
        setTokenUrl(tokenUrl: string): OAuth2Service;
        setRefreshUrl(refreshUrl: string): OAuth2Service;
        setTokenFormat(tokenFormat: TokenFormat): OAuth2Service;
        setTokenHeaders(tokenHeaders: Record<string, string>): OAuth2Service;
        setTokenMethod(tokenMethod: string): OAuth2Service;
        /** Upstream method name in apps-script-oauth2 (spelled "Verififer"). */
        setCodeVerififer(codeVerifier: string): OAuth2Service;
        generateCodeVerifier(): OAuth2Service;
        setCodeChallengeMethod(method: "S256" | "plain"): OAuth2Service;
        setTokenPayloadHandler(
          tokenHandler: TokenPayloadHandler,
        ): OAuth2Service;
        setCallbackFunction(callbackFunctionName: string): OAuth2Service;
        setClientId(clientId: string): OAuth2Service;
        setClientSecret(clientSecret: string): OAuth2Service;
        setPropertyStore(
          propertyStore: GoogleAppsScript.Properties.Properties,
        ): OAuth2Service;
        setCache(cache: GoogleAppsScript.Cache.Cache): OAuth2Service;
        setLock(lock: GoogleAppsScript.Lock.Lock): OAuth2Service;
        setScope(
          scope: string | string[],
          optSeparator?: string,
        ): OAuth2Service;
        setParam(name: string, value: string): OAuth2Service;
        setPrivateKey(privateKey: string): OAuth2Service;
        setIssuer(issuer: string): OAuth2Service;
        setAdditionalClaims(
          additionalClaims: Record<string, unknown>,
        ): OAuth2Service;
        setSubject(subject: string): OAuth2Service;
        setExpirationMinutes(expirationMinutes: string | number): OAuth2Service;
        setGrantType(grantType: string): OAuth2Service;
        setRedirectUri(redirectUri: string): OAuth2Service;
        getRedirectUri(): string;
        getAuthorizationUrl(
          optAdditionalParameters?: Record<string, string>,
        ): string;
        handleCallback(
          callbackRequest:
            | GoogleAppsScript.Events.DoGet
            | Record<string, unknown>,
        ): boolean;
        hasAccess(): boolean;
        getAccessToken(): string;
        getIdToken(): string | undefined;
        reset(): void;
        getLastError(): Error | unknown;
        refresh(): void;
        getStorage(): Storage;
        getToken(optSkipMemoryCheck?: boolean): Token | null;
      }

      function createService(serviceName: string): OAuth2Service;
      function getRedirectUri(optScriptId?: string): string;
      function getServiceNames(
        propertyStore: GoogleAppsScript.Properties.Properties,
      ): string[];
    }
  }
}
