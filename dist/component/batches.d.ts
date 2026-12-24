import type { Doc, Id } from './_generated/dataModel.js';
import { type MutationCtx, type QueryCtx } from './_generated/server.js';
type Status = Doc<'messages'>['status'];
type Bucket = 'queued' | 'sent' | 'failed' | 'cancelled';
type Counts = Record<Bucket | 'total', number>;
export type MessagePatch = Partial<Omit<Doc<'messages'>, '_id' | '_creationTime'>>;
/** Sending is still waiting for an outcome, so it counts as queued. */
export declare const bucketOf: (s: Status) => Bucket;
/** The most messages enqueueMany takes in one call (see README: Convex's per-transaction limits). */
export declare const MAX_ENQUEUE_MANY = 500;
export declare const batchDoc: (ctx: QueryCtx, key: string) => Promise<{
    _id: import("convex/values").GenericId<"batches">;
    _creationTime: number;
    cancelledAt?: number | undefined;
    key: string;
    queued: number;
    sent: number;
    failed: number;
    cancelled: number;
    total: number;
} | null>;
/** A confidential message whose content nobody may read (unlike one a local backend keeps). */
export declare const hidden: (m: Pick<Doc<"messages">, "confidential">) => boolean;
export declare function dropBody(ctx: MutationCtx, messageId: Id<'messages'>): Promise<void>;
/** Adds to a batch's counts, making its row on first use. */
export declare function addCounts(ctx: MutationCtx, key: string, delta: Partial<Counts>): Promise<void>;
/** Changes a message; when its status changes bucket, its batch's counts follow. A superseded original no longer counts. */
export declare function patchMessage(ctx: MutationCtx, m: Doc<'messages'>, patch: MessagePatch): Promise<void>;
/** A batch message was resent: its copy counts from now on, in its place. */
export declare function supersede(ctx: MutationCtx, m: Doc<'messages'>): Promise<void>;
/** A batch's counts (queued includes sending), or null for a batch nothing was queued in, or one cleanup has deleted (maintenance.ts). */
export declare const counts: import("convex/server").RegisteredQuery<"public", {
    key: string;
}, Promise<{
    total: number;
    queued: number;
    sent: number;
    failed: number;
    cancelled: number;
    cancelledAt: number | null;
} | null>>;
/**
 * Cancels a batch: what is still queued is cancelled (not settled: onSettled isn't called, as with
 * a chain), and enqueueMany takes nothing more for it. An email already being sent goes out. A page
 * at a time: call again while `more`.
 */
export declare const cancel: import("convex/server").RegisteredMutation<"public", {
    key: string;
    now: number;
}, Promise<{
    cancelled: number;
    more: boolean;
}>>;
export {};
//# sourceMappingURL=batches.d.ts.map