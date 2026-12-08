import type {
  ActionBuilder,
  DataModelFromSchemaDefinition,
  HttpActionBuilder,
  MutationBuilder,
  QueryBuilder,
} from "convex/server";

import type schema from "../schema.js";

type DataModel = DataModelFromSchemaDefinition<typeof schema>;

export declare const action: ActionBuilder<DataModel, "public">;
export declare const httpAction: HttpActionBuilder;
export declare const internalAction: ActionBuilder<DataModel, "internal">;
export declare const internalMutation: MutationBuilder<DataModel, "internal">;
export declare const internalQuery: QueryBuilder<DataModel, "internal">;
export declare const mutation: MutationBuilder<DataModel, "public">;
export declare const query: QueryBuilder<DataModel, "public">;
