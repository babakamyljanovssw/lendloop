import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { appError } from "./errors";

type Ctx = QueryCtx | MutationCtx;

/** The signed-in user's record, or null. Identity comes only from the verified token. */
export async function currentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const user = await currentUser(ctx);
  if (!user) throw appError("UNAUTHENTICATED", "Please sign in first.");
  return user;
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  // Read from the database on every call, so removing the role takes effect at once.
  if (user.role !== "admin") throw appError("FORBIDDEN", "Only admins can do that.");
  return user;
}

/** A tool the caller owns. Someone else's tool gives the same answer as a missing one. */
export async function requireOwnTool(ctx: Ctx, toolId: Id<"tools">) {
  const user = await requireUser(ctx);
  const tool = await ctx.db.get("tools", toolId);
  if (!tool || tool.removed || tool.ownerId !== user._id) {
    throw appError("NOT_FOUND", "That tool isn't in your listings.");
  }
  return { user, tool };
}

/** A loan where the caller has the given side. Others get the same answer as a missing loan. */
export async function requireLoanAs(ctx: Ctx, loanId: Id<"loans">, side: "owner" | "borrower") {
  const user = await requireUser(ctx);
  const loan = await ctx.db.get("loans", loanId);
  const allowed = side === "owner" ? loan?.ownerId : loan?.borrowerId;
  if (!loan || allowed !== user._id) {
    throw appError("NOT_FOUND", "That request wasn't found.");
  }
  return { user, loan };
}
