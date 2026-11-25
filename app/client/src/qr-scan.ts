/** Door QR decoding for the Organiser door scan.
 *
 * The fast path is the platform BarcodeDetector, but that API does
 * not exist on iPhone Chrome, iOS Safari or Firefox, so it cannot be
 * the only decoder: on those browsers the scan never started and the
 * door only ever showed "This browser cannot scan with the camera."
 * The fallback is jsQR, a pure-JS decoder with no platform API at
 * all: the app draws the video frame to a canvas and decodes the
 * pixels. Nothing here depends on BarcodeDetector existing; when it
 * is absent the jsQR path runs on its own. */

import jsQR from "jsqr";

export type BarcodeDetectorCtor = new (opts?: {
  formats?: string[];
}) => {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue?: string }[]>;
};

/** The platform detector when the browser offers one, else null. */
export function getBarcodeDetector(): BarcodeDetectorCtor | null {
  if (typeof window === "undefined") return null;
  const BD = (
    window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }
  ).BarcodeDetector;
  return BD ?? null;
}

/** True when the platform BarcodeDetector is available. The scan
    must not depend on this: false only means the jsQR path runs. */
export function hasBarcodeDetector(): boolean {
  return getBarcodeDetector() !== null;
}

/** Decode one video frame's pixels with jsQR. `data` is the RGBA
    pixel buffer of a canvas the video frame was drawn to (the same
    layout as ImageData.data). Returns the decoded text, or null
    when the frame holds no readable QR code. */
export function decodeQrImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return null;
  }
  try {
    const found = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
    return found ? found.data : null;
  } catch {
    return null;
  }
}
