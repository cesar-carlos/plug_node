import { describe, expect, it } from "vitest";

import sharp from "sharp";

import {
  generateBarcode,
  normalizeBarcodeFileName,
  readBarcode,
  resolveBarcodeRenderHardLimits,
  resolveBarcodeRenderInput,
} from "../../packages/n8n-nodes-plug-database/generated/shared/tools/barcode";
import { readGrayscalePixels } from "../../packages/n8n-nodes-plug-database/generated/shared/tools/image";

describe("Plug tools barcode helpers", () => {
  it("should decode a generated PNG using its original dimensions", async () => {
    const { buffer } = await generateBarcode(
      resolveBarcodeRenderInput({
        text: "plug-qr",
        barcodeType: "qrcode",
        outputFormat: "png",
        renderOptions: { backgroundColor: "FFFFFF" },
      }),
    );
    const { width, height } = await sharp(buffer).metadata();
    await expect(readBarcode(buffer)).resolves.toMatchObject({
      text: "plug-qr",
      width,
      height,
      attempt: "0deg",
    });
  });

  it("should rotate grayscale pixels and apply the barcode threshold", async () => {
    const input = await sharp(Buffer.from([40, 210]), {
      raw: { width: 2, height: 1, channels: 1 },
    })
      .png()
      .toBuffer();
    await expect(readGrayscalePixels(input, 90, 128)).resolves.toEqual({
      data: Buffer.from([0, 255]),
      width: 1,
      height: 2,
    });
  });

  it("should report original image dimensions after all decoding attempts fail", async () => {
    const blank = await sharp({
      create: { width: 64, height: 48, channels: 3, background: "white" },
    })
      .png()
      .toBuffer();
    await expect(readBarcode(blank)).rejects.toMatchObject({
      message: "Failed to read barcode or QR code",
      details: { width: 64, height: 48, attempts: 5 },
    });
  });

  it("normalizes file names for the selected output format", () => {
    expect(normalizeBarcodeFileName("barcode", "svg")).toBe("barcode.svg");
    expect(normalizeBarcodeFileName("barcode.png", "svg")).toBe("barcode.png.svg");
    expect(normalizeBarcodeFileName("", "png")).toBe("barcode.png");
  });

  it("resolves QR error correction and hard caps user-controlled limits", () => {
    expect(
      resolveBarcodeRenderInput({
        text: "https://example.com",
        barcodeType: "qrcode",
        outputFormat: "png",
        renderOptions: {
          qrErrorCorrection: "h",
          maxTextSizeBytes: 100,
          maxOutputSizeBytes: 1000,
        },
        hardLimits: {
          maxTextSizeBytes: 100,
          maxOutputSizeBytes: 1000,
        },
      }),
    ).toMatchObject({
      qrErrorCorrection: "H",
      maxOutputSizeBytes: 1000,
    });

    expect(() =>
      resolveBarcodeRenderInput({
        text: "payload",
        barcodeType: "qrcode",
        outputFormat: "png",
        renderOptions: {
          maxTextSizeBytes: 101,
        },
        hardLimits: {
          maxTextSizeBytes: 100,
          maxOutputSizeBytes: 1000,
        },
      }),
    ).toThrow("Max Text Size Bytes must be less than or equal to 100 bytes");
    expect(() =>
      resolveBarcodeRenderInput({
        text: "payload",
        barcodeType: "qrcode",
        outputFormat: "png",
        renderOptions: {
          qrErrorCorrection: "X",
        },
      }),
    ).toThrow("QR Error Correction must be L, M, Q, or H");
  });

  it("allows deployment-specific hard caps through environment variables", () => {
    expect(
      resolveBarcodeRenderHardLimits({
        PLUG_TOOLS_MAX_BARCODE_TEXT_SIZE_BYTES: "123",
        PLUG_TOOLS_MAX_BARCODE_OUTPUT_SIZE_BYTES: "456",
      }),
    ).toEqual({
      maxTextSizeBytes: 123,
      maxOutputSizeBytes: 456,
    });
  });
});
