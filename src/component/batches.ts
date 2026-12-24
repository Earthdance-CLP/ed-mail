// Batches: many emails queued under one key (an email blast), counted by outcome. Each message in a
// batch is counted once, in the bucket of its current status: a retry moves it back to queued and
// then to its new outcome, and a resend moves the count from the original to the copy, so a
// thousand-address blast always adds up to its total however often its failures are retried.
import { v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel.js'
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server.js'

type Status = Doc<'messages'>['status']
type Bucket = 'queued' | 'sent' | 'failed' | 'cancelled'
type Counts = Record<Bucket | 'total', number>
export type MessagePatch = Partial<Omit<Doc<'messages'>, '_id' | '_creationTime'>>

/** Sending is still waiting for an outcome, so it counts as queued. */
export const bucketOf = (s: Status): Bucket => (s === 'sending' ? 'queued' : s)

/** The most messages enqueueMany takes in one call (see README: Convex's per-transaction limits). */
export const MAX_ENQUEUE_MANY = 500

/** How many queued messages one cancelBatch call cancels. */
const CANCEL_PAGE = 500

export const batchDoc = (ctx: QueryCtx, key: string) =>
  ctx.db
    .query('batches')
    .withIndex('by_key', (q) => q.eq('key', key))
    .unique()

/** A confidential message whose content nobody may read (unlike one a local backend keeps). */
export const hidden = (m: Pick<Doc<'messages'>, 'confidential'>) => !!m.confidential && !m.confidential.keep

export async function dropBody(ctx: MutationCtx, messageId: Id<'messages'>) {
  const body = await ctx.db
    .query('bodies')
    .withIndex('by_message', (q) => q.eq('messageId', messageId))
    .unique()
  if (body) await ctx.db.delete(body._id)
}

/** Adds to a batch's counts, making its row on first use. */
export async function addCounts(ctx: MutationCtx, key: string, delta: Partial<Counts>) {
  const row = await batchDoc(ctx, key)
  const base: Counts = row ?? { total: 0, queued: 0, sent: 0, failed: 0, cancelled: 0 }
  const next = Object.fromEntries(Object.entries(delta).map(([k, n]) => [k, base[k as keyof Counts] + (n ?? 0)])) as Partial<Counts>
  if (row) await ctx.db.patch(row._id, next)
  else await ctx.db.insert('batches', { key, ...base, ...next })
}

/** Changes a message; when its status changes bucket, its batch's counts follow. A superseded original no longer counts. */
export async function patchMessage(ctx: MutationCtx, m: Doc<'messages'>, patch: MessagePatch) {
  await ctx.db.patch(m._id, patch)
  if (hidden(m) && patch.status && bucketOf(patch.status) !== 'queued') await dropBody(ctx, m._id)
  if (!m.batch || m.superseded || !patch.status) return
  const from = bucketOf(m.status)
  const to = bucketOf(patch.status)
  if (from !== to) await addCounts(ctx, m.batch, { [from]: -1, [to]: 1 })
}

/** A batch message was resent: its copy counts from now on, in its place. */
export async function supersede(ctx: MutationCtx, m: Doc<'messages'>) {
  if (!m.batch) return
  await ctx.db.patch(m._id, { superseded: true })
  await addCounts(ctx, m.batch, { [bucketOf(m.status)]: -1 })
}

const countsView = v.object({ total: v.number(), queued: v.number(), sent: v.number(), failed: v.number(), cancelled: v.number(), cancelledAt: v.union(v.number(), v.null()) })

/** A batch's counts (queued includes sending), or null for a batch nothing was queued in, or one cleanup has deleted (maintenance.ts). */
export const counts = query({
  args: { key: v.string() },
  returns: v.union(countsView, v.null()),
  handler: async (ctx, { key }) => {
    const b = await batchDoc(ctx, key)
    return b ? { total: b.total, queued: b.queued, sent: b.sent, failed: b.failed, cancelled: b.cancelled, cancelledAt: b.cancelledAt ?? null } : null
  },
})

/**
 * Cancels a batch: what is still queued is cancelled (not settled: onSettled isn't called, as with
 * a chain), and enqueueMany takes nothing more for it. An email already being sent goes out. A page
 * at a time: call again while `more`.
 */
export const cancel = mutation({
  args: { key: v.string(), now: v.number() },
  returns: v.object({ cancelled: v.number(), more: v.boolean() }),
  handler: async (ctx, { key, now }) => {
    const b = await batchDoc(ctx, key)
    if (!b) await ctx.db.insert('batches', { key, total: 0, queued: 0, sent: 0, failed: 0, cancelled: 0, cancelledAt: now })
    else if (!b.cancelledAt) await ctx.db.patch(b._id, { cancelledAt: now })
    const queued = await ctx.db
      .query('messages')
      .withIndex('by_batch_status', (q) => q.eq('batch', key).eq('status', 'queued'))
      .take(CANCEL_PAGE)
    for (const m of queued) await patchMessage(ctx, m, { status: 'cancelled', error: 'The batch was cancelled.', settledAt: now })
    return { cancelled: queued.length, more: queued.length === CANCEL_PAGE }
  },
})
