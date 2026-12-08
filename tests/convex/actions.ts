import { v } from "convex/values";

import { action } from "./_generated/server.js";
import { taskStatus } from "./validators.js";

export const countByStatus = action({
  args: { status: taskStatus },
  handler: async (ctx, args) => {
    const { api } = await import("./_generated/api.js");
    const tasks = await ctx.runQuery(api.queries.list, {
      status: args.status,
    });
    return { count: tasks.length, status: args.status };
  },
  returns: v.object({ count: v.number(), status: taskStatus }),
});
