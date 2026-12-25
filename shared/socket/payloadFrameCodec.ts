import { getValidatedSocketPayload } from "./validatedSocketPayload";
import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import {
  gunzip as gunzipCallback,
  gunzipSync,
  gzip as gzipCallback,
  gzipSync,
} from "node:zlib";

import type {
  DecodedPayloadFrame,
  PayloadFrameEnvelope,
  PayloadFrameSigningOptions,
} from "../contracts/payload-frame";
import type { PayloadFrameCompression } from "../contracts/api";
import { PlugValidationError } from "../contracts/errors";
import { isRecord, stringifyJson } from "../utils/json";

const compressionThresholdBytes = 4096;
const minAutoGzipSavingsBytes = 64;
const maxGzipInputBytes = 512 * 1024;
const maxCompressedBytes = 10 * 1024 * 1024;
const maxDecodedBytes = 10 * 1024 * 1024;
const maxInflationRatio = 10;
const asyncGzipThresholdBytes = 4 * 1024;
const asyncGunzipThresholdBytes = 1;
const signatureAlgorithm = "hmac-sha256";
// Nine isolated comparisons passed performance, memory and wire-size gates.
const gzipOptions = { level: 3 };
const gzipAsync = (input: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    gzipCallback(input, gzipOptions, (error, compressed) => {
      if (error) reject(error);
      else resolve(compressed);
    });
  });
const allowedRootKeys = new Set([
  "schemaVersion",
  "enc",
  "cmp",
  "contentType",
  "originalSize",
  "compressedSize",
  "payload",
  "traceId",
  "requestId",
  "signature",
]);
const allowedSignatureKeys = new Set(["alg", "value", "key_id"]);

const payloadToBuffer = (payload: PayloadFrameEnvelope["payload"]): Buffer => {
  if (typeof payload === "string") {
    assertPayloadSizeLimits(Buffer.byteLength(payload, "base64"), 0);
    return Buffer.from(payload, "base64");
  }

  if (Buffer.isBuffer(payload)) {
    return payload;
  }

  if (payload instanceof Uint8Array) {
    return Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  }

  if (Array.isArray(payload)) {
    const length = payload.length;
    assertPayloadSizeLimits(length, 0);
    const buffer = Buffer.allocUnsafe(length);
    for (let index = 0; index < length; index += 1) {
      const value = payload[index];
      if (!Number.isInteger(value) || value < 0 || value > 255) {
        throw new PlugValidationError(
          "PayloadFrame payload array must contain byte values",
        );
      }
      buffer[index] = value;
    }
    return buffer;
  }

  throw new PlugValidationError("PayloadFrame payload must be binary or base64");
};

const assertValidFrameShape = (value: unknown): PayloadFrameEnvelope => {
  if (!isRecord(value)) {
    throw new PlugValidationError("PayloadFrame must be an object");
  }

  const frame = value as Partial<PayloadFrameEnvelope>;
  for (const key of Object.keys(frame)) {
    if (!allowedRootKeys.has(key)) {
      throw new PlugValidationError("PayloadFrame contains unsupported fields");
    }
  }

  if (frame.schemaVersion !== "1.0") {
    throw new PlugValidationError("PayloadFrame schemaVersion must be 1.0");
  }
  if (frame.enc !== "json") {
    throw new PlugValidationError("PayloadFrame enc must be json");
  }
  if (frame.cmp !== "none" && frame.cmp !== "gzip") {
    throw new PlugValidationError("PayloadFrame cmp must be none or gzip");
  }
  if (frame.contentType !== "application/json") {
    throw new PlugValidationError("PayloadFrame contentType must be application/json");
  }
  if (
    typeof frame.originalSize !== "number" ||
    !Number.isInteger(frame.originalSize) ||
    frame.originalSize < 0
  ) {
    throw new PlugValidationError(
      "PayloadFrame originalSize must be a non-negative integer",
    );
  }
  if (
    typeof frame.compressedSize !== "number" ||
    !Number.isInteger(frame.compressedSize) ||
    frame.compressedSize < 0
  ) {
    throw new PlugValidationError(
      "PayloadFrame compressedSize must be a non-negative integer",
    );
  }
  if (!("payload" in frame)) {
    throw new PlugValidationError("PayloadFrame payload is required");
  }
  if (frame.traceId !== undefined && typeof frame.traceId !== "string") {
    throw new PlugValidationError("PayloadFrame traceId must be a string");
  }
  if (
    frame.requestId !== undefined &&
    frame.requestId !== null &&
    typeof frame.requestId !== "string"
  ) {
    throw new PlugValidationError("PayloadFrame requestId must be a string or null");
  }
  if (frame.signature !== undefined) {
    if (!isRecord(frame.signature)) {
      throw new PlugValidationError("PayloadFrame signature must be an object");
    }
    const signature = frame.signature as Record<string, unknown>;
    for (const key of Object.keys(signature)) {
      if (!allowedSignatureKeys.has(key)) {
        throw new PlugValidationError(
          "PayloadFrame signature contains unsupported fields",
        );
      }
    }
    if (signature.alg !== signatureAlgorithm) {
      throw new PlugValidationError("PayloadFrame signature alg must be hmac-sha256");
    }
    if (typeof signature.value !== "string" || signature.value.trim() === "") {
      throw new PlugValidationError("PayloadFrame signature value is required");
    }
    if (signature.key_id !== undefined && typeof signature.key_id !== "string") {
      throw new PlugValidationError("PayloadFrame signature key_id must be a string");
    }
  }

  return frame as PayloadFrameEnvelope;
};

