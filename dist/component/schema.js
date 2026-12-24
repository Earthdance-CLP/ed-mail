import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
export const messageStatus = v.union(v.literal('queued'), v.literal('sending'), v.literal('sent'), v.literal('failed'), v.literal('cancelled'));
/** What an email belongs to in the app, e.g. { type: 'eandaApplication', id }. Ids are strings here: the component can't name the app's tables. */
export const ref = v.object({ type: v.string(), id: v.string() });
/** An app function, as a handle (createFunctionHandle), and what to pass it. */
export const callback = v.object({ handle: v.string(), context: v.optional(v.any()) });
/** A bulk email's unsubscribe links, for its List-Unsubscribe headers (core/mime.ts). */
export const listUnsubscribe = v.object({ url: v.string(), mailto: v.optional(v.string()) });
export const fileInfo = v.object({ filename: v.string(), contentType: v.string(), size: v.number() });
export default defineSchema({
    /** One row per sender line that has a Google account connected. A line with no row isn't connected. */
    senders: defineTable({
        key: v.string(),
        account: v.string(),
        refreshTokenEnc: v.string(),
        /** One of the account's Gmail "Send mail as" aliases; none = the account itself. */
        fromEmail: v.optional(v.string()),
        fromName: v.optional(v.string()),
        replyTo: v.optional(v.string()),
        connectedAt: v.number(),
        connectedBy: v.optional(v.string()),
        /** The last failure that was the sender's fault (not an attachment's), cleared by the next success. */
        lastError: v.optional(v.string()),
        lastErrorAt: v.optional(v.number()),
        /** An access token kept between sends (encrypted like the refresh token), until it expires. */
        accessTokenEnc: v.optional(v.string()),
        accessTokenExpiresAt: v.optional(v.number()),
        /** The drain that may send for this sender now: one at a time, so sends are paced per account. */
        drainLease: v.optional(v.object({ id: v.string(), until: v.number() })),
        /** When the takeover drain for a crashed one is scheduled (lease.ts). */
        watchdogAt: v.optional(v.number()),
        /** Held (quota.ts): its daily cap was reached or Gmail said the account sent too much; queued email waits until then. */
        heldUntil: v.optional(v.number()),
        heldReason: v.optional(v.string()),
    }).index('by_key', ['key']),
    /** How many emails a Google account sent on a UTC day, on every line (quota.ts). Cleanup keeps the last week. */
    accountSends: defineTable({
        account: v.string(),
        day: v.string(),
        count: v.number(),
    })
        .index('by_account_day', ['account', 'day'])
        .index('by_day', ['day']),
    /** Google sign-ins in progress: the state sent to Google, hashed. */
    oauthStates: defineTable({
        stateHash: v.string(),
        senderKey: v.string(),
        by: v.optional(v.string()),
        expiresAt: v.number(),
    })
        .index('by_stateHash', ['stateHash'])
        .index('by_expiresAt', ['expiresAt']),
    /** One row per email. The body is in `bodies`, so lists never read it. */
    messages: defineTable({
        kind: v.string(),
        senderKey: v.string(),
        to: v.array(v.string()),
        /** The recipients in lower case, for searching the log. */
        toText: v.string(),
        cc: v.optional(v.array(v.string())),
        replyTo: v.optional(v.string()),
        subject: v.string(),
        status: messageStatus,
        attempts: v.number(),
        /** When a queued message is due; while sending, when its claim runs out (a crashed drain). */
        nextAttemptAt: v.number(),
        /** While sending, the lease of the drain that claimed it: only that drain may send it. */
        claimedBy: v.optional(v.string()),
        error: v.optional(v.string()),
        /** Sent, but not quite as asked: e.g. an attachment left off because its link isn't a PDF. */
        warning: v.optional(v.string()),
        ref: v.optional(ref),
        /** A grouping for lists, e.g. the event an email is about. */
        scope: v.optional(v.string()),
        /** The batch (enqueueMany) it was queued in, whose counts it is in. */
        batch: v.optional(v.string()),
        /** A batch message that was resent: its copy is counted instead. */
        superseded: v.optional(v.boolean()),
        /**
         * Its content isn't for the log (core/config.ts): `subject` is the kind's title, and the real one
         * is with the body, which no query returns and which goes once the outcome is final. `keep` (a
         * local backend's sign-in codes) leaves the body there and readable.
         */
        confidential: v.optional(v.object({ keep: v.boolean() })),
        /** Queueing another message with the same chain cancels this one while it is still queued. */
        chain: v.optional(v.string()),
        /** Files the app attaches by name when sending (e.g. 'orientation'). */
        attachments: v.optional(v.array(v.string())),
        /** One-click unsubscribe links, sent as List-Unsubscribe headers. */
        listUnsubscribe: v.optional(listUnsubscribe),
        /** Files sent as bytes with sendNow: names and sizes only; the bytes aren't kept, so it can't be resent. */
        files: v.optional(v.array(fileInfo)),
        /** Called once, when the outcome is final. */
        onSettled: v.optional(callback),
        /** Asked before each attempt whether the email is still wanted. */
        guard: v.optional(callback),
        by: v.optional(v.string()),
        sentAt: v.optional(v.number()),
        settledAt: v.optional(v.number()),
        /** When a failure went out in the daily digest. */
        reportedAt: v.optional(v.number()),
        resendOf: v.optional(v.id('messages')),
    })
        .index('by_sender_due', ['senderKey', 'status', 'nextAttemptAt'])
        .index('by_ref', ['ref.type', 'ref.id'])
        .index('by_chain', ['chain', 'status'])
        .index('by_scope', ['scope'])
        .index('by_batch_status', ['batch', 'status'])
        .index('by_batch_to', ['batch', 'toText'])
        .index('by_status', ['status'])
        .index('by_sender', ['senderKey'])
        .index('by_kind', ['kind'])
        .index('by_status_reported', ['status', 'reportedAt'])
        .searchIndex('search_to', { searchField: 'toText', filterFields: ['status', 'senderKey', 'kind'] }),
    bodies: defineTable({
        messageId: v.id('messages'),
        /** A confidential email's real subject; other emails' is on the message. */
        subject: v.optional(v.string()),
        html: v.string(),
        text: v.string(),
    }).index('by_message', ['messageId']),
    /** Saved wording, by kind. A kind with no row uses its built-in text from the app's mail config. */
    texts: defineTable({
        key: v.string(),
        subject: v.string(),
        body: v.string(),
        updatedAt: v.number(),
        updatedBy: v.optional(v.string()),
    }).index('by_key', ['key']),
    /** One row per batch (messages.enqueueMany): its messages counted by status, kept as they change (batches.ts). Cleanup deletes it once its messages have left the log. */
    batches: defineTable({
        key: v.string(),
        total: v.number(),
        queued: v.number(),
        sent: v.number(),
        failed: v.number(),
        cancelled: v.number(),
        /** Cancelled: nothing more is queued for it. */
        cancelledAt: v.optional(v.number()),
    }).index('by_key', ['key']),
    /** At most one row. A missing row or field means the default in settings.ts. */
    settings: defineTable({
        retentionDays: v.optional(v.number()),
        digestTo: v.optional(v.string()),
        retryMinutes: v.optional(v.array(v.number())),
    }),
});
//# sourceMappingURL=schema.js.map