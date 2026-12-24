import type { Doc, Id } from './_generated/dataModel.js';
export declare const messageView: import("convex/values").VObject<{
    kind: string;
    id: import("convex/values").GenericId<"messages">;
    senderKey: string;
    batch: string | null;
    error: string | null;
    warning: string | null;
    attachments: string[];
    by: string | null;
    cc: string[];
    listUnsubscribe: {
        mailto?: string | undefined;
        url: string;
    } | null;
    ref: {
        id: string;
        type: string;
    } | null;
    replyTo: string | null;
    scope: string | null;
    subject: string;
    to: string[];
    status: "queued" | "sending" | "sent" | "failed" | "cancelled";
    files: {
        filename: string;
        contentType: string;
        size: number;
    }[];
    heldUntil: number | null;
    attempts: number;
    nextAttemptAt: number | null;
    sentAt: number | null;
    settledAt: number | null;
    resendOf: import("convex/values").GenericId<"messages"> | null;
    createdAt: number;
}, {
    id: import("convex/values").VId<import("convex/values").GenericId<"messages">, "required">;
    kind: import("convex/values").VString<string, "required">;
    senderKey: import("convex/values").VString<string, "required">;
    to: import("convex/values").VArray<string[], import("convex/values").VString<string, "required">, "required">;
    cc: import("convex/values").VArray<string[], import("convex/values").VString<string, "required">, "required">;
    replyTo: import("convex/values").VUnion<string | null, [import("convex/values").VString<string, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    subject: import("convex/values").VString<string, "required">;
    status: import("convex/values").VUnion<"queued" | "sending" | "sent" | "failed" | "cancelled", [import("convex/values").VLiteral<"queued", "required">, import("convex/values").VLiteral<"sending", "required">, import("convex/values").VLiteral<"sent", "required">, import("convex/values").VLiteral<"failed", "required">, import("convex/values").VLiteral<"cancelled", "required">], "required", never>;
    attempts: import("convex/values").VFloat64<number, "required">;
    nextAttemptAt: import("convex/values").VUnion<number | null, [import("convex/values").VFloat64<number, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    /** A queued email whose line is held (quota.ts) waits until then; filled in by the log's queries. */
    heldUntil: import("convex/values").VUnion<number | null, [import("convex/values").VFloat64<number, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    error: import("convex/values").VUnion<string | null, [import("convex/values").VString<string, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    warning: import("convex/values").VUnion<string | null, [import("convex/values").VString<string, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    ref: import("convex/values").VUnion<{
        id: string;
        type: string;
    } | null, [import("convex/values").VObject<{
        id: string;
        type: string;
    }, {
        type: import("convex/values").VString<string, "required">;
        id: import("convex/values").VString<string, "required">;
    }, "required", "id" | "type">, import("convex/values").VNull<null, "required">], "required", "id" | "type">;
    scope: import("convex/values").VUnion<string | null, [import("convex/values").VString<string, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    batch: import("convex/values").VUnion<string | null, [import("convex/values").VString<string, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    attachments: import("convex/values").VArray<string[], import("convex/values").VString<string, "required">, "required">;
    files: import("convex/values").VArray<{
        filename: string;
        contentType: string;
        size: number;
    }[], import("convex/values").VObject<{
        filename: string;
        contentType: string;
        size: number;
    }, {
        filename: import("convex/values").VString<string, "required">;
        contentType: import("convex/values").VString<string, "required">;
        size: import("convex/values").VFloat64<number, "required">;
    }, "required", "filename" | "contentType" | "size">, "required">;
    listUnsubscribe: import("convex/values").VUnion<{
        mailto?: string | undefined;
        url: string;
    } | null, [import("convex/values").VObject<{
        mailto?: string | undefined;
        url: string;
    }, {
        url: import("convex/values").VString<string, "required">;
        mailto: import("convex/values").VString<string | undefined, "optional">;
    }, "required", "mailto" | "url">, import("convex/values").VNull<null, "required">], "required", "mailto" | "url">;
    by: import("convex/values").VUnion<string | null, [import("convex/values").VString<string, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    createdAt: import("convex/values").VFloat64<number, "required">;
    sentAt: import("convex/values").VUnion<number | null, [import("convex/values").VFloat64<number, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    settledAt: import("convex/values").VUnion<number | null, [import("convex/values").VFloat64<number, "required">, import("convex/values").VNull<null, "required">], "required", never>;
    resendOf: import("convex/values").VUnion<import("convex/values").GenericId<"messages"> | null, [import("convex/values").VId<import("convex/values").GenericId<"messages">, "required">, import("convex/values").VNull<null, "required">], "required", never>;
}, "required", "kind" | "id" | "senderKey" | "batch" | "error" | "warning" | "attachments" | "by" | "cc" | "listUnsubscribe" | "ref" | "replyTo" | "scope" | "subject" | "to" | "status" | "files" | "heldUntil" | "attempts" | "nextAttemptAt" | "sentAt" | "settledAt" | "resendOf" | "listUnsubscribe.mailto" | "listUnsubscribe.url" | "ref.id" | "ref.type" | "createdAt">;
export declare function view(m: Doc<'messages'>): {
    id: import("convex/values").GenericId<"messages">;
    kind: string;
    senderKey: string;
    to: string[];
    cc: string[];
    replyTo: string | null;
    subject: string;
    status: "queued" | "sending" | "sent" | "failed" | "cancelled";
    attempts: number;
    nextAttemptAt: number | null;
    heldUntil: null;
    error: string | null;
    warning: string | null;
    ref: {
        id: string;
        type: string;
    } | null;
    scope: string | null;
    batch: string | null;
    attachments: string[];
    files: {
        filename: string;
        contentType: string;
        size: number;
    }[];
    listUnsubscribe: {
        mailto?: string | undefined;
        url: string;
    } | null;
    by: string | null;
    createdAt: number;
    sentAt: number | null;
    settledAt: number | null;
    resendOf: import("convex/values").GenericId<"messages"> | null;
};
export declare const notConnected: (title: string) => string;
/**
 * Queues an email. With no sender connected it is written as failed at once, and `settled` comes
 * back for the caller to report (the outcome is final). `drain` is set when the caller must
 * schedule a drain for the sender (with that lease id, at that time).
 */
export declare const enqueue: import("convex/server").RegisteredMutation<"public", {
    chain?: string | undefined;
    attachments?: string[] | undefined;
    by?: string | undefined;
    cc?: string[] | undefined;
    confidential?: {
        keep: boolean;
        title: string;
    } | undefined;
    guard?: {
        context?: any;
        handle: string;
    } | undefined;
    listUnsubscribe?: {
        mailto?: string | undefined;
        url: string;
    } | undefined;
    onSettled?: {
        context?: any;
        handle: string;
    } | undefined;
    ref?: {
        id: string;
        type: string;
    } | undefined;
    replyTo?: string | undefined;
    scope?: string | undefined;
    kind: string;
    now: number;
    senderKey: string;
    senderTitle: string;
    html: string;
    subject: string;
    text: string;
    to: string[];
}, Promise<{
    id: import("convex/values").GenericId<"messages">;
    drain: null;
    settled: {
        error: string;
        onSettled: {
            context?: any;
            handle: string;
        } | null;
    };
} | {
    id: import("convex/values").GenericId<"messages">;
    drain: import("./lease.js").DrainToSchedule | null;
    settled: null;
}>>;
/**
 * Queues many emails in one batch, in one transaction (at most MAX_ENQUEUE_MANY). A message to the
 * same recipients as one already in the batch is skipped, so a page queued twice queues once.
 * `refused` counts messages the client turned down (not an address, say) as failed in the batch.
 * Nothing is queued once the batch is cancelled. Returns, per message, its id and status (or
 * skipped), the drains to schedule and the onSettled calls for those that failed at once.
 */
export declare const enqueueMany: import("convex/server").RegisteredMutation<"public", {
    now: number;
    batch: string;
    messages: {
        chain?: string | undefined;
        attachments?: string[] | undefined;
        by?: string | undefined;
        cc?: string[] | undefined;
        confidential?: {
            keep: boolean;
            title: string;
        } | undefined;
        guard?: {
            context?: any;
            handle: string;
        } | undefined;
        listUnsubscribe?: {
            mailto?: string | undefined;
            url: string;
        } | undefined;
        onSettled?: {
            context?: any;
            handle: string;
        } | undefined;
        ref?: {
            id: string;
            type: string;
        } | undefined;
        replyTo?: string | undefined;
        scope?: string | undefined;
        kind: string;
        senderKey: string;
        senderTitle: string;
        html: string;
        subject: string;
        text: string;
        to: string[];
    }[];
    refused: number;
}, Promise<{
    cancelled: boolean;
    results: ({
        id: null;
        status: "skipped";
    } | {
        id: import("convex/values").GenericId<"messages">;
        status: "queued";
    } | {
        id: import("convex/values").GenericId<"messages">;
        status: "failed";
    })[];
    drains: {
        leaseId: string;
        at: number;
        senderKey: string;
    }[];
    settled: {
        id: import("convex/values").GenericId<"messages">;
        onSettled: {
            context?: any;
            handle: string;
        };
        error: string;
    }[];
}>>;
/** Logs an email that sendNow is about to send itself (one attempt, no queue). */
export declare const start: import("convex/server").RegisteredMutation<"public", {
    chain?: string | undefined;
    attachments?: string[] | undefined;
    by?: string | undefined;
    cc?: string[] | undefined;
    confidential?: {
        keep: boolean;
        title: string;
    } | undefined;
    guard?: {
        context?: any;
        handle: string;
    } | undefined;
    listUnsubscribe?: {
        mailto?: string | undefined;
        url: string;
    } | undefined;
    onSettled?: {
        context?: any;
        handle: string;
    } | undefined;
    ref?: {
        id: string;
        type: string;
    } | undefined;
    replyTo?: string | undefined;
    scope?: string | undefined;
    files?: {
        filename: string;
        contentType: string;
        size: number;
    }[] | undefined;
    kind: string;
    now: number;
    senderKey: string;
    senderTitle: string;
    html: string;
    subject: string;
    text: string;
    to: string[];
}, Promise<{
    id: import("convex/values").GenericId<"messages">;
    error: string | null;
}>>;
/** sendNow's outcome. */
export declare const finish: import("convex/server").RegisteredMutation<"public", {
    error?: string | undefined;
    warning?: string | undefined;
    now: number;
    id: import("convex/values").GenericId<"messages">;
}, Promise<null>>;
export declare const get: import("convex/server").RegisteredQuery<"public", {
    id: import("convex/values").GenericId<"messages">;
}, Promise<{
    id: import("convex/values").GenericId<"messages">;
    kind: string;
    senderKey: string;
    to: string[];
    cc: string[];
    replyTo: string | null;
    subject: string;
    status: "queued" | "sending" | "sent" | "failed" | "cancelled";
    attempts: number;
    nextAttemptAt: number | null;
    heldUntil: null;
    error: string | null;
    warning: string | null;
    ref: {
        id: string;
        type: string;
    } | null;
    scope: string | null;
    batch: string | null;
    attachments: string[];
    files: {
        filename: string;
        contentType: string;
        size: number;
    }[];
    listUnsubscribe: {
        mailto?: string | undefined;
        url: string;
    } | null;
    by: string | null;
    createdAt: number;
    sentAt: number | null;
    settledAt: number | null;
    resendOf: import("convex/values").GenericId<"messages"> | null;
} | null>>;
/** One message with its body (empty for a confidential one). Apps expose this to admins only. */
export declare const getWithBody: import("convex/server").RegisteredQuery<"public", {
    id: import("convex/values").GenericId<"messages">;
}, Promise<{
    message: {
        id: import("convex/values").GenericId<"messages">;
        kind: string;
        senderKey: string;
        to: string[];
        cc: string[];
        replyTo: string | null;
        subject: string;
        status: "queued" | "sending" | "sent" | "failed" | "cancelled";
        attempts: number;
        nextAttemptAt: number | null;
        heldUntil: null;
        error: string | null;
        warning: string | null;
        ref: {
            id: string;
            type: string;
        } | null;
        scope: string | null;
        batch: string | null;
        attachments: string[];
        files: {
            filename: string;
            contentType: string;
            size: number;
        }[];
        listUnsubscribe: {
            mailto?: string | undefined;
            url: string;
        } | null;
        by: string | null;
        createdAt: number;
        sentAt: number | null;
        settledAt: number | null;
        resendOf: import("convex/values").GenericId<"messages"> | null;
    };
    html: string;
    text: string;
} | null>>;
/**
 * The log, newest first, a page at a time. One filter picks the index; the rest filter within it,
 * so a page can come back shorter than asked.
 */
export declare const list: import("convex/server").RegisteredQuery<"public", {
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
}, Promise<{
    page: {
        heldUntil: number | null;
        id: import("convex/values").GenericId<"messages">;
        kind: string;
        senderKey: string;
        to: string[];
        cc: string[];
        replyTo: string | null;
        subject: string;
        status: "queued" | "sending" | "sent" | "failed" | "cancelled";
        attempts: number;
        nextAttemptAt: number | null;
        error: string | null;
        warning: string | null;
        ref: {
            id: string;
            type: string;
        } | null;
        scope: string | null;
        batch: string | null;
        attachments: string[];
        files: {
            filename: string;
            contentType: string;
            size: number;
        }[];
        listUnsubscribe: {
            mailto?: string | undefined;
            url: string;
        } | null;
        by: string | null;
        createdAt: number;
        sentAt: number | null;
        settledAt: number | null;
        resendOf: import("convex/values").GenericId<"messages"> | null;
    }[];
    isDone: boolean;
    continueCursor: import("convex/server").Cursor;
    splitCursor?: import("convex/server").Cursor | null;
    pageStatus?: "SplitRecommended" | "SplitRequired" | null;
}>>;
/** Messages to or copied to an address (or part of one), best matches first. */
export declare const search: import("convex/server").RegisteredQuery<"public", {
    kind?: string | undefined;
    senderKey?: string | undefined;
    limit?: number | undefined;
    status?: "queued" | "sending" | "sent" | "failed" | "cancelled" | undefined;
    text: string;
}, Promise<{
    heldUntil: number | null;
    id: import("convex/values").GenericId<"messages">;
    kind: string;
    senderKey: string;
    to: string[];
    cc: string[];
    replyTo: string | null;
    subject: string;
    status: "queued" | "sending" | "sent" | "failed" | "cancelled";
    attempts: number;
    nextAttemptAt: number | null;
    error: string | null;
    warning: string | null;
    ref: {
        id: string;
        type: string;
    } | null;
    scope: string | null;
    batch: string | null;
    attachments: string[];
    files: {
        filename: string;
        contentType: string;
        size: number;
    }[];
    listUnsubscribe: {
        mailto?: string | undefined;
        url: string;
    } | null;
    by: string | null;
    createdAt: number;
    sentAt: number | null;
    settledAt: number | null;
    resendOf: import("convex/values").GenericId<"messages"> | null;
}[]>>;
/** The latest email about this thing, for a status badge beside it. */
export declare const statusFor: import("convex/server").RegisteredQuery<"public", {
    kind?: string | undefined;
    ref: {
        id: string;
        type: string;
    };
}, Promise<{
    id: import("convex/values").GenericId<"messages">;
    kind: string;
    senderKey: string;
    to: string[];
    cc: string[];
    replyTo: string | null;
    subject: string;
    status: "queued" | "sending" | "sent" | "failed" | "cancelled";
    attempts: number;
    nextAttemptAt: number | null;
    heldUntil: null;
    error: string | null;
    warning: string | null;
    ref: {
        id: string;
        type: string;
    } | null;
    scope: string | null;
    batch: string | null;
    attachments: string[];
    files: {
        filename: string;
        contentType: string;
        size: number;
    }[];
    listUnsubscribe: {
        mailto?: string | undefined;
        url: string;
    } | null;
    by: string | null;
    createdAt: number;
    sentAt: number | null;
    settledAt: number | null;
    resendOf: import("convex/values").GenericId<"messages"> | null;
} | null>>;
export declare const cancelChain: import("convex/server").RegisteredMutation<"public", {
    now: number;
    chain: string;
}, Promise<number>>;
/** How many emails failed since `since` (counted up to `cap`), for a count on an overview page. */
export declare const failedSince: import("convex/server").RegisteredQuery<"public", {
    cap?: number | undefined;
    since: number;
}, Promise<number>>;
/**
 * Queues again every email from this sender that failed since `since`. Returns how many, and a drain
 * lease to schedule. Confidential ones are left out: their content is gone, and a code asked for that
 * long ago is no use. `exceptKinds` names them too, for rows from before the kind was confidential.
 */
export declare const retryFailed: import("convex/server").RegisteredMutation<"public", {
    exceptKinds?: string[] | undefined;
    now: number;
    senderKey: string;
    since: number;
}, Promise<{
    count: number;
    drain: import("./lease.js").DrainToSchedule | null;
}>>;
/** Queues a copy of a message with its stored body (its own row, so the log keeps both). */
export declare const resend: import("convex/server").RegisteredMutation<"public", {
    by?: string | undefined;
    now: number;
    id: import("convex/values").GenericId<"messages">;
    senderTitle: string;
}, Promise<{
    id: import("convex/values").GenericId<"messages">;
    drain: null;
    settled: {
        error: string;
        onSettled: {
            context?: any;
            handle: string;
        } | null;
    };
} | {
    id: Id<"messages">;
    drain: import("./lease.js").DrainToSchedule | null;
    settled: null;
}>>;
//# sourceMappingURL=messages.d.ts.map