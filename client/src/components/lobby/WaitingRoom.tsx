import { useState } from "react";
import { Check, Copy, Crown, Play, Users } from "lucide-react";
import type { GameState } from "@arcana-showdown/shared";
import type { GameSocket } from "../../types/socket";

export function WaitingRoom({
  socket,
  playerId,
  state,
}: {
  socket: GameSocket | null;
  playerId: string;
  state: GameState;
}) {
  const [copied, setCopied] = useState(false);
  const mine = state.players.find((player) => player.id === playerId);
  const isHost = state.hostId === playerId;
  const allReady =
    state.players.length === state.numberOfPlayers &&
    state.players.every((player) => player.ready && player.connected);
  const copyCode = async () => {
    await navigator.clipboard.writeText(state.roomCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <section className="waiting-room glass-panel">
      <div className="lobby-header">
        <div>
          <div className="section-kicker">THE TABLE IS FORMING</div>
          <h2>Waiting Room</h2>
        </div>
        <span className="waiting-count">
          <Users size={16} /> {state.players.length} / {state.numberOfPlayers}
        </span>
      </div>
      <div className="room-code-card">
        <small>ROOM CODE</small>
        <strong>{state.roomCode}</strong>
        <button
          onClick={copyCode}
          className="button button-small button-secondary"
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? "Copied" : "Copy Code"}
        </button>
      </div>
      <div className="lobby-player-list">
        {state.players.map((player) => (
          <div key={player.id} className="lobby-player">
            <div className="avatar large">
              {player.nickname.slice(0, 1).toUpperCase()}
            </div>
            <div className="room-info">
              <strong>
                {player.nickname}
                {player.id === playerId ? " (you)" : ""}
                {player.id === state.hostId && (
                  <Crown size={14} className="gold-icon" />
                )}
              </strong>
              <small>{player.connected ? "Connected" : "Reconnecting…"}</small>
            </div>
            <span className={`ready-state ${player.ready ? "ready" : ""}`}>
              {player.ready ? (
                <>
                  <Check size={13} /> Ready
                </>
              ) : (
                "Not ready"
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="lobby-actions">
        <div className="lobby-ready-buttons">
          <button
            className={`button ${mine?.ready ? "button-secondary" : "button-outline"}`}
            onClick={() => socket?.emit("room:ready", { ready: !mine?.ready })}
          >
            {mine?.ready ? "Cancel Ready" : "Ready Up"} <Check size={14} />
          </button>
          {isHost && (
            <button
              className="button button-primary"
              disabled={!allReady}
              onClick={() => socket?.emit("match:start")}
            >
              <Play size={15} /> Start Match
            </button>
          )}
        </div>
        <small>
          {allReady
            ? "All players are ready."
            : `Waiting for ${state.numberOfPlayers - state.players.length} player(s) and all ready checks.`}
        </small>
      </div>
    </section>
  );
}
