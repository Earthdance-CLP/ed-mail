// Google sign-in (OAuth 2.0, web server flow) and Gmail's send endpoint, with plain fetch. Each
// sender is one Google account that allowed the app to send mail as it (gmail.send only: such a
// sign-in can't read the mailbox). An app may use the same helpers for a read-only sign-in of its
// own (ed-schedule's chef inbox, and its Google Calendar sync with calendar.events). Nothing here reads the environment: the app passes its OAuth
// client in.
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
/**
 * A failure talking to Google. `auth` is true when the sign-in itself no longer works (a revoked
 * grant, a changed password, a rejected access token), so retrying can't help until someone signs
 * in again.
 */
export class GoogleError extends Error {
    auth;
    quota;
    constructor(message, auth, 
    /**
     * Gmail refused because the account sent too much (a sending limit, a rate limit): not this
     * email's fault, so it waits rather than counting as a failed attempt. `daily` for the daily
     * limit; `retryAt` when Google said when to try again.
     */
    quota) {
        super(message);
        this.auth = auth;
        this.quota = quota;
        this.name = 'GoogleError';
    }
}
/**
 * A sign-in that didn't grant the asked-for scope. Google has already granted the rest (openid,
 * email), so `token` is a live grant: the refresh token, or the access token when Google sent none.
 * The library doesn't revoke it, because revoking any token ends the account's whole grant to the
 * OAuth client, including other sign-ins the app still uses. The app revokes it with `revoke(token)`
 * when nothing else of its own uses `email` (null when Google didn't say which account it was).
 */
export class MissingScopeError extends GoogleError {
    token;
    email;
    constructor(message, token, email) {
        super(message, false);
        this.token = token;
        this.email = email;
        this.name = 'MissingScopeError';
    }
}
/** Google's sign-in page, asking for the account's email and this one scope. */
export function authUrl(o) {
    const params = new URLSearchParams({
        client_id: o.clientId,
        redirect_uri: o.redirectUri,
        response_type: 'code',
        scope: ['openid', 'email', o.scope].join(' '),
        // offline + consent: Google hands back a refresh token every time, so the app can keep sending (or reading).
        access_type: 'offline',
        prompt: 'consent select_account',
        state: o.state,
    });
    if (o.loginHint)
        params.set('login_hint', o.loginHint);
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}
async function tokenRequest(params) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
    });
    const body = (await res.json().catch(() => ({})));
    if (!res.ok)
        throw googleProblem(body, res.status);
    return body;
}
function googleProblem(body, status) {
    const err = body.error;
    if (err === 'invalid_grant')
        return new GoogleError('Google no longer accepts this sign-in (the password changed or access was removed). Sign in to Google again.', true);
    const detail = typeof body.error_description === 'string' ? body.error_description : typeof err === 'string' ? err : JSON.stringify(err ?? body);
    return new GoogleError(`Google answered ${status}: ${detail}`, status === 401);
}
const SCOPE_MISSING = {
    [GMAIL_SEND_SCOPE]: 'Google sign-in didn’t include permission to send email. Try again and tick “Send email on your behalf”.',
    [GMAIL_READONLY_SCOPE]: 'Google sign-in didn’t include permission to read email. Try again and tick “View your email messages and settings”.',
    [CALENDAR_EVENTS_SCOPE]: 'Google sign-in didn’t include permission to change calendar events. Try again and tick “View and edit events on all your calendars”.',
};
/** Trades the code Google sent back for a refresh token (which must carry `scope`), and says which account signed in. */
export async function exchangeCode(o) {
    const body = await tokenRequest({ code: o.code, client_id: o.client.id, client_secret: o.client.secret, redirect_uri: o.redirectUri, grant_type: 'authorization_code' });
    const scopes = String(body.scope ?? '').split(' ');
    if (!scopes.includes(o.scope)) {
        const issued = typeof body.refresh_token === 'string' ? body.refresh_token : body.access_token;
        if (typeof issued === 'string')
            throw new MissingScopeError(SCOPE_MISSING[o.scope], issued, signedInEmail(body.id_token));
        throw new GoogleError(SCOPE_MISSING[o.scope], false);
    }
    if (typeof body.refresh_token !== 'string')
        throw new GoogleError('Google didn’t hand back a refresh token. Try again.', false);
    const email = signedInEmail(body.id_token);
    if (!email)
        throw new GoogleError('Google didn’t say which account signed in. Try again.', false);
    return { refreshToken: body.refresh_token, email };
}
/** The account in Google's ID token, lowercased, or null. It came straight from Google over HTTPS, so its claims can be read without checking the signature. */
function signedInEmail(idToken) {
    try {
        const claims = JSON.parse(atob(String(idToken ?? '')
            .split('.')[1]
            ?.replace(/-/g, '+')
            .replace(/_/g, '/') ?? '') || '{}');
        return typeof claims.email === 'string' ? claims.email.toLowerCase() : null;
    }
    catch {
        return null;
    }
}
/** A fresh access token, and when it stops working (ms). Google's last about an hour. */
export async function accessToken(client, refreshToken) {
    const body = await tokenRequest({ refresh_token: refreshToken, client_id: client.id, client_secret: client.secret, grant_type: 'refresh_token' });
    if (typeof body.access_token !== 'string')
        throw new GoogleError('Google didn’t hand back an access token.', false);
    const seconds = typeof body.expires_in === 'number' ? body.expires_in : 3600;
    return { token: body.access_token, expiresAt: Date.now() + seconds * 1000 };
}
/** Sends a raw MIME message (./mime.ts) from the signed-in account. */
export async function gmailSend(token, mime) {
    const res = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'message/rfc822' },
        body: mime,
    });
    if (res.ok)
        return;
    const body = (await res.json().catch(() => ({})));
    const message = body.error?.message ?? res.statusText;
    throw new GoogleError(`Gmail answered ${res.status}: ${message}`, res.status === 401, quotaOf(res.status, message, (body.error?.errors ?? []).map((e) => e.reason ?? '')));
}
const QUOTA_REASONS = ['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded'];
/** Whether Gmail's answer is a sending limit (429, or 403 with a limit reason or "limit exceeded"), and which. */
export function quotaOf(status, message, reasons) {
    const limited = status === 429 || (status === 403 && (reasons.some((r) => QUOTA_REASONS.includes(r)) || /limit exceeded/i.test(message)));
    if (!limited)
        return undefined;
    const retryAt = Date.parse(/retry after (\S+?)\.?(?:\s|$)/i.exec(message)?.[1] ?? '');
    return { daily: reasons.includes('dailyLimitExceeded') || /daily/i.test(message), ...(Number.isNaN(retryAt) ? {} : { retryAt }) };
}
/** Tells Google the app no longer needs the token (a refresh or access token; either ends the grant). Best effort. */
export async function revoke(token) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => { });
}
//# sourceMappingURL=google.js.map