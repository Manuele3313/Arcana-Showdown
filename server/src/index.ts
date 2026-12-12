import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { Server } from "socket.io";
import {
  isNickname,
  isRoomCode,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "@arcana-showdown/shared";
import { GameEngine } from "./engine.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const isProduction = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT ?? 3001);
const clientDistDir = resolve(__dirname, "../../client/dist");
const clientIndexPath = join(clientDistDir, "index.html");
const shouldServeClient = process.env.SERVE_CLIENT !== "false" && existsSync(clientIndexPath);
const configuredOrigins = process.env.CLIENT_ORIGIN?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const corsOrigin = configuredOrigins?.length
  ? configuredOrigins
  : isProduction
    ? false
    : ["http://localhost:5173"];

function log(
  level: "info" | "warn" | "error",
  event: string,
  data: Record<string, unknown> = {},
): void {
  const entry = JSON.stringify({ ts: new Date().toISOString(), level, event, ...data });
  if (level === "error") {
    console.error(entry);
  } else if (level === "warn") {
    console.warn(entry);
  } else {
    console.info(entry);
  }
}

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY !== "false") {
  app.set("trust proxy", 1);
}

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: corsOrigin ? { origin: corsOrigin, credentials: true } : undefined,
});

const engine = new GameEngine();
const socketPlayers = new Map<string, string>();
const activeSockets = new Map<string, string>();
let lastPublicRoomsJson = JSON.stringify(engine.listPublicRooms());

app.get("/health", (_request, response) => {
  response.json({
    status: "ok",
    uptimeSeconds: Math.floor(process.uptime()),
    connectedSockets: io.engine.clientsCount,
    ...engine.getStats(),
  });
});

if (shouldServeClient) {
  app.use(
    "/assets",
    express.static(join(clientDistDir, "assets"), {
      maxAge: "1y",
      immutable: true,
    }),
  );
  app.use("/assets", (_request, response) => response.status(404).end());
  app.use(
    express.static(clientDistDir, {
      index: false,
      maxAge: "1h",
    }),
  );
  app.get("/{*splat}", (request, response, next) => {
    if (request.path === "/health" || request.path.startsWith("/socket.io")) {
      next();
      return;
    }
    response.setHeader("Cache-Control", "no-cache");
    response.sendFile(clientIndexPath);
  });
}

function broadcastRoomListIfChanged(): void {
  const rooms = engine.listPublicRooms();
  const snapshot = JSON.stringify(rooms);
  if (snapshot === lastPublicRoomsJson) {
    return;
  }
  lastPublicRoomsJson = snapshot;
  io.emit("room:list", rooms);
}

function sendRoomState(code: string): void {
  for (const playerId of engine.getRoomPlayerIds(code)) {
    const socketId = activeSockets.get(playerId);
    if (!socketId) {
      continue;
    }
    const socket = io.sockets.sockets.get(socketId);
    const game = engine.getRoomFor(playerId);
    if (socket && game?.code === code) {
      socket.emit("room:state", engine.stateFor(game, playerId));
    }
  }
  broadcastRoomListIfChanged();
}
engine.setStateChangeHandler(sendRoomState);

function fail(socketId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "An unexpected server error occurred.";
  if (!(error instanceof Error)) {
    log("error", "socket.unexpected_error", { socketId, error: String(error) });
  }
  io.to(socketId).emit("server:error", { message });
}

