import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { platformValidator } from "./schema";

const SIGNUP_FREE_CREDITS = 100;

export const getByPlatformAndExternalId = query({
  args: {
    platform: platformValidator,
    externalId: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("channelIdentifiers")
      .withIndex("by_platform_external", (q) =>
        q.eq("platform", args.platform).eq("externalId", args.externalId),
      )
      .unique();
  },
});

export const linkAccount = mutation({
  args: {
    platform: platformValidator,
    externalId: v.string(),
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("channelIdentifiers")
      .withIndex("by_platform_external", (q) =>
        q.eq("platform", args.platform).eq("externalId", args.externalId),
      )
      .unique();

    const now = Date.now();

    if (!existing) {
      await ctx.db.insert("channelIdentifiers", {
        platform: args.platform,
        externalId: args.externalId,
        userId: args.userId,
        createdAt: now,
      });
    } else if (existing.userId !== args.userId) {
      await ctx.db.patch(existing._id, { userId: args.userId });
    }

    // Grant 100 free credits on first-time signup
    const balance = await ctx.db
      .query("creditBalances")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    if (!balance) {
      await ctx.db.insert("creditBalances", {
        userId: args.userId,
        credits: SIGNUP_FREE_CREDITS,
        updatedAt: now,
      });
      await ctx.db.insert("creditTransactions", {
        userId: args.userId,
        amount: SIGNUP_FREE_CREDITS,
        reason: "Welcome bonus: 100 free credits on signup",
        provider: "signup",
        referenceId: `signup:${args.userId}`,
        createdAt: now,
      });
    }

    return { linked: true, userId: args.userId };
  },
});
