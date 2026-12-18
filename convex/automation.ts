import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { requireAdmin } from "./lib/access";
import { daysBetween, today } from "./lib/dates";
import { appError } from "./lib/errors";
import { hasStarted } from "./lib/loanStatus";
import { skipUnsent } from "./lib/outbox";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER, webhookText } from "./lib/signing";
import { notificationKindValidator, notificationStatusValidator } from "./schema";

const MAX_DELIVERY_ATTEMPTS = 5;
const RETRY_BASE_MS = 10_000;
const STALLED_AFTER_MS = 15 * 60 * 1000;
const SAME_INCIDENT_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Convex -> n8n
// ---------------------------------------------------------------------------

/** Tells n8n there is a message to send. The body has an ID and nothing personal. */
export const deliver = internalAction({
  args: { notificationId: v.id("notifications") },
  returns: v.null(),
  handler: async (ctx, { notificationId }) => {
    const url = process.env.N8N_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.automation.recordDelivery, {
        notificationId,
        error: "The n8n webhook isn't configured.",
        retry: false,
      });
      return null;
    }

    const body = JSON.stringify({ notificationId });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    let error: string | undefined;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: await sign(secret, webhookText(timestamp, body)),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) error = `n8n answered ${response.status}.`;
    } catch {
      error = "n8n couldn't be reached.";
    }
    await ctx.runMutation(internal.automation.recordDelivery, {
      notificationId,
      error,
      retry: true,
    });
    return null;
  },
});

