import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { currentUser, requireAdmin } from "./lib/access";
import { appError } from "./lib/errors";
import { roleValidator } from "./schema";

const NAME_MAX = 40;

/** Called once after sign-in. Takes no arguments: everything comes from the verified token. */
export const ensure = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw appError("UNAUTHENTICATED", "Please sign in first.");
    if (!identity.email) {
      // Set up in Clerk: the Convex integration needs an "email" claim. See the README.
      throw appError("INVALID", "Your sign-in has no email address, so we can't notify you.");
    }
    const email = identity.email;
    const given = identity.givenName?.trim().slice(0, NAME_MAX);

    const existing = await currentUser(ctx);
    if (!existing) {
      await ctx.db.insert("users", {
        tokenIdentifier: identity.tokenIdentifier,
        // Without a name from Clerk, the app asks for one before anything else.
        name: given || "Neighbour",
        nameSource: given ? "clerk" : undefined,
        email,
        role: "user",
        trustedLender: false,
      });
      return null;
    }
    // A name from Clerk wins. Without one, keep the name the person typed.
    const changes = {
      email,
      ...(given ? { name: given, nameSource: "clerk" as const } : {}),
    };
    if (existing.email !== email || (given && (existing.name !== given || existing.nameSource !== "clerk"))) {
      await ctx.db.patch("users", existing._id, changes);
    }
    return null;
  },
});

/** For people whose sign-in has no first name. */
export const setName = mutation({
  args: { name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await currentUser(ctx);
    if (!user) throw appError("UNAUTHENTICATED", "Please sign in first.");
    const name = args.name.trim().replace(/\s+/g, " ");
    if (!name || name.length > NAME_MAX) {
      throw appError("INVALID", `Use 1 to ${NAME_MAX} characters.`);
    }
    await ctx.db.patch("users", user._id, { name, nameSource: "user" });
    return null;
  },
});

export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      needsName: v.boolean(),
      role: roleValidator,
      trustedLender: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const user = await currentUser(ctx);
    if (!user) return null;
    return {
      name: user.name,
      needsName: !user.nameSource,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

export const listForAdmin = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      id: v.id("users"),
      name: v.string(),
      role: roleValidator,
      trustedLender: v.boolean(),
      toolCount: v.number(),
    }),
  ),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db.query("users").paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async (user) => ({
        id: user._id,
        name: user.name,
        role: user.role,
        trustedLender: user.trustedLender,
        toolCount: (
          await ctx.db
            .query("tools")
            .withIndex("by_owner", (q) => q.eq("ownerId", user._id).eq("removed", false))
            .take(100)
        ).length,
      })),
    );
    return { ...result, page };
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get("users", userId))) throw appError("NOT_FOUND", "That user wasn't found.");
    await ctx.db.patch("users", userId, { trustedLender: trusted });
    return null;
  },
});

/**
 * Internal, so no browser can call it. Run it from the command line:
 *   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 */
export const setRole = internalMutation({
  args: { email: v.string(), role: roleValidator },
  returns: v.null(),
  handler: async (ctx, { email, role }) => {
    const matches = (await ctx.db.query("users").collect()).filter((u) => u.email === email);
    if (matches.length !== 1) {
      throw appError("NOT_FOUND", `Expected one user with that email, found ${matches.length}.`);
    }
    await ctx.db.patch("users", matches[0]._id, { role });
    return null;
  },
});
