import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

export const CREDIT_TIERS = {
  starter: { id: "starter", name: "Starter", credits: 500, priceUsd: 5 },
  pro: { id: "pro", name: "Pro", credits: 2000, priceUsd: 15 },
  scale: { id: "scale", name: "Scale", credits: 10000, priceUsd: 50 },
} as const;

export type CreditTierId = keyof typeof CREDIT_TIERS;

export const getBalance = query({
  args: { userId: v.string() },
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query("creditBalances")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    return record?.credits ?? 0;
  },
});

export const deductCredits = mutation({
  args: {
    userId: v.string(),
    amount: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.amount <= 0) throw new Error("Deduction amount must be positive");

    const record = await ctx.db
      .query("creditBalances")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    const current = record?.credits ?? 0;
    if (current < args.amount) {
      return { ok: false as const, remaining: current };
    }

    const next = current - args.amount;
    const now = Date.now();

    if (record) {
      await ctx.db.patch(record._id, { credits: next, updatedAt: now });
    }

    await ctx.db.insert("creditTransactions", {
      userId: args.userId,
      amount: -args.amount,
      reason: args.reason,
      provider: "usage",
      createdAt: now,
    });

    return { ok: true as const, remaining: next };
  },
});

export const applyPaymentCredits = mutation({
  args: {
    userId: v.string(),
    credits: v.number(),
    provider: v.union(v.literal("stripe"), v.literal("paystack")),
    referenceId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    // Idempotency check so duplicate webhooks don't double-credit
    const existingTx = await ctx.db
      .query("creditTransactions")
      .withIndex("by_reference", (q) => q.eq("referenceId", args.referenceId))
      .unique();

    if (existingTx) {
      return { ok: true as const, duplicate: true };
    }

    const now = Date.now();
    const record = await ctx.db
      .query("creditBalances")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    if (record) {
      await ctx.db.patch(record._id, {
        credits: record.credits + args.credits,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("creditBalances", {
        userId: args.userId,
        credits: args.credits,
        updatedAt: now,
      });
    }

    await ctx.db.insert("creditTransactions", {
      userId: args.userId,
      amount: args.credits,
      reason: args.reason,
      provider: args.provider,
      referenceId: args.referenceId,
      createdAt: now,
    });

    return { ok: true as const, duplicate: false };
  },
});
