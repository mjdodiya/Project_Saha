import { describe, expect, test } from "@jest/globals";

import {
  decodePacket,
  encodePacket,
  MESH_BROADCAST_ID,
  MESH_PACKET_HEADER_SIZE,
  MeshPacketType,
  type MeshPacket,
} from "./packet";

const samplePacket: MeshPacket = {
  type: MeshPacketType.MSG,
  ttl: 6,
  msgId: 0x01020304,
  src: 0x1234,
  dst: MESH_BROADCAST_ID,
  seq: 0xabcd,
  payload: new Uint8Array([0x00, 0x7f, 0xff]),
};

describe("mesh packet codec", () => {
  test.each(Object.values(MeshPacketType))(
    "round-trips packet type %i",
    (type) => {
      const packet = { ...samplePacket, type };

      expect(decodePacket(encodePacket(packet))).toEqual(packet);
    },
  );

  test("encodes the header in the specified field order and big-endian format", () => {
    expect(encodePacket(samplePacket)).toEqual(
      new Uint8Array([
        3,
        6,
        0x01,
        0x02,
        0x03,
        0x04,
        0x12,
        0x34,
        0xff,
        0xff,
        0xab,
        0xcd,
        3,
        0x00,
        0x7f,
        0xff,
      ]),
    );
  });

  test("decodes frames backed by a non-zero byte offset", () => {
    const encoded = encodePacket(samplePacket);
    const buffer = new Uint8Array(encoded.byteLength + 2);
    buffer.set(encoded, 1);

    expect(decodePacket(buffer.subarray(1, -1))).toEqual(samplePacket);
  });

  test("rejects a truncated header", () => {
    expect(
      decodePacket(new Uint8Array(MESH_PACKET_HEADER_SIZE - 1)),
    ).toBeNull();
  });

  test.each([2, 4])("rejects a declared payload length of %i for a 3-byte payload", (length) => {
    const frame = encodePacket(samplePacket);
    frame[12] = length;

    expect(decodePacket(frame)).toBeNull();
  });

  test("rejects a zero TTL", () => {
    const frame = encodePacket(samplePacket);
    frame[1] = 0;

    expect(decodePacket(frame)).toBeNull();
  });

  test("rejects unknown packet types", () => {
    const frame = encodePacket(samplePacket);
    frame[0] = 5;

    expect(decodePacket(frame)).toBeNull();
  });

  test("rejects payloads too large for the one-byte length field", () => {
    expect(() =>
      encodePacket({
        ...samplePacket,
        payload: new Uint8Array(256),
      }),
    ).toThrow(RangeError);
  });

  test("rejects out-of-range fields while encoding", () => {
    expect(() => encodePacket({ ...samplePacket, ttl: 0 })).toThrow(RangeError);
    expect(() =>
      encodePacket({ ...samplePacket, msgId: 0x1_0000_0000 }),
    ).toThrow(RangeError);
    expect(() => encodePacket({ ...samplePacket, src: 0x1_0000 })).toThrow(
      RangeError,
    );
  });
});
