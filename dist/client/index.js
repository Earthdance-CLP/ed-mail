// What an app's convex/ code imports. The app makes one instance (convex/mail.ts):
//
//   export const mail: Mail<typeof mailConfig> = new Mail(components.mail, { config: mailConfig, ... })
//
// (the type annotation breaks the cycle between this file and the worker module that re-exports
// mail.worker()). Everything that needs the app's secrets, its callbacks or the network runs in the
// app's own functions, built here: the component only stores rows.
import { createFunctionHandle, httpActionGeneric, internalActionGeneric } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { textProblem } from '../core/config.js';
import { secretProblem } from '../core/secrets.js';
import { nextUtcDay } from '../core/quota.js';
import { emailShell, htmlToText } from '../core/emailHtml.js';
import { GMAIL_SEND_SCOPE, GoogleError, MissingScopeError, accessToken, authUrl, exchangeCode, gmailSend, revoke } from '../core/google.js';
import { buildMime, listUnsubscribeProblem } from '../core/mime.js';
import { safeHtml } from '../core/safeHtml.js';
import { escapeHtml, isEmail, textToHtml } from '../core/text.js';
import { decryptToken, encryptToken } from '../core/tokenCrypt.js';
import { adminApi } from './admin.js';
export { adminApi };
/** What an app's onSettled mutation receives. Use `settledArgs` as its args. */
export const settledArgs = { messageId: v.string(), ok: v.boolean(), error: v.optional(v.string()), context: v.any() };
/** What an app's guard query receives; it returns whether the email is still wanted. */
export const guardArgs = { messageId: v.string(), context: v.any() };
/** How long a line waits after Gmail's rate limit (not the daily one) when Google didn't say. */
const RATE_LIMIT_WAIT_MS = 15 * 60_000;
/** When a line Gmail refused for a sending limit may try again: when Google said, else the next UTC day for the daily limit, else a while. */
const quotaWait = (quota, now) => quota.retryAt ?? (quota.daily ? nextUtcDay(now) : now + RATE_LIMIT_WAIT_MS);
/** A drain stops and schedules itself again after this long, well inside an action's time limit. */
const DRAIN_BUDGET_MS = 5 * 60_000;
/** How long a Google sign-in may take. */
const STATE_TTL_MS = 15 * 60_000;
/** "Retry failed emails" reaches back this far. */
const RETRY_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** Largest file fetched to attach. */
const MAX_FETCHED_BYTES = 15 * 1024 * 1024;
/** The most enqueueMany takes in one call (the component's MAX_ENQUEUE_MANY). */
export const MAX_ENQUEUE_MANY = 500;
/**
 * A file that isn't what was asked for, or can't be emailed at all (a web page where a PDF was
 * expected, too big). Unlike a network failure, trying again can't help, so the email goes without
 * it and the log keeps the sentence as a warning.
 */
