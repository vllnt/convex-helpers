import type { FunctionReference } from "convex/server";
import type { GenericId } from "convex/values";

type Status = "todo" | "done";
type Task = {
  _creationTime: number;
  _id: GenericId<"tasks">;
  assignee?: string;
  status: Status;
  title: string;
};

export declare const api: {
  actions: {
    countByStatus: FunctionReference<
      "action",
      "public",
      { status: Status },
      { count: number; status: Status }
    >;
  };
  mutations: {
    create: FunctionReference<
      "mutation",
      "public",
      { title: string; status: Status; assignee?: string },
      GenericId<"tasks">
    >;
    deleteTask: FunctionReference<
      "mutation",
      "public",
      { id: GenericId<"tasks"> },
      { deleted: boolean }
    >;
    markDone: FunctionReference<
      "mutation",
      "public",
      { id: GenericId<"tasks"> },
      Task | null
    >;
  };
  queries: {
    get: FunctionReference<
      "query",
      "public",
      { id: GenericId<"tasks"> },
      Task | null
    >;
    list: FunctionReference<"query", "public", { status?: Status }, Task[]>;
  };
};

export declare const internal: Record<string, never>;
