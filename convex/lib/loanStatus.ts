import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { today } from "./dates";
import { appError } from "./errors";
import { queueNotification, skipUnsent } from "./outbox";

type Status = Doc<"loans">["status"];

/** Every allowed move. Anything else is refused, whoever asks. */
const ALLOWED: Record<Status, readonly Status[]> = {
  requested: ["approved", "declined", "cancelled"],
  // Declining or cancelling an approved loan is only offered before it starts.
  approved: ["returned", "declined", "cancelled"],
  declined: [],
  cancelled: [],
  returned: [],
};

/**
 * Has the borrower got the tool? The start date alone can't say: if the person
 * before them is late, the tool isn't there to hand over.
 */
export async function hasStarted(ctx: QueryCtx, loan: Doc<"loans">): Promise<boolean> {
  if (loan.status !== "approved" || loan.startDate > today()) return false;
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "approved"))
    .collect();
  return !approved.some((other) => other.startDate < loan.startDate);
}

export async function changeLoanStatus(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  next: Exclude<Status, "requested">,
) {
  if (!ALLOWED[loan.status].includes(next)) {
    throw appError("CONFLICT", `This request is already ${loan.status}.`);
  }
  await ctx.db.patch("loans", loan._id, { status: next });
  await skipUnsent(ctx, loan._id);
  await queueNotification(ctx, {
    loanId: loan._id,
    kind: next,
    // A cancellation is news to the owner. Everything else is news to the borrower.
    recipientId: next === "cancelled" ? loan.ownerId : loan.borrowerId,
  });
}
