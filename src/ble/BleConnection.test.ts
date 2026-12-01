import { decodeBase64, encodeBase64 } from "./BleConnection";
import { describe, expect, it } from "@jest/globals";

describe("BLE text payload encoding", () => {
  it("round-trips ASCII and Unicode text", () => {
    const samples = [
      "ping",
      "SAHA offline",
      "नमस्ते",
      "Hello 👋",
      "مرحبا",
    ];

    for (const sample of samples) {
      expect(decodeBase64(encodeBase64(sample))).toBe(sample);
    }
  });

  it("produces the same ASCII Base64 as the protocol", () => {
    expect(encodeBase64("ping")).toBe("cGluZw==");
  });
});