io.on("connection", (socket) => {
  socket.emit("room:list", engine.listPublicRooms());
  socket.emit("cards:catalogue", engine.catalogue.templates);

  socket.on("session:join", (data) => {
    try {
      if (
        typeof data?.sessionToken !== "string" ||
        data.sessionToken.length < 16 ||
        !isNickname(data.nickname)
      ) {
        throw new Error("Enter a nickname between 1 and 24 characters.");
      }
      const previousRoom = socketPlayers.get(socket.id);
      const playerId = engine.createSession(data.sessionToken, data.nickname);
      const existingSocketId = activeSockets.get(playerId);
      if (existingSocketId && existingSocketId !== socket.id) {
        const previousSocket = io.sockets.sockets.get(existingSocketId);
        const existingRoom = engine.getRoomFor(playerId);
        if (previousSocket && existingRoom) {
          void previousSocket.leave(existingRoom.code);
        }
      }
      if (previousRoom && previousRoom !== playerId) {
        socketPlayers.delete(socket.id);
      }
      socketPlayers.set(socket.id, playerId);
      activeSockets.set(playerId, socket.id);
      socket.emit("session:ready", { playerId, sessionToken: data.sessionToken });
      const game = engine.getRoomFor(playerId);
      if (game) {
        void socket.join(game.code);
        sendRoomState(game.code);
      }
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("room:create", ({ numberOfPlayers, isPublic }) => {
    try {
      const playerId = requirePlayer(socket.id);
      const room = engine.createRoom(playerId, numberOfPlayers, isPublic);
      void socket.join(room.code);
      sendRoomState(room.code);
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("room:join", ({ code }) => {
    try {
      const playerId = requirePlayer(socket.id);
      if (typeof code !== "string" || !isRoomCode(code.toUpperCase())) {
        throw new Error("Room codes contain exactly four letters or numbers.");
      }
      const room = engine.joinRoom(playerId, code);
      void socket.join(room.code);
      sendRoomState(room.code);
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("room:leave", () => {
    try {
      const playerId = requirePlayer(socket.id);
      const code = engine.leaveRoom(playerId);
      if (code) {
        void socket.leave(code);
        sendRoomState(code);
      }
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("room:ready", ({ ready }) => {
    try {
      const room = engine.setReady(requirePlayer(socket.id), ready);
      sendRoomState(room.code);
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("match:start", () => {
    try {
      const room = engine.startMatch(requirePlayer(socket.id));
      sendRoomState(room.code);
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("game:action", (action) => {
    try {
      const room = engine.act(requirePlayer(socket.id), action);
      sendRoomState(room.code);
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("chat:send", ({ text }) => {
    try {
      const { room, message } = engine.addChat(requirePlayer(socket.id), text);
      io.to(room.code).emit("chat:message", message);
      sendRoomState(room.code);
    } catch (error) {
      fail(socket.id, error);
    }
  });

  socket.on("disconnect", () => {
    const playerId = socketPlayers.get(socket.id);
    socketPlayers.delete(socket.id);
    if (!playerId) {
      return;
    }
    if (activeSockets.get(playerId) !== socket.id) {
      return;
    }
    activeSockets.delete(playerId);
    const code = engine.disconnect(playerId);
    if (code) {
      sendRoomState(code);
    }
  });
});

function requirePlayer(socketId: string): string {
  const id = socketPlayers.get(socketId);
  if (!id) {
    throw new Error("Restore your session before taking this action.");
  }
  return id;
}

const cleanupTimer = setInterval(() => {
  const result = engine.pruneStaleState();
  if (result.removedRooms.length > 0 || result.removedSessions > 0) {
    log("info", "engine.pruned", result);
    broadcastRoomListIfChanged();
  }
}, 60_000);
cleanupTimer.unref();

httpServer.listen(port, () => {
  log("info", "server.listening", {
    port,
    isProduction,
    servingClient: shouldServeClient,
    clientDistDir: shouldServeClient ? clientDistDir : null,
  });
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  log("info", "server.shutdown", { signal });
  clearInterval(cleanupTimer);
  engine.shutdown();
  const forceExit = setTimeout(() => {
    log("warn", "server.force_exit", { signal });
    process.exit(1);
  }, 5000);
  forceExit.unref();
  void io.close(() => {
    if (httpServer.listening) {
      httpServer.close(() => process.exit(0));
    } else {
      process.exit(0);
    }
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("uncaughtException", (error) => {
  log("error", "process.uncaught_exception", { message: error.message, stack: error.stack });
  shutdown("uncaughtException");
});
process.on("unhandledRejection", (reason) => {
  log("error", "process.unhandled_rejection", {
    reason:
      reason instanceof Error ? { message: reason.message, stack: reason.stack } : String(reason),
  });
});
