import { z } from "zod4";
import {
  actionIoBlockSchema,
  actionIoCloseInputParamsSchema,
  ACTION_IO_BLOCK_BYTES,
  ACTION_IO_PAGE_BYTES,
} from "./params";

const executionId = actionIoCloseInputParamsSchema.shape.execution_id;
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const identity = z.string().min(1);
const stdinState = z.enum(["pending", "open", "closing", "closed", "failed"]);

const outputStream = z
  .object({
    captured: z.boolean(),
    text: z.string().optional(),
    truncated: z.boolean(),
    utf8_total_bytes: z.number().int().min(0),
    offset: z.number().int().min(0),
    next_offset: z.number().int().min(0),
    response_truncated: z.boolean(),
  })
  .strict();

// Mirrors the canonical agent action result schemas; I/O selection is enforced by the response guard.
export const actionExecutionResultSchema = z
  .object({
    execution_id: executionId,
    action_id: z.string().min(1),
    action_type: z.enum([
      "commandLine",
      "executable",
      "script",
      "jar",
      "email",
      "comObject",
      "developer",
    ]),
    status: z.enum([
      "queued",
      "running",
      "succeeded",
      "failed",
      "skipped",
      "cancelled",
      "killed",
      "timedOut",
      "interrupted",
      "unknown",
    ]),
    source: z.enum(["localUi", "scheduler", "remoteHub", "appLifecycle"]),
    requested_at: z.string().datetime({ offset: true }),
    idempotency_key: z.string().min(1).optional(),
    requested_by: z.string().min(1).optional(),
    trace_id: z.string().min(1).optional(),
    runtime_instance_id: z.string().min(1).optional(),
    runtime_session_id: z.string().min(1).optional(),
    trigger: z
      .object({
        trigger_id: z.string().min(1).optional(),
        trigger_type: z
          .enum([
            "manual",
            "remote",
            "once",
            "interval",
            "daily",
            "weekly",
            "monthly",
            "appStart",
            "appClose",
            "actionSucceeded",
            "actionFailed",
          ])
          .optional(),
        scheduled_at: z.string().datetime({ offset: true }).optional(),
        triggered_at: z.string().datetime({ offset: true }).optional(),
      })
      .strict()
      .optional(),
    timestamps: z
      .object({
        queue_started_at: z.string().datetime({ offset: true }).optional(),
        process_started_at: z.string().datetime({ offset: true }).optional(),
        finished_at: z.string().datetime({ offset: true }).optional(),
        timeout_at: z.string().datetime({ offset: true }).optional(),
      })
      .strict(),
    process: z
      .object({
        pid: z.number().int().min(0).optional(),
        exit_code: z.number().int().optional(),
        executable: z.string().min(1).optional(),
        argument_count: z.number().int().min(0).optional(),
        command_preview: z.string().min(1).optional(),
      })
      .strict(),
    output: z
      .object({
        stdout: outputStream,
        stderr: outputStream,
      })
      .strict(),
    flags: z
      .object({
        terminal: z.boolean(),
        skipped: z.boolean(),
        timed_out: z.boolean(),
        cancelled: z.boolean(),
        killed: z.boolean(),
        redaction_applied: z.boolean(),
      })
      .strict(),
    context_hash: z.string().min(1).optional(),
    definition_snapshot_hash: z.string().min(1).optional(),
    failure: z
      .object({
        code: z.string().min(1).optional(),
        phase: z.string().min(1).optional(),
        corrective_action: z
          .enum([
            "review_path",
            "review_runner",
            "review_exit_code",
            "review_queue",
            "review_timeout",
            "retry_kill",
            "review_definition_validation",
            "review_preflight",
            "review_start_process",
            "review_runtime",
          ])
          .optional(),
        message: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    io: z
      .object({
        version: z.literal(1),
        mode: z.literal("faithful"),
        process_state: z.enum(["queued", "starting", "running", "finished", "unknown"]),
        stdin_state: stdinState,
        capture_state: z.enum([
          "capturing",
          "draining",
          "complete",
          "incomplete",
          "expired",
        ]),
        output_expired: z.boolean(),
        initial_message_id: z.literal("system:initial").optional(),
        close_message_id: z.literal("system:close").optional(),
        next_input_sequence: z.number().int().min(0),
      })
      .strict()
      .optional(),
  })
  .strict();
export const actionValidateRunResultSchema = z
  .object({
    valid: z.literal(true),
    action_id: z.string().min(1),
    action_type: z.string().min(1),
    definition_snapshot_hash: z.string().optional(),
    would_replay_existing_execution: z.boolean(),
    existing_execution_id: z.string().min(1).optional(),
  })
  .strict();
export const actionCancelResultSchema = z
  .object({
    cancelled: z.boolean(),
    execution_id: executionId,
    status: actionExecutionResultSchema.shape.status.exclude(["skipped"]),
    reason: z.enum(["cancelled", "killed", "cancel_requested"]),
    execution: actionExecutionResultSchema,
  })
  .strict();

// Input receipts echo the message identity, never the credential or context fields.
export const actionInputReceiptSchema: z.ZodType = actionIoCloseInputParamsSchema
  .pick({ execution_id: true, message_id: true, sequence: true })
  .extend({
    state: z.enum(["accepted", "writing", "written", "failed", "unknown"]),
    confirmed_bytes: integer.max(ACTION_IO_BLOCK_BYTES).nullable(),
    next_input_sequence: integer,
    stdin_state: stdinState,
  })
  .strict()
  .refine((value) => value.state !== "written" || value.confirmed_bytes !== null, {
    message: "Written input requires confirmed byte progress",
  });
const failure = z
  .object({
    code: identity,
    phase: identity,
    origin: identity,
    diagnostic_id: identity,
    effects_possible: z.boolean(),
    retryable: z.literal(false),
    recovery: identity,
    confirmed_bytes: integer.nullable().optional(),
  })
  .strict();
const event = z.discriminatedUnion("type", [
  z
    .object({
      sequence: integer.min(1),
      type: z.literal("output"),
      stream: z.enum(["stdout", "stderr"]),
      offset: integer,
      data_base64: actionIoBlockSchema,
    })
    .strict(),
  z
    .object({
      sequence: integer.min(1),
      type: z.literal("process_exited"),
      exit_code: z.number().int().nullable(),
    })
    .strict(),
  z
    .object({
      sequence: integer.min(1),
      type: z.literal("completed"),
      output_complete: z.boolean(),
      failure: failure.optional(),
    })
    .strict(),
]);
export const actionIoPageSchema: z.ZodType = z
  .object({
    execution_id: executionId,
    events: z.array(event).max(256),
    next_sequence: integer,
    terminal: z.boolean(),
    output_complete: z.boolean(),
  })
  .strict()
  .superRefine((value, ctx) => {
    let bytes = 0;
    let previous = 0;
    const offsets = new Map<"stdout" | "stderr", number>();
    for (const item of value.events) {
      if (item.sequence <= previous)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Non-increasing event sequence",
        });
      previous = item.sequence;
      if (item.type === "output") {
        const length = Buffer.byteLength(item.data_base64, "base64");
        const expectedOffset = offsets.get(item.stream);
        const end = item.offset + length;
        if (
          (expectedOffset !== undefined && item.offset !== expectedOffset) ||
          !Number.isSafeInteger(end)
        )
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Invalid stream byte offsets",
          });
        offsets.set(item.stream, end);
        bytes += length;
      }
    }
    if (
      bytes > ACTION_IO_PAGE_BYTES ||
      (value.events.length > 0 && value.next_sequence !== previous)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid page byte limit or cursor",
      });
    }
  });
export const actionFindResultSchema: z.ZodType = z.discriminatedUnion("found", [
  z.object({ found: z.literal(true), execution_id: executionId }).strict(),
  z
    .object({
      found: z.literal(false),
      execution_id: z.null(),
      reason: z.literal("not_found_in_retention_window"),
    })
    .strict(),
]);

export const actionListResultSchema: z.ZodType = z.strictObject({
  actions: z
    .array(
      z.strictObject({
        action_id: z.string().min(1),
        name: z.string().min(1),
        trigger_ids: z.array(z.string().min(1)),
        io_eligible: z.boolean(),
        public_description: z.string().max(512).nullable(),
        stdin_description: z.string().max(512).nullable(),
        stdout_description: z.string().max(512).nullable(),
        stderr_description: z.string().max(512).nullable(),
      }),
    )
    .max(50),
  next_cursor: z.string().min(1).max(128).nullable(),
});
