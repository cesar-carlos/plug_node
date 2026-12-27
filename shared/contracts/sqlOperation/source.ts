import { sourceSchemaParamsSchema, sourceSchemaResultSchema } from "./schema";

// Discovery returns the identity that inspection embeds. Only these three
// request fields are shared, even if inspection gains new options later.
export const sourceDiscoveryParamsSchema = sourceSchemaParamsSchema.pick({
  contractVersion: true,
  database: true,
  client_token: true,
});
export const sourceDiscoveryResultSchema = sourceSchemaResultSchema.shape.identity;
export const expectedSourceSchema = sourceSchemaParamsSchema.shape.expectedSource;
