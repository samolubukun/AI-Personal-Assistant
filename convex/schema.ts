import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const platformValidator = v.union(
  v.literal("telegram"),
  v.literal("whatsapp"),
  v.literal("discord"),
  v.literal("slack"),
);

export default defineSchema({
  channelIdentifiers: defineTable({
    platform: platformValidator,
    externalId: v.string(),
    userId: v.string(), // Stack Auth user ID
    createdAt: v.number(),
  })
    .index("by_platform_external", ["platform", "externalId"])
    .index("by_user", ["userId"]),

  creditBalances: defineTable({
    userId: v.string(),
    credits: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  creditTransactions: defineTable({
    userId: v.string(),
    amount: v.number(),
    reason: v.string(),
    provider: v.union(
      v.literal("signup"),
      v.literal("stripe"),
      v.literal("paystack"),
      v.literal("usage"),
      v.literal("manual"),
    ),
    referenceId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_reference", ["referenceId"]),
});
