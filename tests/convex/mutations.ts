import { v } from "convex/values";

import { mutation } from "./_generated/server.js";
import { taskDocument, taskStatus } from "./validators.js";

export const create = mutation({
  args: {
    assignee: v.optional(v.string()),
    status: taskStatus,
    title: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("tasks", args);
  },
  returns: v.id("tasks"),
});

export const markDone = mutation({
  args: { id: v.id("tasks") },
  handler: async (ctx, args) => {
    await ctx.db.patch("tasks", args.id, { status: "done" as const });
    return await ctx.db.get("tasks", args.id);
  },
  returns: v.union(taskDocument, v.null()),
});

export const deleteTask = mutation({
  args: { id: v.id("tasks") },
  handler: async (ctx, args) => {
    await ctx.db.delete("tasks", args.id);
    return { deleted: true };
  },
  returns: v.object({ deleted: v.boolean() }),
});
