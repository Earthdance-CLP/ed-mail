import { type FunctionReference, type HttpRouter } from 'convex/server';
import { v, type Infer } from 'convex/values';
import type { FunctionArgs, FunctionReturnType, Scheduler } from 'convex/server';
import type { ComponentApi } from '../component/_generated/component.js';
import { type BuiltInKind, type MailConfig } from '../core/config.js';
import { type GoogleClient, MissingScopeError } from '../core/google.js';
import { type ListUnsubscribe, type MimeAttachment } from '../core/mime.js';
import { adminApi, type AdminApiOptions } from './admin.js';
export type { ComponentApi };
export { adminApi };
export type { AdminApiOptions };
type RunQuery = <Q extends FunctionReference<'query', 'public' | 'internal'>>(query: Q, args: FunctionArgs<Q>) => Promise<FunctionReturnType<Q>>;
type RunMutation = <M extends FunctionReference<'mutation', 'public' | 'internal'>>(mutation: M, args: FunctionArgs<M>) => Promise<FunctionReturnType<M>>;
export type RunQueryCtx = {
    runQuery: RunQuery;
};
export type RunMutationCtx = {
    runQuery: RunQuery;
    runMutation: RunMutation;
};
export type EnqueueCtx = RunMutationCtx & {
    scheduler: Scheduler;
};
export type RunActionCtx = EnqueueCtx;
export type SenderOf<C> = C extends MailConfig<infer S, string> ? S : never;
export type KindOf<C> = C extends MailConfig<string, infer K> ? K | BuiltInKind : never;
/** What an app's onSettled mutation receives. Use `settledArgs` as its args. */
export declare const settledArgs: {
    messageId: import("convex/values").VString<string, "required">;
    ok: import("convex/values").VBoolean<boolean, "required">;
    error: import("convex/values").VString<string | undefined, "optional">;
    context: import("convex/values").VAny<any, "required", string>;
};
export type Settled = Infer<ReturnType<typeof v.object<typeof settledArgs>>>;
/** What an app's guard query receives; it returns whether the email is still wanted. */
export declare const guardArgs: {
    messageId: import("convex/values").VString<string, "required">;
    context: import("convex/values").VAny<any, "required", string>;
};
export type SettledRef = FunctionReference<'mutation', 'internal', Settled>;
export type GuardRef = FunctionReference<'query', 'internal', {
    messageId: string;
    context: unknown;
}, boolean>;
export interface OutgoingMessage<C extends MailConfig> {
    kind: KindOf<C>;
    to: string | string[];
    cc?: string[];
    replyTo?: string;
    subject: string;
    /** At least one of html and text; the other is made from it. */
    html?: string;
    text?: string;
    /** Defaults to the kind's sender. */
    sender?: SenderOf<C>;
    /** What the email is about in the app, for the badge beside it and the log's link. */
    ref?: {
        type: string;
        id: string;
    };
    scope?: string;
    /** Queueing with the same chain cancels an older one still queued, so a resend during retries sends once. */
    chain?: string;
    /** Named files (MailOptions.attachments), fetched when sending. */
    attachments?: string[];
    /**
     * One-click unsubscribe for bulk email (Gmail and Yahoo require it of bulk senders): sent as the
     * List-Unsubscribe and List-Unsubscribe-Post headers. `url` is https and unique to the recipient,
     * and must unsubscribe them on a POST without asking anything more.
     */
    listUnsubscribe?: ListUnsubscribe;
    /** Called once with the final outcome: sent, or failed after the retries. */
    onSettled?: {
        fn: SettledRef;
        context?: unknown;
    };
    /** Asked before each attempt whether the email is still wanted; if not, it is cancelled quietly. */
    guard?: {
        fn: GuardRef;
        context?: unknown;
    };
    /** Who caused it, for the log. */
    by?: string;
}
export interface MailOptions<C extends MailConfig> {
    config: C;
    /** The Google OAuth client, read from the app's environment when called; null when not set up. */
    google: () => GoogleClient | null;
    /** The secret Google tokens are encrypted with (ed-schedule: GOOGLE_CLIENT_SECRET). */
    encryptionSecret: () => string | undefined;
    /** The deployment's HTTP actions URL (process.env.CONVEX_SITE_URL), for Google's redirect. */
    siteUrl: () => string;
    /** Where Google sends people back to on the app's HTTP router. Register it in Google Cloud. */
    callbackPath?: string;
    /** Where the browser goes after a sign-in: the app's page for senders. */
    afterConnect: (result: {
        senderKey?: string;
        error?: string;
    }) => string;
    /**
     * A sender sign-in that didn't grant gmail.send still left a live grant for the account. The
     * library doesn't revoke it (that would end every other sign-in the app has for the account); the
     * app may, with `revoke(refused.token)` from `@earthdance/mail/core`, when nothing of its own uses
     * `refused.email`. The admin is sent to `afterConnect` with the error either way.
     */
    onScopeMissing?: (ctx: RunActionCtx, refused: MissingScopeError) => Promise<void>;
    /** The app's worker (convex/mailWorker.ts re-exporting mail.worker()), for scheduling it. */
    worker: {
        drain: FunctionReference<'action', 'internal', {
            senderKey: string;
            leaseId: string;
        }, null>;
        revoke: FunctionReference<'action', 'internal', {
            refreshTokenEnc: string;
        }, null>;
    };
    /** Named attachments: the file to attach, or null to send without it. Fetched once per drain. */
    attachments?: Record<string, (ctx: RunQueryCtx) => Promise<MimeAttachment | null>>;
    /** A link to the log, for the failure report. */
    logUrl?: () => string | undefined;
    /**
     * True on a local backend only: confidential emails (KindSpec.confidential) keep their body in the
     * component's tables, so a developer or an end-to-end test can read the code. The admin api doesn't
     * show it there either. Tie it to something production can't have, such as a localhost address.
     */
    keepConfidential?: () => boolean;
    /** Pause between two sends from one account. Gmail allows roughly 150 a minute. */
    pauseMs?: number;
    /** For tests: how to wait. */
    sleep?: (ms: number) => Promise<void>;
    /** Messages a drain claims at a time. */
    batch?: number;
}
/** What enqueueMany did with each message, in order. */
export type EnqueueManyResult = {
    id: string;
    status: 'queued' | 'failed';
} | {
    id: null;
    status: 'skipped';
} | {
    id: null;
    status: 'refused';
    error: string;
};
/** A batch's messages by outcome; `queued` includes those being sent. Each message counts once, however often it is retried or resent. */
export interface BatchCounts {
    total: number;
    queued: number;
    sent: number;
    failed: number;
    cancelled: number;
    /** When cancelBatch was called, or null. */
    cancelledAt: number | null;
}
/** The most enqueueMany takes in one call (the component's MAX_ENQUEUE_MANY). */
export declare const MAX_ENQUEUE_MANY = 500;
/**
 * A file that isn't what was asked for, or can't be emailed at all (a web page where a PDF was
 * expected, too big). Unlike a network failure, trying again can't help, so the email goes without
 * it and the log keeps the sentence as a warning.
 */
