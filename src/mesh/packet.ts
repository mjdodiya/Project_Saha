export const MeshPacketType = {
  HELLO: 1,
  POS: 2,
  MSG: 3,
  ACK: 4,
} as const;

export type MeshPacketType =
  (typeof MeshPacketType)[keyof typeof MeshPacketType];

export const MESH_BROADCAST_ID = 0xffff;
export const MESH_PACKET_HEADER_SIZE = 13;
export const MESH_PACKET_MAX_PAYLOAD_LENGTH = 0xff;

export type MeshPacket = {
  type: MeshPacketType;
  ttl: number;
  msgId: number;
  src: number;
  dst: number;
  seq: number;
  payload: Uint8Array;
};

function isMeshPacketType(value: number): value is MeshPacketType {
  return (
    value === MeshPacketType.HELLO ||
    value === MeshPacketType.POS ||
    value === MeshPacketType.MSG ||
    value === MeshPacketType.ACK
  );
}

function assertUnsignedInteger(
  value: number,
  max: number,
  fieldName: string,
  min = 0,
): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${fieldName} must be an integer from ${min} to ${max}`);
  }
}

export function encodePacket(packet: MeshPacket): Uint8Array {
  if (!isMeshPacketType(packet.type)) {
    throw new RangeError("type is not a supported mesh packet type");
  }
  if (!(packet.payload instanceof Uint8Array)) {
    throw new TypeError("payload must be a Uint8Array");
  }
  if (packet.payload.byteLength > MESH_PACKET_MAX_PAYLOAD_LENGTH) {
    throw new RangeError(
      `payload cannot exceed ${MESH_PACKET_MAX_PAYLOAD_LENGTH} bytes`,
    );
  }

  assertUnsignedInteger(packet.ttl, 0xff, "ttl", 1);
  assertUnsignedInteger(packet.msgId, 0xffffffff, "msgId");
  assertUnsignedInteger(packet.src, 0xffff, "src");
  assertUnsignedInteger(packet.dst, 0xffff, "dst");
  assertUnsignedInteger(packet.seq, 0xffff, "seq");

  const frame = new Uint8Array(
    MESH_PACKET_HEADER_SIZE + packet.payload.byteLength,
  );
  const header = new DataView(frame.buffer);

  header.setUint8(0, packet.type);
  header.setUint8(1, packet.ttl);
  // Multi-byte header fields use network byte order (big-endian).
  header.setUint32(2, packet.msgId, false);
  header.setUint16(6, packet.src, false);
  header.setUint16(8, packet.dst, false);
  header.setUint16(10, packet.seq, false);
  header.setUint8(12, packet.payload.byteLength);
  frame.set(packet.payload, MESH_PACKET_HEADER_SIZE);

  return frame;
}

export function decodePacket(frame: Uint8Array): MeshPacket | null {
  if (!(frame instanceof Uint8Array) || frame.byteLength < MESH_PACKET_HEADER_SIZE) {
    return null;
  }

  const header = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const type = header.getUint8(0);
  const ttl = header.getUint8(1);
  const payloadLength = header.getUint8(12);

  if (
    !isMeshPacketType(type) ||
    ttl === 0 ||
    frame.byteLength !== MESH_PACKET_HEADER_SIZE + payloadLength
  ) {
    return null;
  }

  return {
    type,
    ttl,
    msgId: header.getUint32(2, false),
    src: header.getUint16(6, false),
    dst: header.getUint16(8, false),
    seq: header.getUint16(10, false),
    payload: frame.slice(MESH_PACKET_HEADER_SIZE),
  };
}
