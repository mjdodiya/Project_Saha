import type { MeshPacket } from "./packet";

export interface MeshLink {
  id: string;
  peerId: number;
  mtu: number;
  send(frame: Uint8Array): Promise<void>;
  onFrame(callback: (frame: Uint8Array) => void): () => void;
  close(): Promise<void>;
}

export interface MeshTransport {
  links(): readonly MeshLink[];
  onLinkUp(callback: (link: MeshLink) => void): () => void;
  onLinkDown(callback: (linkId: string) => void): () => void;
}
