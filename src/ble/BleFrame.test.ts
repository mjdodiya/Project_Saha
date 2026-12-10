import { describe, expect, test } from "@jest/globals";

import {
  BLE_FRAME_ASSEMBLY_TTL_MS,
  BLE_FRAME_HEADER_BYTES,
  BLE_FRAME_MAX_ASSEMBLIES_PER_PEER,
  BleFrameReassembler,
  decodeBleFrame,
  encodeBleFrame,
  fragmentBleMessage,
} from "./BleFrame";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

describe("BLE frame codec", () => {
  test("encodes and decodes a validated frame", () => {
    const encoded = encodeBleFrame({
      messageId: 42,
      fragmentIndex: 0,
      fragmentCount: 1,
      payload: encoder.encode("hello"),
    });

    expect(encoded.length).toBe(BLE_FRAME_HEADER_BYTES + 5);
    expect(decodeBleFrame(encoded)).toEqual({
      messageId: 42,
      fragmentIndex: 0,
      fragmentCount: 1,
      payload: encoder.encode("hello"),
    });
  });

  test("rejects invalid versions, reserved bytes, and declared lengths", () => {
    const frame = encodeBleFrame({
      messageId: 1,
      fragmentIndex: 0,
      fragmentCount: 1,
      payload: encoder.encode("a"),
    });
    const wrongVersion = frame.slice();
    wrongVersion[1] = 2;
    const reserved = frame.slice();
    reserved[10] = 1;
    const wrongLength = frame.slice();
    wrongLength[9] = 2;

    expect(() => decodeBleFrame(wrongVersion)).toThrow();
    expect(() => decodeBleFrame(reserved)).toThrow();
    expect(() => decodeBleFrame(wrongLength)).toThrow();
  });

  test("fragments and reassembles out-of-order bytes once", () => {
    const original = encoder.encode("a payload that deliberately spans several BLE frames");
    const frames = fragmentBleMessage(777, original, 10);
    const reassembler = new BleFrameReassembler();

    expect(reassembler.accept("peer-a", frames[2]!, 100)).toEqual({ status: "pending" });
    expect(reassembler.accept("peer-a", frames[0]!, 101)).toEqual({ status: "pending" });
    expect(reassembler.accept("peer-a", frames[0]!, 102)).toEqual({ status: "duplicate" });

    let result = reassembler.accept("peer-a", frames[1]!, 103);
    for (const frame of frames.slice(3)) {
      result = reassembler.accept("peer-a", frame, 104);
    }
    expect(result.status).toBe("complete");
    if (result.status === "complete") {
      expect(result.messageId).toBe(777);
      expect(decoder.decode(result.payload)).toBe(decoder.decode(original));
    }
  });

  test("isolates assemblies per peer and clears disconnected peers", () => {
    const frames = fragmentBleMessage(9, encoder.encode("four frames required"), 5);
    const reassembler = new BleFrameReassembler();
    reassembler.accept("peer-a", frames[0]!, 1);
    reassembler.accept("peer-b", frames[0]!, 1);
    reassembler.removePeer("peer-a");

    let result = reassembler.accept("peer-b", frames[1]!, 2);
    for (const frame of frames.slice(2)) {
      result = reassembler.accept("peer-b", frame, 3);
    }
    expect(result.status).toBe("complete");
  });

  test("expires incomplete assemblies and enforces per-peer assembly limits", () => {
    const reassembler = new BleFrameReassembler();
    for (let messageId = 0; messageId < BLE_FRAME_MAX_ASSEMBLIES_PER_PEER; messageId++) {
      const first = fragmentBleMessage(messageId, encoder.encode("two parts"), 5)[0]!;
      expect(reassembler.accept("peer-a", first, 1)).toEqual({ status: "pending" });
    }
    const overflow = fragmentBleMessage(99, encoder.encode("two parts"), 5)[0]!;
    expect(reassembler.accept("peer-a", overflow, 2)).toEqual({ status: "dropped-limit" });
    expect(reassembler.expire(1 + BLE_FRAME_ASSEMBLY_TTL_MS)).toBe(
      BLE_FRAME_MAX_ASSEMBLIES_PER_PEER,
    );
  });

  test("rejects conflicting duplicate fragments", () => {
    const frame = encodeBleFrame({
      messageId: 55,
      fragmentIndex: 0,
      fragmentCount: 2,
      payload: encoder.encode("first"),
    });
    const conflicting = encodeBleFrame({
      messageId: 55,
      fragmentIndex: 0,
      fragmentCount: 2,
      payload: encoder.encode("other"),
    });
    const reassembler = new BleFrameReassembler();
    reassembler.accept("peer-a", frame);
    expect(() => reassembler.accept("peer-a", conflicting)).toThrow();
  });
});
