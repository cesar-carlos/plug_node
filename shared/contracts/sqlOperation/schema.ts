import { z } from "zod4";
import { isSingleSelect } from "../../utils/sqlText";

const sourceIdentity = {
  dialect: z.enum(["postgres", "mssql", "sybase"]),
  identityHash: z.string().regex(/^[a-f0-9]{64}$/),
};

const observedSource = z.strictObject({
  contractVersion: z.literal(1),
  database: z.string().min(1).max(500),
  ...sourceIdentity,
  identityKind: z.enum(["native", "provisioned", "locator"]),
  engineVersion: z.string().max(200),
  verifiedAt: z.string().datetime({ offset: true }),
});

const identifier = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_$]*$/)
  .max(128);
export const schemaResourceSchema = z.strictObject({
  schema: identifier.nullable(),
  name: identifier,
  type: z.enum(["table", "view"]),
});
const requestedSchemaResourceSchema = z.strictObject({
  schema: identifier,
  name: identifier,
  type: z.enum(["table", "view"]),
});
export const schemaInspectionSchema = z.strictObject({
  resources: z
    .array(requestedSchemaResourceSchema)
    .min(1)
    .max(16)
    .refine((r) => new Set(r.map((v) => JSON.stringify(v))).size === r.length),
  offset: z.number().int().min(0).max(15),
  pageSize: z.number().int().min(1).max(4),
});
const columnSchema = z.strictObject({
  name: z.string().min(1).max(128),
  nativeType: z.string().min(1).max(128),
  ordinal: z.number().int().positive(),
  nullable: z.boolean().nullable(),
  size: z.number().int().min(0).nullable(),
  scale: z.number().int().min(0).nullable(),
});
export const constraintKeySchema = z.strictObject({
  name: z.string().min(1).max(128),
  columns: z.array(z.string().min(1).max(128)).min(1).max(32),
  status: z.enum(["enabled", "disabled", "unvalidated", "unknown"]),
});
export const constraintForeignSchema = constraintKeySchema.extend({
  target: schemaResourceSchema,
  targetColumns: z.array(z.string().min(1).max(128)).min(1).max(32),
});
export const sourceSchemaResultSchema = z.strictObject({
  contractVersion: z.literal(1),
  identity: observedSource,
  observedAt: z.iso.datetime({ offset: true }),
  resources: z
    .array(
      z.strictObject({
        resource: schemaResourceSchema,
        status: z.enum(["available", "not_found", "not_authorized", "unavailable"]),
        columns: z.array(columnSchema).max(1024),
        primaryKeys: z.array(constraintKeySchema).max(64),
        uniqueKeys: z.array(constraintKeySchema).max(64).optional(),
        foreignKeys: z.array(constraintForeignSchema).max(128),
        coverage: z.strictObject({
          columns: z.boolean(),
          primaryKeys: z.boolean(),
          foreignKeys: z.boolean(),
          constraintStatus: z.boolean(),
          uniqueKeys: z.boolean().optional(),
        }),
        limitations: z
          .array(
            z.enum([
              "metadata_unavailable",
              "constraint_status_unverified",
              "scoped_relationships",
            ]),
          )
          .max(3),
      }),
    )
    .max(4),
  metadataPage: z.strictObject({
    offset: z.number().int().min(0),
    pageSize: z.number().int().positive(),
    nextOffset: z.number().int().min(0).nullable(),
  }),
});
export type SchemaInspection = z.infer<typeof schemaInspectionSchema>;
export type SourceSchemaEvidence = z.infer<typeof sourceSchemaResultSchema>;

export const sourceSchemaParamsSchema = schemaInspectionSchema.extend({
  contractVersion: z.literal(1),
  database: z
    .string()
    .min(1)
    .max(500)
    .regex(/^[^;{}\r\n\0]+$/),
  client_token: z.string().min(1).max(8192),
  expectedSource: z.strictObject({ version: z.literal(1), ...sourceIdentity }),
});

export const expectedStructureSchema = z.strictObject({
  version: z.literal(1),
  resources: z
    .array(
      z.strictObject({
        resource: schemaResourceSchema,
        columns: z
          .array(columnSchema.omit({ ordinal: true }))
          .min(1)
          .max(1024),
        constraints: z
          .strictObject({
            primaryKeys: z.array(constraintKeySchema).max(64),
            uniqueKeys: z.array(constraintKeySchema).max(64),
            foreignKeys: z.array(constraintForeignSchema).max(128),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(16),
});
export type ExpectedStructure = z.infer<typeof expectedStructureSchema>;

const queryColumn = z.strictObject({
  name: z.string().min(1).max(256).regex(/\S/),
  ordinal: z.number().int().min(1).max(1024),
  odbc_type: z.number().int().optional(),
  type_system: z.enum(["odbc_fast", "odbc"]).optional(),
  native_type: z.string().min(1).max(256).regex(/\S/).optional(),
  nullable: z.boolean().optional(),
  size: z.number().int().nonnegative().optional(),
  precision: z.number().int().nonnegative().optional(),
  scale: z.number().int().nonnegative().optional(),
});

// Legacy agents may only report names. Never infer ordinals or types from rows.
export const legacyColumnMetadata = z
  .array(queryColumn.partial({ ordinal: true }).strip())
  .max(1024);

export const describeQueryContract = {
  params: sourceSchemaParamsSchema
    .pick({ contractVersion: true, database: true, client_token: true })
    .extend({
      sql: z
        .string()
        .refine((sql) => Buffer.byteLength(sql) <= 1024 * 1024 && isSingleSelect(sql)),
      params: z.record(z.string(), z.unknown()).optional(),
      expectedSource: sourceSchemaParamsSchema.shape.expectedSource.optional(),
      expectedStructure: expectedStructureSchema.optional(),
    })
    .refine(
      (value) =>
        !!value.database.trim() &&
        !!value.client_token.trim() &&
        (!value.expectedStructure || !!value.expectedSource),
    ),
  result: z.strictObject({
    contractVersion: z.literal(1),
    column_metadata: z
      .array(queryColumn)
      .min(1)
      .max(1024)
      .refine((columns) =>
        columns.every(
          (column, index) =>
            column.ordinal === index + 1 &&
            (column.odbc_type === undefined) === (column.type_system === undefined),
        ),
      ),
  }),
};
