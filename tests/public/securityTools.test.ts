import { describe, expect, it } from "vitest";

import { PlugValidationError } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/errors";
import {
  decodeJwtUnsafe,
  generateHash,
  hmacSign,
} from "../../packages/n8n-nodes-plug-database/generated/shared/tools/security";

describe("security tools", () => {
  describe("JWT Decode", () => {
    const encode = (text: string) => Buffer.from(text).toString("base64url");

    it("should inspect object fields without requiring or trusting a signature", () => {
      const payload = { name: "Olá 🌍", nested: { active: false }, exp: 1 };
      for (const signature of ["", "unchecked!"]) {
        expect(
          decodeJwtUnsafe(`e30=.${encode(JSON.stringify(payload))}.${signature}`),
        ).toEqual({
          header: {},
          payload,
        });
      }
    });

    it("should reject empty input and malformed protected headers", () => {
      expect(() => decodeJwtUnsafe("")).toThrow(PlugValidationError);
      for (const token of [
        "e30.e30",
        ".e30.",
        "!.e30.",
        "e30.e30..",
        `${encode("[]")}.e30.`,
      ]) {
        expect(() => decodeJwtUnsafe(token)).toThrow(
          new TypeError("Invalid Token or Protected Header formatting"),
        );
      }
    });

    it.each([
      ["e30....", "Only JWTs using Compact JWS serialization can be decoded"],
      ["e30..", "JWTs must contain a payload"],
      ["e30.e30!.", "Failed to base64url decode the payload"],
      ["e30.e30==.", "Failed to base64url decode the payload"],
      ["e30.e30+.", "Failed to base64url decode the payload"],
      [`e30.${encode("not-json")}.`, "Failed to parse the decoded payload as JSON"],
      [
        `e30.${Buffer.from([123, 34, 120, 34, 58, 34, 255, 34, 125]).toString("base64url")}.`,
        "Failed to parse the decoded payload as JSON",
      ],
      [`e30.${encode("[]")}.`, "Invalid JWT Claims Set"],
      [`e30.${encode("null")}.`, "Invalid JWT Claims Set"],
    ])("should preserve the decoding error for %s", (token, message) => {
      expect(() => decodeJwtUnsafe(token)).toThrow(
        expect.objectContaining({ name: "JWTInvalid", code: "ERR_JWT_INVALID", message }),
      );
    });
  });

  it("allows sha256 and sha512 digests", () => {
    expect(generateHash("plug", "sha256")).toBe(
      "0daf0c9ca37fec6e1d5a340073fb43a19c89c50c02827c9991295f89987c7c90",
    );
    expect(hmacSign("plug", "secret", "sha512")).toHaveLength(128);
  });

  it("rejects unsupported digest algorithms", () => {
    expect(() => generateHash("plug", "md5")).toThrow(PlugValidationError);
    expect(() => hmacSign("plug", "secret", "sha1")).toThrow(PlugValidationError);
  });
});
