import { v } from "convex/values";

import { query } from "./_generated/server.js";
import { taskDocument, taskStatus } from "./validators.js";

export const list = query({
  args: { status: v.optional(taskStatus) },
  handler: async (ctx, args) => {
    const { status } = args;
    if (status) {
      return await ctx.db
        .query("tasks")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect();
    }
    return await ctx.db.query("tasks").collect();
  },
  returns: v.array(taskDocument),
});

export const get = query({
  args: { id: v.id("tasks") },
  handler: async (ctx, args) => {
    return await ctx.db.get("tasks", args.id);
  },
  returns: v.union(taskDocument, v.null()),
});