export declare class AttachmentSkipped extends Error {
}
export interface FetchAttachmentOptions {
    /** Attach only a real PDF (checked by its first bytes, not just its type). */
    pdf?: boolean;
}
/**
 * A Google Drive share link (…/file/d/<id>/view, open?id=, uc?id=) as Drive's direct download, which
 * gives the file itself; the share link gives Drive's viewer page. Other links are returned as they are.
 */
export declare function directDownloadUrl(url: string): string;
/**
 * Fetches a file from the web to attach (e.g. a PDF linked from a setting). Drive share links are
 * fetched as downloads. Throws AttachmentSkipped when what comes back can't be the file (a web page,
 * not a PDF when `pdf` is asked for, too big); other errors (the site is down) are worth retrying.
 */
export declare function fetchAttachment(url: string, fallbackName: string, options?: FetchAttachmentOptions): Promise<MimeAttachment>;
/** Why the link can't be attached, or null when it can: for checking a link when it's saved. */
export declare function attachmentProblem(url: string, options?: FetchAttachmentOptions): Promise<string | null>;
export declare function sha256Hex(text: string): Promise<string>;
export declare class Mail<C extends MailConfig> {
    readonly component: ComponentApi;
    readonly options: MailOptions<C>;
    constructor(component: ComponentApi, options: MailOptions<C>);
    get config(): C;
    senderTitle(key: string): string;
    /** The kinds whose emails nobody may read in the log. */
    private confidentialKinds;
    /** Whether a line sends a confidential kind: what goes out on it needs that kind's check. */
    sendsConfidential(senderKey: string): boolean;
    isConfidential(kind: string): boolean;
    /**
     * A log row as anyone may see it. A confidential email's row never held its subject, but one logged
     * before its kind was marked confidential does. Read the log through this class, not the component.
     */
    private shown;
    private kindSpec;
    /** The row fields shared by enqueue and sendNow, checked. */
    private prepare;
    /**
     * Queues an email from a mutation, in the caller's transaction, and makes sure its sender's drain
     * will run. Returns the message id. With no sender connected the email is logged as failed and
     * onSettled is called at once, in this transaction.
     */
    enqueue(ctx: EnqueueCtx, msg: OutgoingMessage<C>): Promise<string>;
    /**
     * Queues many emails as one batch (an email blast), from a mutation, in the caller's transaction:
     * at most 500 a call (Convex's per-transaction limits: see README), so a large batch is queued a
     * page per mutation, each scheduling the next. A message to the same recipients as one already
     * in the batch is skipped, so queueing a page again is harmless. A message the library refuses
     * (not an address, say) is counted failed in the batch and returned as refused, without failing
     * the rest. Once the batch is cancelled nothing more is queued and `cancelled` is true.
     * `batchCounts` reads the outcome; `cancelBatch` stops what hasn't gone.
     */
    enqueueMany(ctx: EnqueueCtx, batch: string, messages: OutgoingMessage<C>[]): Promise<{
        cancelled: boolean;
        results: EnqueueManyResult[];
    }>;
    /** A batch's counts, or null when nothing was queued in it or cleanup deleted it (past the retention days, its emails gone). */
    batchCounts(ctx: RunQueryCtx, batch: string): Promise<BatchCounts | null>;
    /**
     * Cancels a batch: its queued emails are cancelled (onSettled isn't called, as with a chain) and
     * enqueueMany takes no more for it. 500 a call: call again (or schedule it) while `more`.
     */
    cancelBatch(ctx: RunMutationCtx, batch: string): Promise<{
        cancelled: number;
        more: boolean;
    }>;
    /** Schedules the drain a queued email needs, or reports an email that failed at once (no sender connected). */
    private afterQueued;
    /**
     * Sends one email now, from an action: one attempt, logged, the outcome returned. For test sends,
     * emails with file bytes (which aren't stored, so the log can't resend them), and "send now" buttons.
     */
    sendNow(ctx: RunActionCtx, msg: Omit<OutgoingMessage<C>, 'onSettled' | 'guard' | 'chain'> & {
        files?: MimeAttachment[];
    }): Promise<{
        id: string;
        ok: true;
        warning?: string;
    } | {
        id: string;
        ok: false;
        error: string;
    }>;
    /** Cancels the still-queued emails of a chain (e.g. an offer that was withdrawn). */
    cancelChain(ctx: RunMutationCtx, chain: string): Promise<number>;
    /** The latest email about this thing (optionally of one kind), for a status badge. */
    statusFor(ctx: RunQueryCtx, ref: {
        type: string;
        id: string;
    }, kind?: KindOf<C>): Promise<{
        attachments: Array<string>;
        attempts: number;
        batch: string | null;
        by: string | null;
        cc: Array<string>;
        createdAt: number;
        error: string | null;
        files: Array<{
            contentType: string;
            filename: string;
            size: number;
        }>;
        heldUntil: number | null;
        id: string;
        kind: string;
        listUnsubscribe: {
            mailto?: string;
            url: string;
        } | null;
        nextAttemptAt: number | null;
        ref: {
            id: string;
            type: string;
        } | null;
        replyTo: string | null;
        resendOf: string | null;
        scope: string | null;
        senderKey: string;
        sentAt: number | null;
        settledAt: number | null;
        status: "queued" | "sending" | "sent" | "failed" | "cancelled";
        subject: string;
        to: Array<string>;
        warning: string | null;
    } | null>;
    /** A page of the log, newest first, without bodies. */
    list(ctx: RunQueryCtx, args: FunctionArgs<ComponentApi['messages']['list']>): Promise<{
        page: {
            attachments: Array<string>;
            attempts: number;
            batch: string | null;
            by: string | null;
            cc: Array<string>;
            createdAt: number;
            error: string | null;
            files: Array<{
                contentType: string;
                filename: string;
                size: number;
            }>;
            heldUntil: number | null;
            id: string;
            kind: string;
            listUnsubscribe: {
                mailto?: string;
                url: string;
            } | null;
            nextAttemptAt: number | null;
            ref: {
                id: string;
                type: string;
            } | null;
            replyTo: string | null;
            resendOf: string | null;
            scope: string | null;
            senderKey: string;
            sentAt: number | null;
            settledAt: number | null;
            status: "queued" | "sending" | "sent" | "failed" | "cancelled";
            subject: string;
            to: Array<string>;
            warning: string | null;
        }[];
        continueCursor: string;
        isDone: boolean;
        pageStatus?: "SplitRecommended" | "SplitRequired" | null;
        splitCursor?: string | null;
    }>;
    /** The log searched by recipient, best matches first, without bodies. */
    search(ctx: RunQueryCtx, args: FunctionArgs<ComponentApi['messages']['search']>): Promise<{
        attachments: Array<string>;
        attempts: number;
        batch: string | null;
        by: string | null;
        cc: Array<string>;
        createdAt: number;
        error: string | null;
        files: Array<{
            contentType: string;
            filename: string;
            size: number;
        }>;
        heldUntil: number | null;
        id: string;
        kind: string;
        listUnsubscribe: {
            mailto?: string;
            url: string;
        } | null;
        nextAttemptAt: number | null;
        ref: {
            id: string;
            type: string;
        } | null;
        replyTo: string | null;
        resendOf: string | null;
        scope: string | null;
        senderKey: string;
        sentAt: number | null;
        settledAt: number | null;
        status: "queued" | "sending" | "sent" | "failed" | "cancelled";
        subject: string;
        to: Array<string>;
        warning: string | null;
    }[]>;
    /** One email with its body, for admins; a confidential one's body is empty, whoever asks. */
    message(ctx: RunQueryCtx, id: string): Promise<{
        html: string;
        message: {
            attachments: Array<string>;
            attempts: number;
            batch: string | null;
            by: string | null;
            cc: Array<string>;
            createdAt: number;
            error: string | null;
            files: Array<{
                contentType: string;
                filename: string;
                size: number;
            }>;
            heldUntil: number | null;
            id: string;
            kind: string;
            listUnsubscribe: {
                mailto?: string;
                url: string;
            } | null;
            nextAttemptAt: number | null;
            ref: {
                id: string;
                type: string;
            } | null;
            replyTo: string | null;
            resendOf: string | null;
            scope: string | null;
            senderKey: string;
            sentAt: number | null;
            settledAt: number | null;
            status: "queued" | "sending" | "sent" | "failed" | "cancelled";
            subject: string;
            to: Array<string>;
            warning: string | null;
        };
        text: string;
    } | null>;
    /** Whether email for this sender can go out: Google is set up and an account is connected. */
    ready(ctx: RunQueryCtx, senderKey: SenderOf<C>): Promise<boolean>;
    /** The address a sender sends as (never its token), e.g. where staff notices go. */
    noticeAddress(ctx: RunQueryCtx, senderKey: SenderOf<C>): Promise<string | null>;
    /**
     * The wording for a kind: the saved one, else the built-in. Saved wording that would send a secret
     * placeholder to another address (saved before that was checked) is passed over for the built-in.
     */
    text(ctx: RunQueryCtx, kind: KindOf<C>): Promise<{
        subject: string;
        body: string;
        custom: boolean;
    }>;
    /** Saves wording for a kind: cleaned (safeHtml) and checked against the kind's placeholders first. Returns it as stored. */
    saveText(ctx: RunMutationCtx, kind: KindOf<C>, t: {
        subject: string;
        body: string;
    }, by?: string): Promise<{
        subject: string;
        body: string;
    }>;
    resetText(ctx: RunMutationCtx, kind: KindOf<C>): Promise<void>;
    settings(ctx: RunQueryCtx): Promise<{
        digestTo: string;
        retentionDays: number;
        retryMinutes: Array<number>;
    }>;
    updateSettings(ctx: RunMutationCtx, patch: {
        retentionDays?: number;
        digestTo?: string;
        retryMinutes?: number[];
    }): Promise<void>;
    /** Deletes what the retention setting no longer keeps, a batch at a time; call again while `more`. For the app's nightly cleanup. */
    cleanup(ctx: RunMutationCtx): Promise<{
        deleted: number;
        more: boolean;
    }>;
    /** Queues again the emails from a sender that failed in the last week (after it was connected or repaired). */
    retryFailed(ctx: EnqueueCtx, senderKey: SenderOf<C>): Promise<number>;
    /** Queues the stored copy of an email again. Only for kinds that resend 'stored' and aren't confidential. */
    resend(ctx: EnqueueCtx, messageId: string, by?: string): Promise<string>;
    private secret;
    private googleClient;
    /** An access token for the sender: the cached one while it has a minute left, else a fresh one, cached. */
    private token;
    private mime;
    private problem;
    /** The named files to attach, and a warning for each one left off (AttachmentSkipped). */
    private namedAttachments;
    private callSettled;
    /** Sends what is due for one sender, paced, then schedules itself for the next due time or stops. */
    drain(ctx: RunActionCtx, senderKey: string, leaseId: string): Promise<void>;
    /** The line's daily cap, from the config. */
    private dailyCap;
    /** Records one attempt; calls onSettled when that was the last word. */
    private settle;
    /**
     * Emails the failures nobody was told about yet to the address in the settings (none: nothing),
     * from the digest sender, or any healthy one if that one is broken. Marks them reported once sent.
     */
    digest(ctx: RunActionCtx): Promise<{
        sent: number;
    } | null>;
    /** The internal actions the app exports from convex/mailWorker.ts: `export const { drain, revoke, digest } = mail.worker()`. */
    worker(): {
        drain: import("convex/server").RegisteredAction<"internal", {
            leaseId: string;
            senderKey: string;
        }, Promise<null>>;
        revoke: import("convex/server").RegisteredAction<"internal", {
            refreshTokenEnc: string;
        }, Promise<null>>;
        digest: import("convex/server").RegisteredAction<"internal", {}, Promise<null>>;
    };
    redirectUri(): string;
    /** Starts a sign-in for one sender line; the browser goes to the URL this returns. */
    startConnect(ctx: RunMutationCtx, senderKey: string, by?: string): Promise<{
        url: string;
    }>;
    /**
     * Google's redirect back after a sign-in. Returns null when the state isn't one of this
     * library's, so an app with other Google sign-ins on the same path can try its own next.
     */
    handleOAuthCallback(ctx: RunActionCtx, request: Request): Promise<Response | null>;
    /** Connects a line to the Google account another line is signed in to (see senders.shareConnection). */
    shareConnection(ctx: RunMutationCtx, senderKey: SenderOf<C>, fromKey: SenderOf<C>, by?: string): Promise<{
        account: string;
    }>;
    /** Adds the Google callback to the app's router, when nothing else of the app's uses the same path. */
    registerRoutes(http: HttpRouter): void;
    /** The admin queries and mutations, each behind the app's own checks: `export const { ... } = mail.adminApi({...})` in convex/mailAdmin.ts. */
    adminApi(o: AdminApiOptions): {
        senders: import("convex/server").RegisteredQuery<"public", {
            auth: any;
        }, Promise<{
            googleReady: boolean;
            redirectUri: string;
            senders: {
                locked?: boolean | undefined;
                key: string;
                title: string;
                dailyCap: number | null;
                sender: {
                    account: string;
                    connectedAt: number;
                    connectedBy: string | null;
                    fromEmail: string | null;
                    fromName: string | null;
                    heldReason: string | null;
                    heldUntil: number | null;
                    key: string;
                    lastError: string | null;
                    lastErrorAt: number | null;
                    replyTo: string | null;
                    sentToday: number;
                } | null;
            }[];
        }>>;
        startConnect: import("convex/server").RegisteredMutation<"public", {
            senderKey: string;
            auth: any;
        }, Promise<{
            url: string;
        }>>;
        shareConnection: import("convex/server").RegisteredMutation<"public", {
            senderKey: string;
            fromKey: string;
            auth: any;
        }, Promise<{
            account: string;
        }>>;
        updateSender: import("convex/server").RegisteredMutation<"public", {
            senderKey: string;
            replyTo: string;
            fromEmail: string;
            fromName: string;
            auth: any;
        }, Promise<void>>;
        disconnect: import("convex/server").RegisteredMutation<"public", {
            senderKey: string;
            auth: any;
        }, Promise<void>>;
        sendTest: import("convex/server").RegisteredMutation<"public", {
            letter?: {
                html: string;
                subject: string;
            } | undefined;
            senderKey: string;
            auth: any;
        }, Promise<string>>;
        retryFailed: import("convex/server").RegisteredMutation<"public", {
            senderKey: string;
            auth: any;
        }, Promise<number>>;
        messages: import("convex/server").RegisteredQuery<"public", {
            kind?: string | undefined;
            senderKey?: string | undefined;
            batch?: string | undefined;
            scope?: string | undefined;
            status?: "queued" | "sending" | "sent" | "failed" | "cancelled" | undefined;
            paginationOpts: {
                id?: number;
                endCursor?: string | null;
                maximumRowsRead?: number;
                maximumBytesRead?: number;
                numItems: number;
                cursor: string | null;
            };
            auth: any;
        }, Promise<{
            page: {
                attachments: Array<string>;
                attempts: number;
                batch: string | null;
                by: string | null;
                cc: Array<string>;
                createdAt: number;
                error: string | null;
                files: Array<{
                    contentType: string;
                    filename: string;
                    size: number;
                }>;
                heldUntil: number | null;
                id: string;
                kind: string;
                listUnsubscribe: {
                    mailto?: string;
                    url: string;
                } | null;
                nextAttemptAt: number | null;
                ref: {
                    id: string;
                    type: string;
                } | null;
                replyTo: string | null;
                resendOf: string | null;
                scope: string | null;
                senderKey: string;
                sentAt: number | null;
                settledAt: number | null;
                status: "queued" | "sending" | "sent" | "failed" | "cancelled";
                subject: string;
                to: Array<string>;
                warning: string | null;
            }[];
            continueCursor: string;
            isDone: boolean;
            pageStatus?: "SplitRecommended" | "SplitRequired" | null;
            splitCursor?: string | null;
        }>>;
        searchMessages: import("convex/server").RegisteredQuery<"public", {
            kind?: string | undefined;
            senderKey?: string | undefined;
            status?: "queued" | "sending" | "sent" | "failed" | "cancelled" | undefined;
            text: string;
            auth: any;
        }, Promise<{
            attachments: Array<string>;
            attempts: number;
            batch: string | null;
            by: string | null;
            cc: Array<string>;
            createdAt: number;
            error: string | null;
            files: Array<{
                contentType: string;
                filename: string;
                size: number;
            }>;
            heldUntil: number | null;
            id: string;
            kind: string;
            listUnsubscribe: {
                mailto?: string;
                url: string;
            } | null;
            nextAttemptAt: number | null;
            ref: {
                id: string;
                type: string;
            } | null;
            replyTo: string | null;
            resendOf: string | null;
            scope: string | null;
            senderKey: string;
            sentAt: number | null;
            settledAt: number | null;
            status: "queued" | "sending" | "sent" | "failed" | "cancelled";
            subject: string;
            to: Array<string>;
            warning: string | null;
        }[]>>;
        message: import("convex/server").RegisteredQuery<"public", {
            id: string;
            auth: any;
        }, Promise<{
            html: string;
            message: {
                attachments: Array<string>;
                attempts: number;
                batch: string | null;
                by: string | null;
                cc: Array<string>;
                createdAt: number;
                error: string | null;
                files: Array<{
                    contentType: string;
                    filename: string;
                    size: number;
                }>;
                heldUntil: number | null;
                id: string;
                kind: string;
                listUnsubscribe: {
                    mailto?: string;
                    url: string;
                } | null;
                nextAttemptAt: number | null;
                ref: {
                    id: string;
                    type: string;
                } | null;
                replyTo: string | null;
                resendOf: string | null;
                scope: string | null;
                senderKey: string;
                sentAt: number | null;
                settledAt: number | null;
                status: "queued" | "sending" | "sent" | "failed" | "cancelled";
                subject: string;
                to: Array<string>;
                warning: string | null;
            };
            text: string;
        } | null>>;
        resend: import("convex/server").RegisteredMutation<"public", {
            id: string;
            auth: any;
        }, Promise<string>>;
        failureCount: import("convex/server").RegisteredQuery<"public", {
            auth: any;
        }, Promise<number>>;
        settings: import("convex/server").RegisteredQuery<"public", {
            auth: any;
        }, Promise<{
            digestTo: string;
            retentionDays: number;
            retryMinutes: Array<number>;
        }>>;
        updateSettings: import("convex/server").RegisteredMutation<"public", {
            digestTo?: string | undefined;
            retentionDays?: number | undefined;
            auth: any;
        }, Promise<void>>;
        texts: import("convex/server").RegisteredQuery<"public", {
            auth: any;
        }, Promise<{
            unused?: string | undefined;
            locked?: boolean | undefined;
            kind: string;
            subject: string;
            body: string;
            custom: boolean;
            updatedAt: number | null;
            updatedBy: string | null;
            builtIn: import("../core/template.js").Letter;
        }[]>>;
        saveText: import("convex/server").RegisteredMutation<"public", {
            kind: string;
            subject: string;
            body: string;
            auth: any;
        }, Promise<{
            subject: string;
            body: string;
        }>>;
        resetText: import("convex/server").RegisteredMutation<"public", {
            kind: string;
            auth: any;
        }, Promise<void>>;
    };
}
//# sourceMappingURL=index.d.ts.map