export class AttachmentSkipped extends Error {
}
const DRIVE_FILE = /^https:\/\/drive\.google\.com\/(?:file\/d\/([\w-]+)|(?:open|uc)\?(?:[^#]*&)?id=([\w-]+))/;
const RESOURCE_KEY = /[?&]resourcekey=([\w-]+)/;
/**
 * A Google Drive share link (…/file/d/<id>/view, open?id=, uc?id=) as Drive's direct download, which
 * gives the file itself; the share link gives Drive's viewer page. Other links are returned as they are.
 */
export function directDownloadUrl(url) {
    const m = DRIVE_FILE.exec(url.trim());
    if (!m)
        return url.trim();
    // Files shared before Google's 2021 security update need their resource key to be downloaded.
    const key = RESOURCE_KEY.exec(url)?.[1];
    return `https://drive.google.com/uc?export=download&id=${m[1] ?? m[2]}${key ? `&resourcekey=${key}` : ''}`;
}
const safeDecode = (s) => {
    try {
        return decodeURIComponent(s);
    }
    catch {
        return s;
    }
};
/** The file name a download says it has (Content-Disposition), if any. */
function dispositionName(header) {
    if (!header)
        return null;
    const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
    if (star) {
        try {
            return decodeURIComponent(star[1].trim());
        }
        catch {
            // Badly encoded: fall through to the plain name.
        }
    }
    return /filename\s*=\s*"?([^";]+)"?/i.exec(header)?.[1].trim() || null;
}
/**
 * Fetches a file from the web to attach (e.g. a PDF linked from a setting). Drive share links are
 * fetched as downloads. Throws AttachmentSkipped when what comes back can't be the file (a web page,
 * not a PDF when `pdf` is asked for, too big); other errors (the site is down) are worth retrying.
 */
export async function fetchAttachment(url, fallbackName, options = {}) {
    const download = directDownloadUrl(url);
    const res = await fetch(download);
    if (!res.ok)
        throw new Error(`The attachment at ${url} couldn’t be fetched (${res.status}).`);
    const type = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.length > MAX_FETCHED_BYTES)
        throw new AttachmentSkipped(`The attachment at ${url} is too big to email.`);
    const isPdf = String.fromCharCode(...data.subarray(0, 5)) === '%PDF-';
    if (type === 'text/html' && !isPdf) {
        throw new AttachmentSkipped(`The link ${url} leads to a web page, not a file${download !== url.trim() ? ' (is the Drive file shared with “Anyone with the link”?)' : ''}.`);
    }
    if (options.pdf && !isPdf)
        throw new AttachmentSkipped(`The link ${url} doesn’t lead to a PDF.`);
    // Drive's download address ends in "uc", so its name comes from the download's header or the fallback.
    const fromUrl = download === url.trim() ? safeDecode(new URL(download).pathname.split('/').pop() || '') : '';
    let name = dispositionName(res.headers.get('content-disposition')) || fromUrl || fallbackName;
    if (options.pdf && !/\.pdf$/i.test(name))
        name += '.pdf';
    return { filename: name, contentType: options.pdf || isPdf ? 'application/pdf' : type, data };
}
/** Why the link can't be attached, or null when it can: for checking a link when it's saved. */
export async function attachmentProblem(url, options = {}) {
    try {
        await fetchAttachment(url, 'file', options);
        return null;
    }
    catch (err) {
        if (err instanceof AttachmentSkipped)
            return err.message;
        // A site that is down or a link that doesn't parse: a sentence, not the bare "fetch failed".
        return `The link ${url} couldn’t be opened (${errorText(err)}). Check it and try again.`;
    }
}
const errorText = (err) => (err instanceof ConvexError ? String(err.data) : err instanceof Error ? err.message : String(err));
export async function sha256Hex(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomState() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}
export class Mail {
    component;
    options;
    constructor(component, options) {
        this.component = component;
        this.options = options;
    }
    get config() {
        return this.options.config;
    }
    senderTitle(key) {
        return this.config.senders[key]?.title ?? key;
    }
    /** The kinds whose emails nobody may read in the log. */
    confidentialKinds() {
        return Object.entries(this.config.kinds).flatMap(([kind, k]) => (k.confidential ? [kind] : []));
    }
    /** Whether a line sends a confidential kind: what goes out on it needs that kind's check. */
    sendsConfidential(senderKey) {
        return this.confidentialKinds().some((kind) => this.kindSpec(kind).sender === senderKey);
    }
    isConfidential(kind) {
        return this.confidentialKinds().includes(kind);
    }
    /**
     * A log row as anyone may see it. A confidential email's row never held its subject, but one logged
     * before its kind was marked confidential does. Read the log through this class, not the component.
     */
    shown(m) {
        return this.isConfidential(m.kind) ? { ...m, subject: this.kindSpec(m.kind).title } : m;
    }
    kindSpec(kind) {
        const spec = this.config.kinds[kind];
        if (!spec)
            throw new ConvexError(`Unknown mail kind ${kind}.`);
        return spec;
    }
    /** The row fields shared by enqueue and sendNow, checked. */
    async prepare(msg) {
        const spec = this.kindSpec(msg.kind);
        if (spec.email === false)
            throw new ConvexError(`${spec.title} isn’t an email.`);
        const to = (Array.isArray(msg.to) ? msg.to : [msg.to]).map((a) => a.trim()).filter(Boolean);
        const cc = msg.cc?.map((a) => a.trim()).filter(Boolean);
        for (const a of [...to, ...(cc ?? []), ...(msg.replyTo ? [msg.replyTo] : [])])
            if (!isEmail(a))
                throw new ConvexError(`“${a}” isn’t an email address.`);
        if (!to.length)
            throw new ConvexError('An email needs a recipient.');
        if (msg.html === undefined && msg.text === undefined)
            throw new ConvexError('An email needs a body.');
        const unsubscribeProblem = msg.listUnsubscribe && listUnsubscribeProblem(msg.listUnsubscribe);
        if (unsubscribeProblem)
            throw new ConvexError(unsubscribeProblem);
        // A text-only email gets the same frame as the rest; the plain text comes from the body, not the frame.
        const html = msg.html ?? emailShell(textToHtml(msg.text ?? ''));
        const text = msg.text ?? htmlToText(msg.html ?? '');
        const senderKey = msg.sender ?? spec.sender;
        return {
            kind: msg.kind,
            senderKey,
            senderTitle: this.senderTitle(senderKey),
            to,
            cc: cc?.length ? cc : undefined,
            replyTo: msg.replyTo,
            subject: msg.subject.replace(/\s+/g, ' ').trim(),
            html,
            text,
            confidential: spec.confidential ? { title: spec.title, keep: this.options.keepConfidential?.() ?? false } : undefined,
            ref: msg.ref,
            scope: msg.scope,
            chain: msg.chain,
            attachments: msg.attachments?.length ? msg.attachments : undefined,
            listUnsubscribe: msg.listUnsubscribe,
            onSettled: msg.onSettled ? { handle: await createFunctionHandle(msg.onSettled.fn), context: msg.onSettled.context } : undefined,
            guard: msg.guard ? { handle: await createFunctionHandle(msg.guard.fn), context: msg.guard.context } : undefined,
            by: msg.by,
            now: Date.now(),
        };
    }
    /**
     * Queues an email from a mutation, in the caller's transaction, and makes sure its sender's drain
     * will run. Returns the message id. With no sender connected the email is logged as failed and
     * onSettled is called at once, in this transaction.
     */
    async enqueue(ctx, msg) {
        const row = await this.prepare(msg);
        const res = await ctx.runMutation(this.component.messages.enqueue, row);
        await this.afterQueued(ctx, row.senderKey, res);
        return res.id;
    }
    /**
     * Queues many emails as one batch (an email blast), from a mutation, in the caller's transaction:
     * at most 500 a call (Convex's per-transaction limits: see README), so a large batch is queued a
     * page per mutation, each scheduling the next. A message to the same recipients as one already
     * in the batch is skipped, so queueing a page again is harmless. A message the library refuses
     * (not an address, say) is counted failed in the batch and returned as refused, without failing
     * the rest. Once the batch is cancelled nothing more is queued and `cancelled` is true.
     * `batchCounts` reads the outcome; `cancelBatch` stops what hasn't gone.
     */
    async enqueueMany(ctx, batch, messages) {
        if (messages.length > MAX_ENQUEUE_MANY)
            throw new Error(`enqueueMany takes at most ${MAX_ENQUEUE_MANY} emails a call; queue the rest in another mutation.`);
        const prepared = await Promise.all(messages.map((m) => this.prepare(m).catch((err) => (err instanceof ConvexError ? { refused: errorText(err) } : Promise.reject(err)))));
        const rows = prepared.flatMap((p) => ('refused' in p ? [] : [(({ now: _now, ...row }) => row)(p)]));
        const res = await ctx.runMutation(this.component.messages.enqueueMany, { batch, messages: rows, refused: prepared.length - rows.length, now: Date.now() });
        for (const d of res.drains)
            await ctx.scheduler.runAt(d.at, this.options.worker.drain, { senderKey: d.senderKey, leaseId: d.leaseId });
        await this.callSettled(ctx, res.settled);
        const queued = [...res.results];
        const results = prepared.map((p) => ('refused' in p ? { id: null, status: 'refused', error: p.refused } : queued.shift()));
        return { cancelled: res.cancelled, results };
    }
    /** A batch's counts, or null when nothing was queued in it or cleanup deleted it (past the retention days, its emails gone). */
    async batchCounts(ctx, batch) {
        return await ctx.runQuery(this.component.batches.counts, { key: batch });
    }
    /**
     * Cancels a batch: its queued emails are cancelled (onSettled isn't called, as with a chain) and
     * enqueueMany takes no more for it. 500 a call: call again (or schedule it) while `more`.
     */
    async cancelBatch(ctx, batch) {
        return await ctx.runMutation(this.component.batches.cancel, { key: batch, now: Date.now() });
    }
    /** Schedules the drain a queued email needs, or reports an email that failed at once (no sender connected). */
    async afterQueued(ctx, senderKey, res) {
        if (res.drain)
            await ctx.scheduler.runAt(res.drain.at, this.options.worker.drain, { senderKey, leaseId: res.drain.leaseId });
        if (res.settled?.onSettled)
            await this.callSettled(ctx, [{ id: res.id, onSettled: res.settled.onSettled, error: res.settled.error }]);
    }
    /**
     * Sends one email now, from an action: one attempt, logged, the outcome returned. For test sends,
     * emails with file bytes (which aren't stored, so the log can't resend them), and "send now" buttons.
     */
    async sendNow(ctx, msg) {
        const row = await this.prepare(msg);
        const files = msg.files ?? [];
        const { onSettled: _o, guard: _g, ...logged } = row;
        const started = await ctx.runMutation(this.component.messages.start, { ...logged, files: files.map((f) => ({ filename: f.filename, contentType: f.contentType, size: f.data.length })) });
        if (started.error)
            return { id: started.id, ok: false, error: started.error };
        let error;
        let warning;
        try {
            const creds = await ctx.runQuery(this.component.senders.credentials, { key: row.senderKey });
            if (!creds)
                throw new Error(`No Google account is connected for ${row.senderTitle}.`);
            const named = await this.namedAttachments(ctx, row.attachments ?? [], new Map());
            warning = named.warning;
            const token = await this.token(ctx, creds);
            await gmailSend(token, this.mime(creds, row, [...files, ...named.files]));
            if (creds.lastError)
                await ctx.runMutation(this.component.senders.recordError, { key: row.senderKey, now: Date.now() });
        }
        catch (err) {
            error = this.problem(err, row.senderKey);
            if (err instanceof GoogleError)
                await ctx.runMutation(this.component.senders.recordError, { key: row.senderKey, error, now: Date.now() });
        }
        await ctx.runMutation(this.component.messages.finish, { id: started.id, error, warning, now: Date.now() });
        return error ? { id: started.id, ok: false, error } : { id: started.id, ok: true, ...(warning ? { warning } : {}) };
    }
    /** Cancels the still-queued emails of a chain (e.g. an offer that was withdrawn). */
    async cancelChain(ctx, chain) {
        return await ctx.runMutation(this.component.messages.cancelChain, { chain, now: Date.now() });
    }
    /** The latest email about this thing (optionally of one kind), for a status badge. */
    async statusFor(ctx, ref, kind) {
        const m = await ctx.runQuery(this.component.messages.statusFor, { ref, kind });
        return m && this.shown(m);
    }
    /** A page of the log, newest first, without bodies. */
    async list(ctx, args) {
        const page = await ctx.runQuery(this.component.messages.list, args);
        return { ...page, page: page.page.map((m) => this.shown(m)) };
    }
    /** The log searched by recipient, best matches first, without bodies. */
    async search(ctx, args) {
        return (await ctx.runQuery(this.component.messages.search, args)).map((m) => this.shown(m));
    }
    /** One email with its body, for admins; a confidential one's body is empty, whoever asks. */
    async message(ctx, id) {
        const found = await ctx.runQuery(this.component.messages.getWithBody, { id });
        return found && (this.isConfidential(found.message.kind) ? { message: this.shown(found.message), html: '', text: '' } : found);
    }
    /** Whether email for this sender can go out: Google is set up and an account is connected. */
    async ready(ctx, senderKey) {
        if (!this.options.google())
            return false;
        return (await ctx.runQuery(this.component.senders.address, { key: senderKey })) !== null;
    }
    /** The address a sender sends as (never its token), e.g. where staff notices go. */
    async noticeAddress(ctx, senderKey) {
        return await ctx.runQuery(this.component.senders.address, { key: senderKey });
    }
    /**
     * The wording for a kind: the saved one, else the built-in. Saved wording that would send a secret
     * placeholder to another address (saved before that was checked) is passed over for the built-in.
     */
    async text(ctx, kind) {
        const spec = this.kindSpec(kind).text;
        if (!spec)
            throw new ConvexError(`${this.kindSpec(kind).title} has no wording.`);
        const saved = await ctx.runQuery(this.component.texts.get, { key: kind });
        return saved && !secretProblem(spec, saved) ? { subject: saved.subject, body: saved.body, custom: true } : { ...spec.builtIn, custom: false };
    }
    /** Saves wording for a kind: cleaned (safeHtml) and checked against the kind's placeholders first. Returns it as stored. */
    async saveText(ctx, kind, t, by) {
        const spec = this.kindSpec(kind);
        const clean = { subject: spec.email === false ? '' : t.subject.replace(/\s+/g, ' ').trim(), body: safeHtml(t.body.trim()) };
        // Also as typed: cleaning would drop a style with the code in it without a word.
        const problem = (spec.text && secretProblem(spec.text, t)) ?? textProblem(spec, clean);
        if (problem)
            throw new ConvexError(problem);
        await ctx.runMutation(this.component.texts.save, { key: kind, ...clean, by, now: Date.now() });
        return clean;
    }
    async resetText(ctx, kind) {
        await ctx.runMutation(this.component.texts.reset, { key: kind });
    }
    async settings(ctx) {
        return await ctx.runQuery(this.component.settings.get, {});
    }
    async updateSettings(ctx, patch) {
        await ctx.runMutation(this.component.settings.update, patch);
    }
    /** Deletes what the retention setting no longer keeps, a batch at a time; call again while `more`. For the app's nightly cleanup. */
    async cleanup(ctx) {
        return await ctx.runMutation(this.component.maintenance.cleanup, { now: Date.now() });
    }
    /** Queues again the emails from a sender that failed in the last week (after it was connected or repaired). */
    async retryFailed(ctx, senderKey) {
        const res = await ctx.runMutation(this.component.messages.retryFailed, { senderKey, since: Date.now() - RETRY_WINDOW_MS, exceptKinds: this.confidentialKinds(), now: Date.now() });
        if (res.drain)
            await ctx.scheduler.runAt(res.drain.at, this.options.worker.drain, { senderKey, leaseId: res.drain.leaseId });
        return res.count;
    }
    /** Queues the stored copy of an email again. Only for kinds that resend 'stored' and aren't confidential. */
    async resend(ctx, messageId, by) {
        const m = await ctx.runQuery(this.component.messages.get, { id: messageId });
        if (!m)
            throw new ConvexError('That email is no longer in the log.');
        const spec = this.config.kinds[m.kind];
        if (this.isConfidential(m.kind))
            throw new ConvexError(`${spec.title} is confidential: its content isn’t kept, so it can’t be sent again from here.`);
        if (spec?.resend === 'rebuild')
            throw new ConvexError(`${spec.title} is made afresh each time: send it again from where it belongs.`);
        const res = await ctx.runMutation(this.component.messages.resend, { id: messageId, by, senderTitle: this.senderTitle(m.senderKey), now: Date.now() });
        await this.afterQueued(ctx, m.senderKey, res);
        return res.id;
    }
    // ── Sending ──────────────────────────────────────────────────────────────────────────────────
    secret() {
        const s = this.options.encryptionSecret();
        if (!s)
            throw new Error('The secret for Google tokens isn’t set on this deployment.');
        return s;
    }
    googleClient() {
        const c = this.options.google();
        if (!c)
            throw new Error('Google sign-in isn’t set up on this deployment (no OAuth client id and secret).');
        return c;
    }
    /** An access token for the sender: the cached one while it has a minute left, else a fresh one, cached. */
    async token(ctx, creds, fresh = false) {
        if (!fresh && creds.accessTokenEnc && (creds.accessTokenExpiresAt ?? 0) > Date.now() + 60_000)
            return await decryptToken(this.secret(), creds.accessTokenEnc);
        const got = await accessToken(this.googleClient(), await decryptToken(this.secret(), creds.refreshTokenEnc));
        await ctx.runMutation(this.component.senders.cacheToken, { key: creds.key, accessTokenEnc: await encryptToken(this.secret(), got.token), expiresAt: got.expiresAt });
        return got.token;
    }
    mime(creds, m, files) {
        return buildMime({
            from: { email: creds.fromEmail ?? creds.account, name: creds.fromName },
            to: m.to,
            cc: m.cc,
            replyTo: m.replyTo ?? creds.replyTo,
            subject: m.subject,
            html: m.html,
            text: m.text,
            attachments: files,
            listUnsubscribe: m.listUnsubscribe,
        });
    }
    problem(err, senderKey) {
        return err instanceof GoogleError ? `Gmail (${this.senderTitle(senderKey)}) didn’t send it: ${err.message}` : errorText(err);
    }
    /** The named files to attach, and a warning for each one left off (AttachmentSkipped). */
    async namedAttachments(ctx, names, cache) {
        const files = [];
        const skipped = [];
        for (const name of names) {
            if (!cache.has(name)) {
                const resolve = this.options.attachments?.[name];
                if (!resolve)
                    throw new Error(`The app has no attachment called “${name}”.`);
                try {
                    cache.set(name, await resolve(ctx));
                }
                catch (err) {
                    if (!(err instanceof AttachmentSkipped))
                        throw err;
                    cache.set(name, err);
                }
            }
            const file = cache.get(name);
            if (file instanceof AttachmentSkipped)
                skipped.push(`Sent without the ${name} attachment: ${file.message}`);
            else if (file)
                files.push(file);
        }
        return { files, warning: skipped.length ? skipped.join(' ') : undefined };
    }
    async callSettled(ctx, calls) {
        for (const c of calls) {
            try {
                await ctx.runMutation(c.onSettled.handle, { messageId: c.id, ok: !c.error, error: c.error, context: c.onSettled.context ?? null });
            }
            catch (err) {
                console.error(`onSettled for email ${c.id} failed: ${errorText(err)}`);
            }
        }
    }
    /** Sends what is due for one sender, paced, then schedules itself for the next due time or stops. */
    async drain(ctx, senderKey, leaseId) {
        const started = Date.now();
        const title = this.senderTitle(senderKey);
        const files = new Map();
        const pause = this.options.pauseMs ?? 1500;
        const sleep = this.options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
        let creds = null;
        let token = null;
        let cleared = false;
        let sentOne = false;
        let held = false;
        const dailyCap = this.dailyCap(senderKey);
        while (!held && Date.now() - started < DRAIN_BUDGET_MS) {
            const claim = await ctx.runMutation(this.component.drain.claim, { senderKey, senderTitle: title, leaseId, batch: this.options.batch ?? 20, dailyCap, now: Date.now() });
            if (claim.state === 'notMine')
                return;
            // Held by its daily cap or Gmail's limit: release reschedules this drain for when it is let go.
            if (claim.state === 'held')
                break;
            if (claim.state === 'notConnected') {
                await this.callSettled(ctx, claim.settled);
                return;
            }
            if (!claim.messages.length)
                break;
            for (const { message: m, html, text, guard } of claim.messages) {
                if (guard) {
                    let wanted = true;
                    try {
                        wanted = await ctx.runQuery(guard.handle, { messageId: m.id, context: guard.context ?? null });
                    }
                    catch (err) {
                        console.error(`The guard for email ${m.id} failed, so it is sent: ${errorText(err)}`);
                    }
                    if (!wanted) {
                        await ctx.runMutation(this.component.drain.cancel, { id: m.id, now: Date.now() });
                        continue;
                    }
                }
                let attached;
                try {
                    attached = await this.namedAttachments(ctx, m.attachments, files);
                }
                catch (err) {
                    // The file's problem, not the sender's: retried like any failure, and kept off the sender's line.
                    await this.settle(ctx, m.id, `The email wasn’t sent: ${errorText(err)}`);
                    continue;
                }
                if (sentOne && pause)
                    await sleep(pause);
                // Renews the lease right before the send; a drain that ran past its lease stops here instead of
                // sending what the drain that took over now owns.
                const go = await ctx.runMutation(this.component.drain.begin, { id: m.id, senderKey, leaseId, dailyCap, now: Date.now() });
                if (go === 'lost')
                    return;
                if (go === 'skip')
                    continue;
                if (go === 'held') {
                    held = true;
                    break;
                }
                try {
                    creds ??= await ctx.runQuery(this.component.senders.credentials, { key: senderKey });
                    if (!creds)
                        throw new Error(`No Google account is connected for ${title}.`);
                    const mime = this.mime(creds, { ...m, replyTo: m.replyTo ?? undefined, listUnsubscribe: m.listUnsubscribe ?? undefined, html, text }, attached.files);
                    token ??= await this.token(ctx, creds);
                    try {
                        await gmailSend(token, mime);
                    }
                    catch (err) {
                        // A cached token Google stopped taking early: one fresh token, one more try.
                        if (!(err instanceof GoogleError && err.auth))
                            throw err;
                        token = await this.token(ctx, creds, true);
                        await gmailSend(token, mime);
                    }
                    sentOne = true;
                    if (creds.lastError && !cleared) {
                        await ctx.runMutation(this.component.senders.recordError, { key: senderKey, now: Date.now() });
                        cleared = true;
                    }
                    await this.settle(ctx, m.id, undefined, attached.warning);
                }
                catch (err) {
                    const problem = this.problem(err, senderKey);
                    if (err instanceof GoogleError && err.quota) {
                        // The account sent too much: not this email's fault, so it waits (no attempt counted) instead of failing.
                        await ctx.runMutation(this.component.quota.hold, { senderKey, leaseId, until: quotaWait(err.quota, Date.now()), reason: problem, now: Date.now() });
                        held = true;
                        break;
                    }
                    if (err instanceof GoogleError && err.auth) {
                        // Retrying can't help until someone signs in again: everything queued for this sender fails now.
                        await this.callSettled(ctx, await ctx.runMutation(this.component.drain.failSender, { senderKey, error: problem, now: Date.now() }));
                        await ctx.runMutation(this.component.drain.release, { senderKey, leaseId, now: Date.now() });
                        return;
                    }
                    await ctx.runMutation(this.component.senders.recordError, { key: senderKey, error: problem, now: Date.now() });
                    await this.settle(ctx, m.id, problem);
                }
            }
        }
        const next = await ctx.runMutation(this.component.drain.release, { senderKey, leaseId, now: Date.now() });
        if (next !== null)
            await ctx.scheduler.runAt(next, this.options.worker.drain, { senderKey, leaseId });
    }
    /** The line's daily cap, from the config. */
    dailyCap(senderKey) {
        return this.config.senders[senderKey]?.dailyCap;
    }
    /** Records one attempt; calls onSettled when that was the last word. */
    async settle(ctx, id, error, warning) {
        const call = await ctx.runMutation(this.component.drain.settle, { id, error, warning, now: Date.now() });
        if (call)
            await this.callSettled(ctx, [call]);
    }
    // ── The daily report ─────────────────────────────────────────────────────────────────────────
    /**
     * Emails the failures nobody was told about yet to the address in the settings (none: nothing),
     * from the digest sender, or any healthy one if that one is broken. Marks them reported once sent.
     */
    async digest(ctx) {
        const { digestTo } = await ctx.runQuery(this.component.settings.get, {});
        if (!digestTo)
            return null;
        const failures = (await ctx.runQuery(this.component.maintenance.unreported, { limit: 200 })).map((m) => this.shown(m));
        if (!failures.length)
            return null;
        const senders = await ctx.runQuery(this.component.senders.list, {});
        const preferred = senders.find((s) => s.key === this.config.digestSender);
        const sender = preferred && !preferred.lastError ? preferred : (senders.find((s) => !s.lastError && s.key in this.config.senders) ?? preferred);
        if (!sender)
            return null;
        const kindTitle = (k) => this.config.kinds[k]?.title ?? k;
        const when = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
        const rows = failures
            .map((f) => `<tr><td>${escapeHtml(when(f.createdAt))} UTC</td><td>${escapeHtml(kindTitle(f.kind))}</td><td>${escapeHtml(f.to.join(', '))}</td><td>${escapeHtml(f.subject)}</td><td>${escapeHtml(f.error ?? '')}</td></tr>`)
            .join('\n');
        const link = this.options.logUrl?.();
        const html = [
            `<p>${failures.length === 1 ? 'One email' : `${failures.length} emails`} failed since the last report.</p>`,
            '<table cellpadding="4" border="1" style="border-collapse:collapse"><tr><th>When</th><th>Email</th><th>To</th><th>Subject</th><th>Why</th></tr>',
            rows,
            '</table>',
            link ? `<p><a href="${escapeHtml(link)}">See them in the log</a>, where you can send them again.</p>` : '',
        ].join('\n');
        const res = await this.sendNow(ctx, {
            kind: 'mail.digest',
            sender: sender.key,
            to: digestTo,
            subject: `${failures.length} email${failures.length === 1 ? '' : 's'} failed`,
            html,
        });
        if (!res.ok)
            return null;
        await ctx.runMutation(this.component.maintenance.markReported, { ids: failures.map((f) => f.id), now: Date.now() });
        return { sent: failures.length };
    }
    // ── The app's worker functions ───────────────────────────────────────────────────────────────
    /** The internal actions the app exports from convex/mailWorker.ts: `export const { drain, revoke, digest } = mail.worker()`. */
    worker() {
        return {
            drain: internalActionGeneric({
                args: { senderKey: v.string(), leaseId: v.string() },
                returns: v.null(),
                handler: async (ctx, { senderKey, leaseId }) => {
                    await this.drain(ctx, senderKey, leaseId);
                    return null;
                },
            }),
            revoke: internalActionGeneric({
                args: { refreshTokenEnc: v.string() },
                returns: v.null(),
                handler: async (_ctx, { refreshTokenEnc }) => {
                    await revoke(await decryptToken(this.secret(), refreshTokenEnc)).catch(() => { });
                    return null;
                },
            }),
            digest: internalActionGeneric({
                args: {},
                returns: v.null(),
                handler: async (ctx) => {
                    await this.digest(ctx);
                    return null;
                },
            }),
        };
    }
    // ── Google sign-in ───────────────────────────────────────────────────────────────────────────
    redirectUri() {
        return `${this.options.siteUrl().replace(/\/+$/, '')}${this.options.callbackPath ?? '/google/oauth/callback'}`;
    }
    /** Starts a sign-in for one sender line; the browser goes to the URL this returns. */
    async startConnect(ctx, senderKey, by) {
        if (!(senderKey in this.config.senders))
            throw new ConvexError(`Unknown sender ${senderKey}.`);
        const client = this.options.google();
        if (!client)
            throw new ConvexError('Google sign-in isn’t set up on this deployment yet: set the OAuth client id and secret.');
        const state = randomState();
        const loginHint = await ctx.runMutation(this.component.senders.startConnect, { key: senderKey, stateHash: await sha256Hex(state), by, expiresAt: Date.now() + STATE_TTL_MS });
        return { url: authUrl({ clientId: client.id, redirectUri: this.redirectUri(), state, scope: GMAIL_SEND_SCOPE, loginHint: loginHint ?? undefined }) };
    }
    /**
     * Google's redirect back after a sign-in. Returns null when the state isn't one of this
     * library's, so an app with other Google sign-ins on the same path can try its own next.
     */
    async handleOAuthCallback(ctx, request) {
        const url = new URL(request.url);
        const state = url.searchParams.get('state');
        if (!state)
            return null;
        const stateHash = await sha256Hex(state);
        const pending = await ctx.runQuery(this.component.senders.peekState, { stateHash, now: Date.now() });
        if (!pending)
            return null;
        const back = (result) => new Response(null, { status: 302, headers: { Location: this.options.afterConnect(result) } });
        const code = url.searchParams.get('code');
        if (!code)
            return back({ senderKey: pending.senderKey, error: url.searchParams.get('error') === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google didn’t finish the sign-in.' });
        try {
            const got = await exchangeCode({ client: this.googleClient(), redirectUri: this.redirectUri(), code, scope: GMAIL_SEND_SCOPE });
            const done = await ctx.runMutation(this.component.senders.finishConnect, {
                stateHash,
                account: got.email,
                refreshTokenEnc: await encryptToken(this.secret(), got.refreshToken),
                now: Date.now(),
            });
            return done ? back({ senderKey: done.senderKey }) : back({ error: 'The sign-in took too long. Try again.' });
        }
        catch (err) {
            if (err instanceof MissingScopeError)
                await this.options.onScopeMissing?.(ctx, err);
            return back({ senderKey: pending.senderKey, error: errorText(err) });
        }
    }
    /** Connects a line to the Google account another line is signed in to (see senders.shareConnection). */
    async shareConnection(ctx, senderKey, fromKey, by) {
        if (!(senderKey in this.config.senders) || !(fromKey in this.config.senders))
            throw new ConvexError('Unknown sender line.');
        return await ctx.runMutation(this.component.senders.shareConnection, { key: senderKey, fromKey, by, now: Date.now() });
    }
    /** Adds the Google callback to the app's router, when nothing else of the app's uses the same path. */
    registerRoutes(http) {
        http.route({
            path: this.options.callbackPath ?? '/google/oauth/callback',
            method: 'GET',
            handler: httpActionGeneric(async (ctx, request) => (await this.handleOAuthCallback(ctx, request)) ?? new Response('This sign-in link has expired. Start again.', { status: 400 })),
        });
    }
    /** The admin queries and mutations, each behind the app's own checks: `export const { ... } = mail.adminApi({...})` in convex/mailAdmin.ts. */
    adminApi(o) {
        return adminApi(this, o);
    }
}
//# sourceMappingURL=index.js.map