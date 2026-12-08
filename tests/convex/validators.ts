import { v } from "convex/values";

export const taskStatus = v.union(v.literal("todo"), v.literal("done"));

export const taskDocument = v.object({
  _creationTime: v.number(),
  _id: v.id("tasks"),
  assignee: v.optional(v.string()),
  status: taskStatus,
  title: v.string(),
});
