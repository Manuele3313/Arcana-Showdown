import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "@arcana/shared";
import type { Socket } from "socket.io-client";

export type GameSocket = Socket<
  ServerToClientEvents,
  ClientToServerEvents
>;
