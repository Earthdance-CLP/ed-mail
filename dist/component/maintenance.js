// Keeping the log small (cleanup by the retention setting) and the daily report of failures.
import { v } from 'convex/values';
import { mutation, query } from './_generated/server.js';
import { messageView, view } from './messages.js';
import { readSettings } from './settings.js';
import { utcDay } from '../core/quota.js';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Send counts kept besides today's: only today's is read (quota.ts); a week is enough to look back on. */
const SEND_COUNT_DAYS = 7;
/**
 * Deletes messages (and their bodies) older than the retention setting, a batch at a time, and
 * sign-ins that were never finished. Queued and sending messages are kept whatever their age.
 * Also deletes send counts from before the last week, and batches older than the retention setting
 * that no message is left in (a batch with a message still queued keeps its counts).
 * `deleted` counts the messages; `more` says there is more to delete: call again. A full page counts
 * as more only when something on it was deleted, so rows that are kept (the oldest, read first every
 * time) can't keep a caller that loops on `more` going forever.
 */
export const cleanup = mutation({
    args: { now: v.number(), batch: v.optional(v.number()) },
    returns: v.object({ deleted: v.number(), more: v.boolean() }),
    handler: async (ctx, { now, batch = 200 }) => {
        const { retentionDays } = await readSettings(ctx);
        const cutoff = now - retentionDays * DAY_MS;
        const old = await ctx.db
            .query('messages')
            .withIndex('by_creation_time', (q) => q.lt('_creationTime', cutoff))
            .take(batch);
        let deleted = 0;
        for (const m of old) {
            if (m.status === 'queued' || m.status === 'sending')
                continue;
            const body = await ctx.db
                .query('bodies')
                .withIndex('by_message', (q) => q.eq('messageId', m._id))
                .unique();
            if (body)
                await ctx.db.delete(body._id);
            await ctx.db.delete(m._id);
            deleted++;
        }
        const states = await ctx.db
            .query('oauthStates')
            .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
            .take(batch);
        for (const s of states)
            await ctx.db.delete(s._id);
        const sends = await ctx.db
            .query('accountSends')
            .withIndex('by_day', (q) => q.lt('day', utcDay(now - SEND_COUNT_DAYS * DAY_MS)))
            .take(batch);
        for (const s of sends)
            await ctx.db.delete(s._id);
        // Runs after the messages above, so a batch whose last messages went just now goes in the same run.
        const batches = await ctx.db
            .query('batches')
            .withIndex('by_creation_time', (q) => q.lt('_creationTime', cutoff))
            .take(batch);
        let batchesDeleted = 0;
        for (const b of batches) {
            const left = await ctx.db
                .query('messages')
                .withIndex('by_batch_status', (q) => q.eq('batch', b.key))
                .first();
            if (left)
                continue;
            await ctx.db.delete(b._id);
            batchesDeleted++;
        }
        const pages = [
            [old.length, deleted],
            [states.length, states.length],
            [sends.length, sends.length],
            [batches.length, batchesDeleted],
        ];
        return { deleted, more: pages.some(([read, gone]) => read === batch && gone > 0) };
    },
});
/** Failures not yet reported, oldest first. The report's own failures are left out, so it never reports itself. */
export const unreported = query({
    args: { limit: v.optional(v.number()) },
    returns: v.array(messageView),
    handler: async (ctx, { limit = 200 }) => {
        const rows = await ctx.db
            .query('messages')
            .withIndex('by_status_reported', (q) => q.eq('status', 'failed').eq('reportedAt', undefined))
            .filter((q) => q.neq(q.field('kind'), 'mail.digest'))
            .take(limit);
        return rows.map(view);
    },
});
export const markReported = mutation({
    args: { ids: v.array(v.id('messages')), now: v.number() },
    returns: v.null(),
    handler: async (ctx, { ids, now }) => {
        for (const id of ids) {
            const m = await ctx.db.get(id);
            if (m?.status === 'failed')
                await ctx.db.patch(id, { reportedAt: now });
        }
        return null;
    },
});
//# sourceMappingURL=maintenance.js.map