const normalizeSigningKey = (
  options?: PayloadFrameSigningOptions,
): string | undefined => {
  const key = options?.key;
  return typeof key === "string" && key.trim() !== "" ? key : undefined;
};

const resolveVerificationKeys = (
  signing: PayloadFrameSigningOptions | undefined,
): Array<{ readonly key: string; readonly keyId?: string }> => {
  const keys: Array<{ readonly key: string; readonly keyId?: string }> = [];
  const primaryKey = normalizeSigningKey(signing);
  if (primaryKey) {
    keys.push({
      key: primaryKey,
      ...(signing?.keyId?.trim() ? { keyId: signing.keyId.trim() } : {}),
    });
  }

  for (const entry of signing?.previousKeys ?? []) {
    const key = entry.key.trim();
    if (key === "") {
      continue;
    }

    keys.push({
      key,
      ...(entry.keyId?.trim() ? { keyId: entry.keyId.trim() } : {}),
    });
  }

  return keys;
};

const signaturesMatch = (provided: Buffer, expected: Buffer): boolean =>
  provided.length === expected.length && timingSafeEqual(provided, expected);

const signaturePrefix = (frame: PayloadFrameEnvelope): string =>
  JSON.stringify({
    schemaVersion: frame.schemaVersion,
    enc: frame.enc,
    cmp: frame.cmp,
    contentType: frame.contentType,
    originalSize: frame.originalSize,
    compressedSize: frame.compressedSize,
    traceId: frame.traceId ?? null,
    requestId: frame.requestId ?? null,
  }) + "\0";

const signFrame = (
  frame: PayloadFrameEnvelope,
  binaryPayload: Buffer,
  signing: PayloadFrameSigningOptions | undefined,
): PayloadFrameEnvelope => {
  const key = normalizeSigningKey(signing);
  if (!key) {
    return frame;
  }

  const value = createHmac("sha256", key)
    .update(signaturePrefix(frame), "utf8")
    .update(binaryPayload)
    .digest("base64");

  return {
    ...frame,
    signature: {
      alg: signatureAlgorithm,
      value,
      ...(signing?.keyId && signing.keyId.trim() !== ""
        ? { key_id: signing.keyId.trim() }
        : {}),
    },
  };
};

const shouldEvaluateCompression = (
  originalLength: number,
  preference: PayloadFrameCompression,
): boolean =>
  preference === "always"
    ? originalLength >= 1
    : originalLength >= compressionThresholdBytes;

const shouldUseCompressedPayload = (
  originalLength: number,
  compressedLength: number,
  preference: PayloadFrameCompression,
): boolean =>
  originalLength / compressedLength <= maxInflationRatio &&
  (preference === "always" ||
    originalLength - compressedLength >= minAutoGzipSavingsBytes);

