import type { Doc } from './_generated/dataModel.js';
import { type MutationCtx, type QueryCtx } from './_generated/server.js';
/** What the account sent today, on every line. */
export declare const sentToday: (ctx: QueryCtx, account: string, now: number) => Promise<number>;
/** Counts one email the account sent. */
export declare function countSend(ctx: MutationCtx, senderKey: string, now: number): Promise<void>;
/**
 * Whether the line may send now: `{ until }` when it is held (by an earlier hold, or because its
 * account reached the line's cap, which holds it until the next UTC day), else how many it may send.
 */
export declare function capCheck(ctx: MutationCtx, sender: Doc<'senders'>, cap: number | undefined, now: number): Promise<{
    until: number;
} | {
    left: number;
}>;
/** Puts what this drain claimed back in the queue, as it was: holding isn't an attempt. */
export declare function unclaim(ctx: MutationCtx, senderKey: string, leaseId: string, now: number): Promise<void>;
/** Gmail refused for a sending limit: the line waits until `until`, and what this drain claimed goes back in the queue. */
export declare const hold: import("convex/server").RegisteredMutation<"public", {
    now: number;
    leaseId: string;
    senderKey: string;
    reason: string;
    until: number;
}, Promise<null>>;
//# sourceMappingURL=quota.d.ts.map