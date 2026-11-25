// Run with `npm test` (vitest). The door QR decoder must work with no
// BarcodeDetector anywhere in sight: this file runs in node, where the
// platform API does not exist at all, exactly like iPhone Chrome.
import { describe, expect, test } from "vitest";
import QRCode from "qrcode";
import {
  decodeQrImageData,
  getBarcodeDetector,
  hasBarcodeDetector,
} from "./qr-scan";
import { ticketCodeFromQr, ticketQrPayload } from "./components";

/** Render QR modules to RGBA pixels the way a camera frame would look:
    white background, black modules, a 4-module quiet zone, each module
    several pixels wide. */
function qrPixels(code: string, scale = 4) {
  const qr = QRCode.create(ticketQrPayload(code), {
    errorCorrectionLevel: "M",
  });
  const modules = qr.modules;
  const quiet = 4;
  const total = modules.size + quiet * 2;
  const width = total * scale;
  const height = total * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 255;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (!modules.data[y * modules.size + x]) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = (x + quiet) * scale + dx;
          const py = (y + quiet) * scale + dy;
          const at = (py * width + px) * 4;
          data[at] = 0;
          data[at + 1] = 0;
          data[at + 2] = 0;
        }
      }
    }
  }
  return { data, width, height };
}

describe("door QR scan without BarcodeDetector", () => {
  test("no platform detector exists in this environment", () => {
    expect(hasBarcodeDetector()).toBe(false);
    expect(getBarcodeDetector()).toBeNull();
  });

  test("decodes a real ticket QR back to the bare code", () => {
    const { data, width, height } = qrPixels("DL-1234");
    const raw = decodeQrImageData(data, width, height);
    expect(raw).toBe("DOORLIST:TICKET:DL-1234");
    expect(ticketCodeFromQr(raw!)).toBe("DL-1234");
  });

  test("decodes a longer ticket code too", () => {
    const { data, width, height } = qrPixels("DL-987654");
    expect(decodeQrImageData(data, width, height)).toBe(
      "DOORLIST:TICKET:DL-987654",
    );
  });

  test("a blank frame decodes to nothing", () => {
    const width = 132;
    const height = 132;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    expect(decodeQrImageData(data, width, height)).toBeNull();
  });

  test("the door scan in App.tsx uses the jsQR fallback, not a BarcodeDetector-only gate", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(
      new URL("./App.tsx", import.meta.url),
      "utf-8",
    );
    expect(src).toContain("decodeQrImageData(frame.data");
    expect(src).toContain("getBarcodeDetector()");
    expect(src).not.toContain("if (!BD || !navigator.mediaDevices");
  });
});
