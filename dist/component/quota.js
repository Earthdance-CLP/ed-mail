// Holding a line: its daily cap was reached, or Gmail said the account sent too much. A held line's
// queued email waits (it isn't failed, and the wait isn't an attempt) until `heldUntil`, and its
// drain is scheduled for then. Sends are counted per Google account and UTC day, across every line
// on the account, since Google's limit is the account's.
import { v } from 'convex/values';
import { mutation } from './_generated/server.js';
import { nextUtcDay, utcDay } from '../core/quota.js';
import { patchMessage } from './batches.js';
const countRow = (ctx, account, now) => ctx.db
    .query('accountSends')
    .withIndex('by_account_day', (q) => q.eq('account', account).eq('day', utcDay(now)))
    .unique();
/** What the account sent today, on every line. */
export const sentToday = async (ctx, account, now) => (await countRow(ctx, account, now))?.count ?? 0;
/** Counts one email the account sent. */
export async function countSend(ctx, senderKey, now) {
    const sender = await ctx.db
        .query('senders')
        .withIndex('by_key', (q) => q.eq('key', senderKey))
        .unique();
    if (!sender)
        return;
    const row = await countRow(ctx, sender.account, now);
    if (row)
        await ctx.db.patch(row._id, { count: row.count + 1 });
    else
        await ctx.db.insert('accountSends', { account: sender.account, day: utcDay(now), count: 1 });
}
/**
 * Whether the line may send now: `{ until }` when it is held (by an earlier hold, or because its
 * account reached the line's cap, which holds it until the next UTC day), else how many it may send.
 */
export async function capCheck(ctx, sender, cap, now) {
    if (sender.heldUntil && sender.heldUntil > now)
        return { until: sender.heldUntil };
    if (sender.heldUntil)
        await ctx.db.patch(sender._id, { heldUntil: undefined, heldReason: undefined });
    if (cap === undefined)
        return { left: Infinity };
    const sent = await sentToday(ctx, sender.account, now);
    if (sent < cap)
        return { left: cap - sent };
    const until = nextUtcDay(now);
    await ctx.db.patch(sender._id, { heldUntil: until, heldReason: `The daily cap of ${cap} was reached (${sender.account} sent ${sent} today).` });
    return { until };
}
/** Puts what this drain claimed back in the queue, as it was: holding isn't an attempt. */
export async function unclaim(ctx, senderKey, leaseId, now) {
    const claimed = await ctx.db
        .query('messages')
        .withIndex('by_sender_due', (q) => q.eq('senderKey', senderKey).eq('status', 'sending'))
        .filter((q) => q.eq(q.field('claimedBy'), leaseId))
        .collect();
    for (const m of claimed)
        await patchMessage(ctx, m, { status: 'queued', attempts: Math.max(0, m.attempts - 1), nextAttemptAt: now, claimedBy: undefined });
}
/** Gmail refused for a sending limit: the line waits until `until`, and what this drain claimed goes back in the queue. */
export const hold = mutation({
    args: { senderKey: v.string(), leaseId: v.string(), until: v.number(), reason: v.string(), now: v.number() },
    returns: v.null(),
    handler: async (ctx, { senderKey, leaseId, until, reason, now }) => {
        const sender = await ctx.db
            .query('senders')
            .withIndex('by_key', (q) => q.eq('key', senderKey))
            .unique();
        if (sender)
            await ctx.db.patch(sender._id, { heldUntil: until, heldReason: reason.slice(0, 500) });
        await unclaim(ctx, senderKey, leaseId, now);
        return null;
    },
});
//# sourceMappingURL=quota.js.map