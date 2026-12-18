import { v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { requireAdmin, requireLoanAs, requireUser } from "./lib/access";
import { assertLoanDates, rangesOverlap, today } from "./lib/dates";
import { appError } from "./lib/errors";
import { changeLoanStatus, hasStarted } from "./lib/loanStatus";
import { queueNotification } from "./lib/outbox";
import {
  loanStatusValidator,
  notificationKindValidator,
  notificationStatusValidator,
} from "./schema";

const MAX_OPEN_REQUESTS = 10;
const MAX_REQUESTS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

const loanView = v.object({
  id: v.id("loans"),
  toolName: v.string(),
  ownerName: v.string(),
  borrowerName: v.string(),
  startDate: v.string(),
  endDate: v.string(),
  status: loanStatusValidator,
  // The borrower has the tool.
  started: v.boolean(),
  overdue: v.boolean(),
  // The other person's email, only while a loan is approved.
  contact: v.union(v.string(), v.null()),
  activity: v.array(
    v.object({
      kind: notificationKindValidator,
      status: notificationStatusValidator,
      at: v.number(),
    }),
  ),
});

async function toView(ctx: QueryCtx, loan: Doc<"loans">, viewer: "owner" | "borrower" | "admin") {
  const [tool, owner, borrower, messages] = await Promise.all([
    ctx.db.get("tools", loan.toolId),
    ctx.db.get("users", loan.ownerId),
    ctx.db.get("users", loan.borrowerId),
    ctx.db
      .query("notifications")
      .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(5),
  ]);
  const started = await hasStarted(ctx, loan);
  const other = viewer === "owner" ? borrower : viewer === "borrower" ? owner : null;
  return {
    id: loan._id,
    toolName: tool?.name ?? "Removed tool",
    ownerName: owner?.name ?? "Neighbour",
    borrowerName: borrower?.name ?? "Neighbour",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    started,
    overdue: started && loan.endDate < today(),
    contact: loan.status === "approved" ? (other?.email ?? null) : null,
    activity: messages.map((m) => ({
      kind: m.kind,
      status: m.status,
      at: m.finishedAt ?? m.claimedAt ?? m._creationTime,
    })),
  };
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  returns: v.id("loans"),
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removed) throw appError("NOT_FOUND", "That tool is no longer listed.");
    if (tool.ownerId === user._id) throw appError("FORBIDDEN", "You can't borrow your own tool.");
    assertLoanDates(startDate, endDate);

    const open = await ctx.db
      .query("loans")
      .withIndex("by_borrower_status", (q) => q.eq("borrowerId", user._id).eq("status", "requested"))
      .take(MAX_OPEN_REQUESTS);
    if (open.some((loan) => loan.toolId === toolId)) {
      throw appError("CONFLICT", "You already have an open request for this tool.");
    }
    if (open.length >= MAX_OPEN_REQUESTS) {
      throw appError("CONFLICT", `You can have up to ${MAX_OPEN_REQUESTS} open requests.`);
    }
    // Each request sends an email, so asking and cancelling in a loop has to stop somewhere.
    const recent = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) =>
        q.eq("borrowerId", user._id).gt("_creationTime", Date.now() - DAY_MS),
      )
      .take(MAX_REQUESTS_PER_DAY);
    if (recent.length >= MAX_REQUESTS_PER_DAY) {
      throw appError("CONFLICT", "That's a lot of requests for one day. Try again tomorrow.");
    }
    await assertFree(ctx, toolId, { startDate, endDate });

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: user._id,
      startDate,
      endDate,
      status: "requested",
    });
    await queueNotification(ctx, { loanId, kind: "requested", recipientId: tool.ownerId });
    return loanId;
  },
});

async function assertFree(
  ctx: QueryCtx,
  toolId: Doc<"tools">["_id"],
  range: { startDate: string; endDate: string },
) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  const now = today();
  for (const loan of approved) {
    // An overdue tool has no known return date, so it blocks every later booking.
    if (loan.endDate < now) {
      throw appError("CONFLICT", "This tool is overdue and hasn't come back yet.");
    }
    if (rangesOverlap(loan, range)) {
      throw appError("CONFLICT", "This tool is already booked for some of those days.");
    }
  }
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { loan } = await requireLoanAs(ctx, loanId, "owner");
    if (loan.status === "requested") {
      if (loan.endDate < today()) throw appError("CONFLICT", "Those dates have passed.");
      // Convex mutations are serializable, so two approvals can't both pass this check.
      await assertFree(ctx, loan.toolId, loan);
    }
    await changeLoanStatus(ctx, loan, "approved");
    return null;
  },
});

/** Declines a request, or withdraws an approval before the loan starts. */
export const decline = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { loan } = await requireLoanAs(ctx, loanId, "owner");
    if (await hasStarted(ctx, loan)) {
      throw appError("CONFLICT", "This loan has started. Mark it returned instead.");
    }
    await changeLoanStatus(ctx, loan, "declined");
    return null;
  },
});

/** Only the owner can say the tool is back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { loan } = await requireLoanAs(ctx, loanId, "owner");
    if (loan.status === "approved" && !(await hasStarted(ctx, loan))) {
      throw appError("CONFLICT", "This loan hasn't started yet. Withdraw it instead.");
    }
    await changeLoanStatus(ctx, loan, "returned");

    // If the tool came back late, someone may have missed their turn completely.
    const missed = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "approved"))
      .collect();
    for (const next of missed) {
      if (next.endDate < today()) await changeLoanStatus(ctx, next, "declined");
    }
    return null;
  },
});

/** Borrowers can cancel until the loan starts. After that the tool has to come back. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { loan } = await requireLoanAs(ctx, loanId, "borrower");
    if (await hasStarted(ctx, loan)) {
      throw appError("CONFLICT", "This loan has started. Ask the owner to mark it returned.");
    }
    await changeLoanStatus(ctx, loan, "cancelled");
    return null;
  },
});

/** Every open loan, then the latest closed ones. Old history can't push an open loan off the list. */
async function openFirst(
  byStatus: (status: Doc<"loans">["status"], limit: number) => Promise<Doc<"loans">[]>,
) {
  const open = [...(await byStatus("approved", 200)), ...(await byStatus("requested", 200))];
  const closed = (
    await Promise.all(
      (["returned", "declined", "cancelled"] as const).map((status) => byStatus(status, 50)),
    )
  ).flat();
  closed.sort((a, b) => b._creationTime - a._creationTime);
  return [...open, ...closed.slice(0, 50)];
}

export const myRequests = query({
  args: {},
  returns: v.array(loanView),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await openFirst((status, limit) =>
      ctx.db
        .query("loans")
        .withIndex("by_borrower_status", (q) => q.eq("borrowerId", user._id).eq("status", status))
        .order("desc")
        .take(limit),
    );
    return await Promise.all(loans.map((loan) => toView(ctx, loan, "borrower")));
  },
});

export const incoming = query({
  args: {},
  returns: v.array(loanView),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await openFirst((status, limit) =>
      ctx.db
        .query("loans")
        .withIndex("by_owner_status", (q) => q.eq("ownerId", user._id).eq("status", status))
        .order("desc")
        .take(limit),
    );
    return await Promise.all(loans.map((loan) => toView(ctx, loan, "owner")));
  },
});

export const listForAdmin = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(loanView),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db.query("loans").order("desc").paginate(paginationOpts);
    return {
      ...result,
      page: await Promise.all(result.page.map((loan) => toView(ctx, loan, "admin"))),
    };
  },
});