const assertPayloadSizeLimits = (payloadLength: number, originalLength: number): void => {
  if (payloadLength > maxCompressedBytes) {
    throw new PlugValidationError("PayloadFrame exceeds the 10 MiB compressed limit");
  }

  if (originalLength > maxDecodedBytes) {
    throw new PlugValidationError("PayloadFrame exceeds the 10 MiB decoded limit");
  }
};

const assertDecodedMetadataLimits = (
  frame: PayloadFrameEnvelope,
  compressedLength: number,
): void => {
  if (frame.originalSize > maxDecodedBytes) {
    throw new PlugValidationError("PayloadFrame exceeds the 10 MiB decoded limit");
  }

  if (
    frame.cmp === "gzip" &&
    compressedLength > 0 &&
    frame.originalSize / compressedLength > maxInflationRatio
  ) {
    throw new PlugValidationError(
      "PayloadFrame exceeded the allowed gzip inflation ratio",
    );
  }
};

const gunzipWithLimitSync = (compressedBytes: Buffer, originalSize: number): Buffer => {
  try {
    return gunzipSync(compressedBytes, {
      maxOutputLength: Math.max(
        1,
        Math.min(
          originalSize,
          maxDecodedBytes,
          compressedBytes.length * maxInflationRatio,
        ),
      ),
    });
  } catch (error: unknown) {
    if (
      isRecord(error) &&
      (error.code === "ERR_BUFFER_TOO_LARGE" ||
        String(error.message ?? "").includes("maxOutputLength"))
    ) {
      throw new PlugValidationError(
        "PayloadFrame exceeds the declared or allowed decoded limit (10 MiB maximum)",
      );
    }

    throw error;
  }
};

const gunzipWithLimitAsync = async (
  compressedBytes: Buffer,
  originalSize: number,
): Promise<Buffer> =>
  new Promise<Buffer>((resolve, reject) => {
    gunzipCallback(
      compressedBytes,
      {
        maxOutputLength: Math.max(
          1,
          Math.min(
            originalSize,
            maxDecodedBytes,
            compressedBytes.length * maxInflationRatio,
          ),
        ),
      },
      (error, result) => {
        if (error) {
          if (
            isRecord(error) &&
            (error.code === "ERR_BUFFER_TOO_LARGE" ||
              String(error.message ?? "").includes("maxOutputLength"))
          ) {
            reject(
              new PlugValidationError(
                "PayloadFrame exceeds the declared or allowed decoded limit (10 MiB maximum)",
              ),
            );
            return;
          }

          reject(error);
          return;
        }

        resolve(result);
      },
    );
  });

const buildFrame = (
  payload: Buffer,
  originalLength: number,
  cmp: PayloadFrameEnvelope["cmp"],
  options?: {
    readonly requestId?: string;
    readonly traceId?: string;
    readonly omitTraceId?: boolean;
    readonly signing?: PayloadFrameSigningOptions;
  },
): PayloadFrameEnvelope => {
  const traceFields =
    options?.traceId !== undefined
      ? { traceId: options.traceId }
      : options?.omitTraceId === true
        ? {}
        : { traceId: randomUUID() };

  const frame: PayloadFrameEnvelope = {
    schemaVersion: "1.0",
    enc: "json",
    cmp,
    contentType: "application/json",
    originalSize: originalLength,
    compressedSize: payload.length,
    payload,
    requestId: options?.requestId,
    ...traceFields,
  };

  return signFrame(frame, payload, options?.signing);
};

const preparePayloadSync = (
  original: Buffer,
  preference: PayloadFrameCompression,
): {
  readonly cmp: PayloadFrameEnvelope["cmp"];
  readonly payload: Buffer;
} => {
  if (
    shouldEvaluateCompression(original.length, preference) &&
    preference !== "none" &&
    original.length <= maxGzipInputBytes
  ) {
    const gzip = gzipSync(original, gzipOptions);
    if (shouldUseCompressedPayload(original.length, gzip.length, preference)) {
      return { cmp: "gzip", payload: gzip };
    }
  }

  return { cmp: "none", payload: original };
};

