export declare const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export declare const GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export declare const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export type GoogleScope = typeof GMAIL_SEND_SCOPE | typeof GMAIL_READONLY_SCOPE | typeof CALENDAR_EVENTS_SCOPE;
/** The OAuth client from Google Cloud. */
export interface GoogleClient {
    id: string;
    secret: string;
}
/**
 * A failure talking to Google. `auth` is true when the sign-in itself no longer works (a revoked
 * grant, a changed password, a rejected access token), so retrying can't help until someone signs
 * in again.
 */
export declare class GoogleError extends Error {
    readonly auth: boolean;
    /**
     * Gmail refused because the account sent too much (a sending limit, a rate limit): not this
     * email's fault, so it waits rather than counting as a failed attempt. `daily` for the daily
     * limit; `retryAt` when Google said when to try again.
     */
    readonly quota?: {
        daily: boolean;
        retryAt?: number;
    } | undefined;
    constructor(message: string, auth: boolean, 
    /**
     * Gmail refused because the account sent too much (a sending limit, a rate limit): not this
     * email's fault, so it waits rather than counting as a failed attempt. `daily` for the daily
     * limit; `retryAt` when Google said when to try again.
     */
    quota?: {
        daily: boolean;
        retryAt?: number;
    } | undefined);
}
/**
 * A sign-in that didn't grant the asked-for scope. Google has already granted the rest (openid,
 * email), so `token` is a live grant: the refresh token, or the access token when Google sent none.
 * The library doesn't revoke it, because revoking any token ends the account's whole grant to the
 * OAuth client, including other sign-ins the app still uses. The app revokes it with `revoke(token)`
 * when nothing else of its own uses `email` (null when Google didn't say which account it was).
 */
export declare class MissingScopeError extends GoogleError {
    readonly token: string;
    readonly email: string | null;
    constructor(message: string, token: string, email: string | null);
}
/** Google's sign-in page, asking for the account's email and this one scope. */
export declare function authUrl(o: {
    clientId: string;
    redirectUri: string;
    state: string;
    scope: GoogleScope;
    loginHint?: string;
}): string;
/** Trades the code Google sent back for a refresh token (which must carry `scope`), and says which account signed in. */
export declare function exchangeCode(o: {
    client: GoogleClient;
    redirectUri: string;
    code: string;
    scope: GoogleScope;
}): Promise<{
    refreshToken: string;
    email: string;
}>;
/** A fresh access token, and when it stops working (ms). Google's last about an hour. */
export declare function accessToken(client: GoogleClient, refreshToken: string): Promise<{
    token: string;
    expiresAt: number;
}>;
/** Sends a raw MIME message (./mime.ts) from the signed-in account. */
export declare function gmailSend(token: string, mime: string): Promise<void>;
/** Whether Gmail's answer is a sending limit (429, or 403 with a limit reason or "limit exceeded"), and which. */
export declare function quotaOf(status: number, message: string, reasons: string[]): GoogleError['quota'];
/** Tells Google the app no longer needs the token (a refresh or access token; either ends the grant). Best effort. */
export declare function revoke(token: string): Promise<void>;
//# sourceMappingURL=google.d.ts.map