import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** A newer change makes older unsent messages wrong, so they must not go out any more. */
export async function skipUnsent(ctx: MutationCtx, loanId: Id<"loans">) {
  const messages = await ctx.db
    .query("notifications")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .collect();
  for (const message of messages) {
    if (message.status !== "pending" && message.status !== "failed") continue;
    await ctx.db.patch("notifications", message._id, {
      status: "skipped",
      error: undefined,
      finishedAt: Date.now(),
    });
  }
}

/**
 * Saves the message and schedules its delivery in the caller's transaction.
 * If the loan change rolls back, so does the message. Neither can exist alone.
 */
export async function queueNotification(
  ctx: MutationCtx,
  message: {
    loanId: Id<"loans">;
    recipientId: Id<"users">;
    kind: Exclude<Doc<"notifications">["kind"], "overdue">;
  },
) {
  const notificationId = await ctx.db.insert("notifications", {
    ...message,
    // A loan reaches each status once, so this is unique.
    key: `status:${message.loanId}:${message.kind}`,
    status: "pending",
    deliveryAttempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliver, { notificationId });
}
