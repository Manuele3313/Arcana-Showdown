import { useCallback, useEffect, useRef, useState } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { io } from "socket.io-client";
import { WifiOff, X } from "lucide-react";
import {
  isRoomCode,
  type CardTemplate,
  type GameAction,
  type GameState,
  type RoomSummary,
} from "@arcana-showdown/shared";
import { GamePage } from "./pages/GamePage";
import { LobbyPage } from "./pages/LobbyPage";
import type { GameSocket } from "./types/socket";

const SERVER_URL =
  import.meta.env.VITE_SERVER_URL ??
  (import.meta.env.PROD ? undefined : "http://localhost:3001");
const TOKEN_KEY = "arcana-session-token";
const NICK_KEY = "arcana-nickname";

export type ConnectionStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

const tokenFromStorage = () => {
  let token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    token = crypto.randomUUID();
    localStorage.setItem(TOKEN_KEY, token);
  }
  return token;
};

export function App() {
  const [socket, setSocket] = useState<GameSocket | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting");
  const [playerId, setPlayerId] = useState("");
  const [nickname, setNickname] = useState(
    localStorage.getItem(NICK_KEY) ?? "",
  );
  const [state, setState] = useState<GameState | null>(null);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [templates, setTemplates] = useState<Record<string, CardTemplate>>({});
  const [error, setError] = useState("");
  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(() => {
    const match = window.location.pathname.match(/^\/room\/([A-Za-z0-9]{4})$/);
    return match ? match[1]!.toUpperCase() : null;
  });
  const attemptedDirectJoinRef = useRef<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const isGamePage =
    location.pathname.startsWith("/room") && state?.status === "playing";

  useEffect(() => {
    const connection: GameSocket = io(SERVER_URL, {
      autoConnect: true,
      reconnection: true,
    });
    setSocket(connection);
    setConnectionStatus("connecting");

    connection.on("connect", () => {
      setConnectionStatus("connected");
      setError("");
      const savedNickname = localStorage.getItem(NICK_KEY);
      if (savedNickname) {
        connection.emit("session:join", {
          sessionToken: tokenFromStorage(),
          nickname: savedNickname,
        });
      }
    });
    connection.on("disconnect", () => {
      setConnectionStatus(connection.active ? "reconnecting" : "disconnected");
    });
    connection.on("connect_error", () => {
      setConnectionStatus(connection.active ? "reconnecting" : "disconnected");
    });
    connection.io.on("reconnect_attempt", () => {
      setConnectionStatus("reconnecting");
    });
    connection.io.on("reconnect_failed", () => {
      setConnectionStatus("disconnected");
    });
    connection.on("session:ready", ({ playerId: id, sessionToken }) => {
      setPlayerId(id);
      localStorage.setItem(TOKEN_KEY, sessionToken);
    });
    connection.on("room:state", (next) => {
      setState(next);
      setPendingRoomCode(null);
      attemptedDirectJoinRef.current = null;
      if (window.location.pathname === "/") navigate(`/room/${next.roomCode}`);
    });
    connection.on("room:list", setRooms);
    connection.on("cards:catalogue", setTemplates);
    connection.on("server:error", ({ message }) => setError(message));
    return () => {
      connection.disconnect();
    };
  }, [navigate]);

  useEffect(() => {
    if (!socket || !playerId || !pendingRoomCode || state) return;
    if (!isRoomCode(pendingRoomCode)) {
      setPendingRoomCode(null);
      return;
    }
    if (attemptedDirectJoinRef.current === pendingRoomCode) return;
    attemptedDirectJoinRef.current = pendingRoomCode;
    socket.emit("room:join", { code: pendingRoomCode });
  }, [pendingRoomCode, playerId, socket, state]);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [error]);

  const connectNickname = useCallback(
    (name: string) => {
      const normalized = name.trim();
      if (!normalized || normalized.length > 24) {
        setError("Choose a nickname between 1 and 24 characters.");
        return;
      }
      localStorage.setItem(NICK_KEY, normalized);
      setNickname(normalized);
      socket?.emit("session:join", {
        sessionToken: tokenFromStorage(),
        nickname: normalized,
      });
      setError("");
    },
    [socket],
  );

  const send = useCallback(
    (action: GameAction) => {
      setError("");
      socket?.emit("game:action", action);
    },
    [socket],
  );

  const leaveRoom = useCallback(() => {
    const matchFinished =
      state?.status === "finished" || state?.phase === "GAME_OVER";
    const otherPlayers =
      state?.players.filter((player) => player.id !== playerId) ?? [];
    if (
      !matchFinished &&
      otherPlayers.length > 0 &&
      !window.confirm(
        "Other players are in this room. Are you sure you want to leave?",
      )
    ) {
      return;
    }
    setPendingRoomCode(null);
    attemptedDirectJoinRef.current = null;
    if (state) socket?.emit("room:leave");
    setState(null);
    navigate("/");
  }, [navigate, playerId, socket, state]);

  const reconnect = useCallback(() => {
    if (!socket) return;
    setConnectionStatus("reconnecting");
    socket.connect();
  }, [socket]);

  return (
    <div className={`app-shell ${isGamePage ? "game-mode" : ""}`}>
      {(connectionStatus === "reconnecting" ||
        connectionStatus === "disconnected") && (
        <div className="connection-banner" role="alert">
          <WifiOff size={15} aria-hidden="true" />
          <span>
            {connectionStatus === "reconnecting"
              ? "Connection lost. Reconnecting to the game server…"
              : "Disconnected from the game server."}
          </span>
          {connectionStatus === "disconnected" && (
            <button
              type="button"
              className="button button-small button-secondary"
              onClick={reconnect}
            >
              Reconnect
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="toast-error" role="alert">
          {error}
          <button
            type="button"
            onClick={() => setError("")}
            aria-label="Dismiss error"
          >
            <X size={15} />
          </button>
        </div>
      )}
      <Routes>
        <Route
          path="/"
          element={
            <LobbyPage
              socket={socket}
              playerId={playerId}
              nickname={nickname}
              onNickname={connectNickname}
              rooms={rooms}
              state={state}
            />
          }
        />
        <Route
          path="/room/:code"
          element={
            <GamePage
              socket={socket}
              playerId={playerId}
              nickname={nickname}
              connectionStatus={connectionStatus}
              error={error}
              state={state}
              templates={templates}
              onAction={send}
              onError={setError}
              onLeave={leaveRoom}
              onRequestJoin={(roomCode) => {
                attemptedDirectJoinRef.current = null;
                setPendingRoomCode(roomCode.toUpperCase());
              }}
            />
          }
        />
        <Route
          path="*"
          element={
            <LobbyPage
              socket={socket}
              playerId={playerId}
              nickname={nickname}
              onNickname={connectNickname}
              rooms={rooms}
              state={state}
            />
          }
        />
      </Routes>
      {!isGamePage && (
        <footer className="site-footer">
          IF YOU USE THE TRICKSTER, I WILL PERSONALLY HUNT YOU
        </footer>
      )}
    </div>
  );
}