export const recordDelivery = internalMutation({
  args: {
    notificationId: v.id("notifications"),
    error: v.optional(v.string()),
    retry: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { notificationId, error, retry }) => {
    const message = await ctx.db.get("notifications", notificationId);
    // n8n may have claimed or finished it already, even if its answer got lost.
    if (!message || message.status !== "pending") return null;

    const deliveryAttempts = message.deliveryAttempts + 1;
    if (!error) {
      await ctx.db.patch("notifications", notificationId, { deliveryAttempts, error: undefined });
    } else if (retry && deliveryAttempts < MAX_DELIVERY_ATTEMPTS) {
      await ctx.db.patch("notifications", notificationId, { deliveryAttempts, error });
      // 10 s, 20 s, 40 s, 80 s.
      await ctx.scheduler.runAfter(
        RETRY_BASE_MS * 2 ** (deliveryAttempts - 1),
        internal.automation.deliver,
        { notificationId },
      );
    } else {
      await ctx.db.patch("notifications", notificationId, {
        deliveryAttempts,
        status: "failed",
        error,
        finishedAt: Date.now(),
      });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// n8n -> Convex. Called only by http.ts, after the signature check.
// ---------------------------------------------------------------------------

const overdueKey = (loanId: string, date: string) => `overdue:${loanId}:${date}`;

/** Overdue loans that still need today's reminder. No names or emails. */
export const overdueLoans = internalQuery({
  args: {},
  returns: v.array(
    v.object({ loanId: v.id("loans"), dueDate: v.string(), daysOverdue: v.number() }),
  ),
  handler: async (ctx) => {
    const now = today();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", now))
      .take(500);
    const due = [];
    for (const loan of loans) {
      // Not theirs to return if the person before them still has it.
      if (!(await hasStarted(ctx, loan))) continue;
      const reminder = await ctx.db
        .query("notifications")
        .withIndex("by_key", (q) => q.eq("key", overdueKey(loan._id, now)))
        .unique();
      if (reminder?.status === "sending" || reminder?.status === "sent") continue;
      due.push({
        loanId: loan._id,
        dueDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, now),
      });
    }
    return due;
  },
});

const claimResult = v.union(
  v.object({ proceed: v.literal(false), reason: v.string() }),
  v.object({
    proceed: v.literal(true),
    notificationId: v.id("notifications"),
    kind: notificationKindValidator,
    toEmail: v.string(),
    toName: v.string(),
    otherName: v.string(),
    toolName: v.string(),
    startDate: v.string(),
    endDate: v.string(),
  }),
);

async function findOrCreateMessage(
  ctx: MutationCtx,
  target: { notificationId?: string; loanId?: string },
): Promise<Doc<"notifications"> | null> {
  if (target.notificationId) {
    const id = ctx.db.normalizeId("notifications", target.notificationId);
    return id && (await ctx.db.get("notifications", id));
  }
  const loanId = target.loanId ? ctx.db.normalizeId("loans", target.loanId) : null;
  const loan = loanId && (await ctx.db.get("loans", loanId));
  // Checked again here: the tool may have come back since the overdue list was read.
  if (!loan || loan.endDate >= today() || !(await hasStarted(ctx, loan))) return null;

  const key = overdueKey(loan._id, today());
  const existing = await ctx.db
    .query("notifications")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (existing) return existing;
  await skipUnsent(ctx, loan._id); // Today's reminder replaces one that failed yesterday.
  const id = await ctx.db.insert("notifications", {
    key,
    loanId: loan._id,
    recipientId: loan.borrowerId,
    kind: "overdue",
    status: "pending",
    deliveryAttempts: 0,
  });
  return await ctx.db.get("notifications", id);
}

/**
 * n8n must claim a message before sending it. Only one execution can hold the claim,
 * so a repeated webhook or a second run of the daily job can't send it twice.
 * The same execution may ask again, which makes its own HTTP retries safe.
 */
export const claim = internalMutation({
  args: {
    executionId: v.string(),
    notificationId: v.optional(v.string()),
    loanId: v.optional(v.string()),
  },
  returns: claimResult,
  handler: async (ctx, { executionId, ...target }) => {
    const message = await findOrCreateMessage(ctx, target);
    if (!message) return { proceed: false as const, reason: "nothing to send" };

    const mine = message.status === "sending" && message.claimedBy === executionId;
    const free = message.status === "pending" || (message.status === "failed" && message.kind === "overdue");
    if (!mine && !free) return { proceed: false as const, reason: `already ${message.status}` };

    const loan = await ctx.db.get("loans", message.loanId);
    const tool = loan && (await ctx.db.get("tools", loan.toolId));
    const recipient = await ctx.db.get("users", message.recipientId);
    if (!loan || !tool || !recipient) {
      return { proceed: false as const, reason: "nothing to send" };
    }
    const otherId = recipient._id === loan.ownerId ? loan.borrowerId : loan.ownerId;
    const other = await ctx.db.get("users", otherId);

    if (!mine) {
      await ctx.db.patch("notifications", message._id, {
        status: "sending",
        claimedBy: executionId,
        claimedAt: Date.now(),
        finishedAt: undefined,
        error: undefined,
      });
    }
    return {
      proceed: true as const,
      notificationId: message._id,
      kind: message.kind,
      toEmail: recipient.email,
      toName: recipient.name,
      otherName: other?.name ?? "Your neighbour",
      toolName: tool.name,
      startDate: loan.startDate,
      endDate: loan.endDate,
    };
  },
});

/** Writes the outcome back. Repeating the same report changes nothing. */
export const recordResult = internalMutation({
  args: {
    notificationId: v.string(),
    executionId: v.string(),
    outcome: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  returns: v.union(v.literal("recorded"), v.literal("duplicate"), v.literal("not_claimed")),
  handler: async (ctx, { notificationId, executionId, outcome, error }) => {
    const id = ctx.db.normalizeId("notifications", notificationId);
    const message = id && (await ctx.db.get("notifications", id));
    if (!message || message.claimedBy !== executionId) return "not_claimed";
    if (message.status === outcome) return "duplicate";
    // "sent" is final. A late "sent" may still correct a "failed" from the stall check.
    if (message.status === "sent") return "duplicate";
    await ctx.db.patch("notifications", message._id, {
      status: outcome,
      error: outcome === "failed" ? (error ?? "n8n reported an error.") : undefined,
      finishedAt: Date.now(),
    });
    return "recorded";
  },
});

/** Called by the n8n error workflow. One record per failed run. */
export const recordIncident = internalMutation({
  args: {
    executionId: v.string(),
    workflow: v.string(),
    node: v.string(),
    message: v.string(),
  },
  returns: v.union(v.literal("recorded"), v.literal("duplicate")),
  handler: async (ctx, args) => {
    // Whatever that run was holding will not be finished by it.
    const held = await ctx.db
      .query("notifications")
      .withIndex("by_status", (q) => q.eq("status", "sending"))
      .collect();
    for (const message of held) {
      if (message.claimedBy !== args.executionId) continue;
      await ctx.db.patch("notifications", message._id, {
        status: "failed",
        error: "The n8n run stopped before it finished.",
        finishedAt: Date.now(),
      });
    }

    // The error workflow retries its report, so the same run may arrive twice. The time
    // limit matters because a reinstalled n8n starts counting its runs from 1 again.
    const previous = await ctx.db
      .query("incidents")
      .withIndex("by_execution", (q) => q.eq("executionId", args.executionId))
      .order("desc")
      .first();
    if (previous && Date.now() - previous._creationTime < SAME_INCIDENT_MS) return "duplicate";
    await ctx.db.insert("incidents", args);
    return "recorded";
  },
});

/** Runs on a cron, so a message that got lost still ends up visible as failed. */
export const failStalled = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - STALLED_AFTER_MS;
    let count = 0;
    for (const status of ["pending", "sending"] as const) {
      const messages = await ctx.db
        .query("notifications")
        .withIndex("by_status", (q) => q.eq("status", status))
        .take(200);
      for (const message of messages) {
        if ((message.claimedAt ?? message._creationTime) > cutoff) continue;
        await ctx.db.patch("notifications", message._id, {
          status: "failed",
          error:
            status === "pending"
              ? (message.error ?? "n8n never picked this up.")
              : "n8n never reported a result. It may or may not have been sent.",
          finishedAt: Date.now(),
        });
        count++;
      }
    }
    return count;
  },
});

// ---------------------------------------------------------------------------
// Admin screen
// ---------------------------------------------------------------------------

export const problems = query({
  args: {},
  returns: v.object({
    notifications: v.array(
      v.object({
        id: v.id("notifications"),
        kind: notificationKindValidator,
        status: notificationStatusValidator,
        error: v.string(),
        at: v.number(),
      }),
    ),
    incidents: v.array(
      v.object({
        id: v.id("incidents"),
        workflow: v.string(),
        node: v.string(),
        message: v.string(),
        at: v.number(),
      }),
    ),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failed = await ctx.db
      .query("notifications")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(50);
    const incidents = await ctx.db.query("incidents").order("desc").take(50);
    return {
      notifications: failed.map((m) => ({
        id: m._id,
        kind: m.kind,
        status: m.status,
        error: m.error ?? "Unknown error.",
        at: m.finishedAt ?? m._creationTime,
      })),
      incidents: incidents.map((i) => ({
        id: i._id,
        workflow: i.workflow,
        node: i.node,
        message: i.message,
        at: i._creationTime,
      })),
    };
  },
});

export const retry = mutation({
  args: { notificationId: v.id("notifications") },
  returns: v.null(),
  handler: async (ctx, { notificationId }) => {
    await requireAdmin(ctx);
    const message = await ctx.db.get("notifications", notificationId);
    if (!message || message.status !== "failed") {
      throw appError("CONFLICT", "Only failed messages can be retried.");
    }
    await ctx.db.patch("notifications", notificationId, {
      status: "pending",
      deliveryAttempts: 0,
      claimedBy: undefined,
      claimedAt: Date.now(), // Restarts the stall timer.
      finishedAt: undefined,
      error: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.automation.deliver, { notificationId });
    return null;
  },
});
