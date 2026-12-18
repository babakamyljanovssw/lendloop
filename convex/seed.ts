import { v } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { today } from "./lib/dates";
import { appError } from "./lib/errors";

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (offset: number) => today(Date.now() + offset * DAY_MS);

async function demoUser(ctx: MutationCtx, name: string, trustedLender: boolean) {
  // No real token can match this, so nobody can sign in as a demo neighbour.
  const tokenIdentifier = `demo|${name.toLowerCase()}`;
  const existing = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
    .unique();
  if (existing) return existing._id;
  return await ctx.db.insert("users", {
    tokenIdentifier,
    name,
    email: `${name.toLowerCase()}@lendloop.example`,
    role: "user",
    trustedLender,
  });
}

/**
 * Fills an empty app with neighbours, tools and one loan that is 3 days overdue.
 * With your email, the overdue loan is yours. Sign in once first. Internal only:
 *   npx convex run seed:demo '{"email":"you@example.com"}'
 */
export const demo = internalMutation({
  args: { email: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { email }) => {
    const rosa = await demoUser(ctx, "Rosa", true);
    const tomas = await demoUser(ctx, "Tomas", false);
    const existing = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", rosa))
      .first();
    if (existing) throw appError("CONFLICT", "Demo data is already there.");

    const you = email
      ? (await ctx.db.query("users").collect()).find((user) => user.email === email)
      : undefined;
    if (email && !you) throw appError("NOT_FOUND", "Sign in to the app once, then run this again.");

    const ladder = await ctx.db.insert("tools", {
      ownerId: rosa,
      name: "Folding ladder",
      category: "hand_tools",
      condition: "good",
      description: "3 metres. Fits in a small car.",
      removed: false,
    });
    const rest = [
      [rosa, "Hedge trimmer", "garden", "good", "Electric, with a 10 m cable."],
      [rosa, "Orbital sander", "power_tools", "like_new", "Comes with spare sanding discs."],
      [tomas, "Two-person tent", "camping", "good", "All pegs included. Dry it before returning."],
      [tomas, "Stand mixer", "kitchen", "worn", "Scratched, but works perfectly."],
      [tomas, "Wheelbarrow", "garden", "worn", "New tyre last spring."],
    ] as const;
    for (const [ownerId, name, category, condition, description] of rest) {
      await ctx.db.insert("tools", { ownerId, name, category, condition, description, removed: false });
    }
    await ctx.db.insert("loans", {
      toolId: ladder,
      ownerId: rosa,
      borrowerId: you?._id ?? tomas,
      startDate: day(-8),
      endDate: day(-3),
      status: "approved",
    });
    return null;
  },
});