const preparePayloadAsync = async (
  original: Buffer,
  preference: PayloadFrameCompression,
): Promise<{
  readonly cmp: PayloadFrameEnvelope["cmp"];
  readonly payload: Buffer;
}> => {
  if (
    shouldEvaluateCompression(original.length, preference) &&
    preference !== "none" &&
    original.length <= maxGzipInputBytes
  ) {
    const gzip =
      original.length >= asyncGzipThresholdBytes
        ? await gzipAsync(original)
        : gzipSync(original, gzipOptions);
    if (shouldUseCompressedPayload(original.length, gzip.length, preference)) {
      return { cmp: "gzip", payload: gzip };
    }
  }

  return { cmp: "none", payload: original };
};

const parseDecodedPayload = <TData>(decodedBytes: Buffer): TData => {
  try {
    // Node >=24 accepts Buffer in JSON.parse, avoiding an intermediate utf8 string.
    return JSON.parse(decodedBytes as unknown as string) as TData;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Invalid JSON payload";
    throw new PlugValidationError("PayloadFrame contains invalid JSON", {
      technicalMessage: message,
    });
  }
};

const validateDecodedPayload = (
  frame: PayloadFrameEnvelope,
  compressedBytes: Buffer,
  decodedBytes: Buffer,
  validateSignature:
    | ((input: {
        readonly frame: PayloadFrameEnvelope;
        readonly compressedBytes: Buffer;
        readonly decodedBytes: Buffer;
      }) => void)
    | undefined,
): void => {
  if (decodedBytes.length !== frame.originalSize) {
    throw new PlugValidationError(
      "PayloadFrame originalSize does not match decoded payload length",
    );
  }

  if (decodedBytes.length > maxDecodedBytes) {
    throw new PlugValidationError(
      "PayloadFrame exceeds the declared or allowed decoded limit (10 MiB maximum)",
    );
  }

  if (
    frame.cmp === "gzip" &&
    compressedBytes.length > 0 &&
    decodedBytes.length / compressedBytes.length > maxInflationRatio
  ) {
    throw new PlugValidationError(
      "PayloadFrame exceeded the allowed gzip inflation ratio",
    );
  }

  validateSignature?.({
    frame,
    compressedBytes,
    decodedBytes,
  });
};

const parseFrameForDecode = (
  value: unknown,
  signing: PayloadFrameSigningOptions | undefined,
): {
  readonly frame: PayloadFrameEnvelope;
  readonly compressedBytes: Buffer;
} => {
  const frame = assertValidFrameShape(value);
  assertPayloadSizeLimits(frame.compressedSize, frame.originalSize);
  const compressedBytes = payloadToBuffer(frame.payload);

  if (compressedBytes.length !== frame.compressedSize) {
    throw new PlugValidationError(
      "PayloadFrame compressedSize does not match payload length",
    );
  }

  if (compressedBytes.length > maxCompressedBytes) {
    throw new PlugValidationError("PayloadFrame exceeds the 10 MiB compressed limit");
  }

  verifyFrameSignature(frame, compressedBytes, signing);
  assertDecodedMetadataLimits(frame, compressedBytes.length);

  return { frame, compressedBytes };
};

const verifyFrameSignature = (
  frame: PayloadFrameEnvelope,
  binaryPayload: Buffer,
  signing: PayloadFrameSigningOptions | undefined,
): void => {
  if (frame.signature === undefined) {
    if (signing?.requireSignature === true) {
      throw new PlugValidationError("PayloadFrame signature is required");
    }
    return;
  }

  const verificationKeys = resolveVerificationKeys(signing);
  if (verificationKeys.length === 0) {
    throw new PlugValidationError(
      "PayloadFrame signature is present but no signing key is configured",
    );
  }

  const frameKeyId = frame.signature.key_id?.trim();
  const requiresKeyId =
    verificationKeys.some((entry) => entry.keyId !== undefined && entry.keyId !== "") ||
    signing?.keyId !== undefined;

  if (requiresKeyId && (frameKeyId === undefined || frameKeyId === "")) {
    throw new PlugValidationError("PayloadFrame signature key_id is required");
  }

  const candidateKeys =
    frameKeyId !== undefined && frameKeyId !== ""
      ? verificationKeys.filter((entry) => !entry.keyId || entry.keyId === frameKeyId)
      : verificationKeys;

  if (candidateKeys.length === 0) {
    throw new PlugValidationError("PayloadFrame signature key_id mismatch");
  }

  const provided = frame.signature.value.trim();
  if (provided === "") {
    throw new PlugValidationError("PayloadFrame signature value is required");
  }

  const providedDigest = Buffer.from(provided, "base64");
  const prefix = signaturePrefix(frame);
  for (const entry of candidateKeys) {
    const expectedDigest = createHmac("sha256", entry.key)
      .update(prefix, "utf8")
      .update(binaryPayload)
      .digest();
    if (signaturesMatch(providedDigest, expectedDigest)) {
      return;
    }
  }

  throw new PlugValidationError("PayloadFrame signature verification failed");
};

