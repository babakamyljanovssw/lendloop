import { v, type ObjectType } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireAdmin, requireOwnTool, requireUser } from "./lib/access";
import { today } from "./lib/dates";
import { appError } from "./lib/errors";
import { changeLoanStatus } from "./lib/loanStatus";
import { categoryValidator, conditionValidator } from "./schema";

const toolFields = {
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
};
type ToolFields = ObjectType<typeof toolFields>;

const MAX_TOOLS_PER_USER = 50;

function cleanFields(input: ToolFields) {
  // One line only: the name ends up in email subjects.
  const name = input.name.replace(/\s+/g, " ").trim();
  const description = input.description.trim();
  if (name.length < 2 || name.length > 60) {
    throw appError("INVALID", "The name needs 2 to 60 characters.");
  }
  if (description.length > 300) {
    throw appError("INVALID", "Keep the description under 300 characters.");
  }
  return { name, description, category: input.category, condition: input.condition };
}

async function approvedLoans(ctx: QueryCtx, tool: Doc<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "approved"))
    .collect();
}

/** Out now: approved, started and not marked returned. An overdue tool is still out. */
function activeLoan(loans: Doc<"loans">[]) {
  const now = today();
  return loans.find((loan) => loan.startDate <= now) ?? null;
}

async function declineOpenRequests(ctx: MutationCtx, tool: Doc<"tools">) {
  const open = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "requested"))
    .collect();
  for (const loan of open) await changeLoanStatus(ctx, loan, "declined");
}

/** The only data a signed-out visitor can read. No IDs, no owner, no description. */
export const listPublic = query({
  args: {},
  returns: v.array(v.object({ name: v.string(), category: categoryValidator })),
  handler: async (ctx) => {
    const available = [];
    // Newest first. Reads on past tools that are out, but never through the whole table.
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_removed", (q) => q.eq("removed", false))
      .order("desc")
      .take(500);
    for (const tool of tools) {
      if (available.length === 60) break;
      if (activeLoan(await approvedLoans(ctx, tool))) continue;
      available.push({ name: tool.name, category: tool.category });
    }
    return available;
  },
});

export const list = query({
  args: { category: v.optional(categoryValidator), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      id: v.id("tools"),
      ...toolFields,
      ownerName: v.string(),
      ownerTrusted: v.boolean(),
      isMine: v.boolean(),
      available: v.boolean(),
      // Dates other people have booked, so a borrower can pick around them.
      booked: v.array(v.object({ startDate: v.string(), endDate: v.string() })),
    }),
  ),
  handler: async (ctx, { category, paginationOpts }) => {
    const user = await requireUser(ctx);
    const result = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_removed_category", (q) => q.eq("removed", false).eq("category", category))
          .order("desc")
          .paginate(paginationOpts)
      : await ctx.db
          .query("tools")
          .withIndex("by_removed", (q) => q.eq("removed", false))
          .order("desc")
          .paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async (tool) => {
        const owner = await ctx.db.get("users", tool.ownerId);
        const loans = await approvedLoans(ctx, tool);
        return {
          id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          ownerName: owner?.name ?? "Neighbour",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: tool.ownerId === user._id,
          available: !activeLoan(loans),
          booked: loans.map(({ startDate, endDate }) => ({ startDate, endDate })),
        };
      }),
    );
    return { ...result, page };
  },
});

export const mine = query({
  args: {},
  returns: v.array(v.object({ id: v.id("tools"), ...toolFields, available: v.boolean() })),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id).eq("removed", false))
      .order("desc")
      .collect();
    return await Promise.all(
      tools.map(async (tool) => ({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        available: !activeLoan(await approvedLoans(ctx, tool)),
      })),
    );
  },
});

export const create = mutation({
  args: toolFields,
  returns: v.id("tools"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const fields = cleanFields(args);
    const owned = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id).eq("removed", false))
      .take(MAX_TOOLS_PER_USER);
    if (owned.length >= MAX_TOOLS_PER_USER) {
      throw appError("CONFLICT", `You can list up to ${MAX_TOOLS_PER_USER} tools.`);
    }
    return await ctx.db.insert("tools", { ownerId: user._id, ...fields, removed: false });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  returns: v.null(),
  handler: async (ctx, { toolId, ...args }) => {
    await requireOwnTool(ctx, toolId);
    await ctx.db.patch("tools", toolId, cleanFields(args));
    return null;
  },
});

export const remove = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, { toolId }) => {
    const { tool } = await requireOwnTool(ctx, toolId);
    if ((await approvedLoans(ctx, tool)).length > 0) {
      throw appError("CONFLICT", "This tool has an approved loan. Finish or withdraw it first.");
    }
    await declineOpenRequests(ctx, tool);
    await ctx.db.patch("tools", toolId, { removed: true });
    return null;
  },
});

/** Admins can take down any listing, even one that is out. The loan itself carries on. */
export const removeAsAdmin = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, { toolId }) => {
    await requireAdmin(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removed) throw appError("NOT_FOUND", "That listing wasn't found.");
    await declineOpenRequests(ctx, tool);
    await ctx.db.patch("tools", toolId, { removed: true });
    return null;
  },
});
