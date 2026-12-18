import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const roleValidator = v.union(v.literal("user"), v.literal("admin"));

export const categoryValidator = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other"),
);

export const conditionValidator = v.union(
  v.literal("like_new"),
  v.literal("good"),
  v.literal("worn"),
);

export const loanStatusValidator = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

/**
 * pending  queued in Convex, n8n has not picked it up yet
 * sending  n8n claimed it and is about to send
 * sent     n8n reported success
 * failed   gave up, or n8n reported an error
 * skipped  the loan changed again before it went out, so it would be wrong now
 */
export const notificationStatusValidator = v.union(
  v.literal("pending"),
  v.literal("sending"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("skipped"),
);

export const notificationKindValidator = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
  v.literal("overdue"),
);

export default defineSchema({
  users: defineTable({
    // Issuer + subject from the verified Clerk token. Never taken from the client.
    tokenIdentifier: v.string(),
    name: v.string(),
    // "clerk": the first name came with the sign-in. "user": typed into LendLoop.
    // Missing: we still need to ask, because Clerk doesn't require a name.
    nameSource: v.optional(v.union(v.literal("clerk"), v.literal("user"))),
    email: v.string(),
    role: roleValidator,
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
    // Soft delete, so loan history and overdue reminders keep working.
    removed: v.boolean(),
  })
    .index("by_removed", ["removed"])
    .index("by_removed_category", ["removed", "category"])
    .index("by_owner", ["ownerId", "removed"]),

  loans: defineTable({
    toolId: v.id("tools"),
    // Copied from the tool so "incoming requests" is one indexed read.
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    // Calendar dates as YYYY-MM-DD. They sort correctly as text.
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatusValidator,
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_owner_status", ["ownerId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_borrower_status", ["borrowerId", "status"])
    .index("by_status_end", ["status", "endDate"]),

  // Outbox: written in the same transaction as the loan change it describes.
  notifications: defineTable({
    // Unique per message, e.g. "overdue:<loanId>:2026-12-17".
    key: v.string(),
    loanId: v.id("loans"),
    recipientId: v.id("users"),
    kind: notificationKindValidator,
    status: notificationStatusValidator,
    deliveryAttempts: v.number(),
    // The n8n execution that holds the claim.
    claimedBy: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    error: v.optional(v.string()),
  })
    .index("by_key", ["key"])
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),

  // Failed n8n runs, reported by the error workflow.
  incidents: defineTable({
    executionId: v.string(),
    workflow: v.string(),
    node: v.string(),
    message: v.string(),
  }).index("by_execution", ["executionId"]),
});