export const encodePayloadFrame = (
  data: unknown,
  options?: Parameters<typeof encodeJsonPayloadFrame>[1],
): PayloadFrameEnvelope => encodeJsonPayloadFrame(stringifyJson(data), options);

export const encodeJsonPayloadFrame = (
  json: string,
  options?: {
    readonly requestId?: string;
    readonly traceId?: string;
    readonly omitTraceId?: boolean;
    readonly compression?: PayloadFrameCompression;
    readonly signing?: PayloadFrameSigningOptions;
  },
): PayloadFrameEnvelope => {
  const original = Buffer.from(json, "utf8");
  const preference = options?.compression ?? "default";
  const { cmp, payload } = preparePayloadSync(original, preference);
  assertPayloadSizeLimits(payload.length, original.length);

  return buildFrame(payload, original.length, cmp, options);
};

export const encodePayloadFrameAsync = async (
  data: unknown,
  options?: {
    readonly requestId?: string;
    readonly traceId?: string;
    readonly omitTraceId?: boolean;
    readonly compression?: PayloadFrameCompression;
    readonly signing?: PayloadFrameSigningOptions;
  },
): Promise<PayloadFrameEnvelope> => {
  const json = stringifyJson(data);
  const original = Buffer.from(json, "utf8");
  const preference = options?.compression ?? "default";
  const { cmp, payload } = await preparePayloadAsync(original, preference);
  assertPayloadSizeLimits(payload.length, original.length);

  return buildFrame(payload, original.length, cmp, options);
};

export const decodePayloadFrame = <TData = unknown>(
  value: unknown,
  options?: {
    readonly validateSignature?: (input: {
      readonly frame: PayloadFrameEnvelope;
      readonly compressedBytes: Buffer;
      readonly decodedBytes: Buffer;
    }) => void;
    readonly signing?: PayloadFrameSigningOptions;
  },
): DecodedPayloadFrame<TData> => {
  const cached = options?.validateSignature
    ? undefined
    : getValidatedSocketPayload<TData>(value, options?.signing);
  if (cached) return cached;
  const { frame, compressedBytes } = parseFrameForDecode(value, options?.signing);

  const decodedBytes =
    frame.cmp === "gzip"
      ? gunzipWithLimitSync(compressedBytes, frame.originalSize)
      : compressedBytes;

  validateDecodedPayload(
    frame,
    compressedBytes,
    decodedBytes,
    options?.validateSignature,
  );

  return { frame, bytes: decodedBytes, data: parseDecodedPayload<TData>(decodedBytes) };
};

export const decodePayloadFrameAsync = async <TData = unknown>(
  value: unknown,
  options?: {
    readonly validateSignature?: (input: {
      readonly frame: PayloadFrameEnvelope;
      readonly compressedBytes: Buffer;
      readonly decodedBytes: Buffer;
    }) => void;
    readonly signing?: PayloadFrameSigningOptions;
  },
): Promise<DecodedPayloadFrame<TData>> => {
  const cached = options?.validateSignature
    ? undefined
    : getValidatedSocketPayload<TData>(value, options?.signing);
  if (cached) return cached;
  const { frame, compressedBytes } = parseFrameForDecode(value, options?.signing);

  const decodedBytes =
    frame.cmp === "gzip"
      ? compressedBytes.length >= asyncGunzipThresholdBytes
        ? await gunzipWithLimitAsync(compressedBytes, frame.originalSize)
        : gunzipWithLimitSync(compressedBytes, frame.originalSize)
      : compressedBytes;

  validateDecodedPayload(
    frame,
    compressedBytes,
    decodedBytes,
    options?.validateSignature,
  );

  return { frame, bytes: decodedBytes, data: parseDecodedPayload<TData>(decodedBytes) };
};
