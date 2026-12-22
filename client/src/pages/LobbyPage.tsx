import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Users } from "lucide-react";
import type { GameState, RoomSummary } from "@arcana-showdown/shared";
import type { GameSocket } from "../types/socket";
import { CreateRoom } from "../components/CreateRoom";
import { WaitingRoom } from "../components/lobby/WaitingRoom";
import logoUrl from "../assets/Logo.png";

interface LobbyProps {
  socket: GameSocket | null;
  playerId: string;
  nickname: string;
  onNickname: (value: string) => void;
  rooms: RoomSummary[];
  state: GameState | null;
}

export function LobbyPage({ socket, playerId, nickname, onNickname, rooms, state }: LobbyProps) {
  const [name, setName] = useState(nickname);
  const [code, setCode] = useState("");
  const [target, setTarget] = useState<2 | 3 | 4>(2);
  const [isPublic, setIsPublic] = useState(true);
  const navigate = useNavigate();
  useEffect(() => {
    if (state) {
      void navigate(`/room/${state.roomCode}`);
    }
  }, [state, navigate]);
  const loggedIn = !!playerId && !!nickname;
  const submitNickname = () => onNickname(name);

  return (
    <main className="lobby-page">
      <img className="image-logo" src={logoUrl} alt="Arcana Showdown Logo" />
      {!loggedIn ? (
        <section className="login-panel glass-panel">
          <h2>What is your name?</h2>
          <p>Choose how you will be called by other players.</p>
          <div className="inline-form">
            <input
              value={name}
              maxLength={24}
              placeholder="Enter a nickname"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => event.key === "Enter" && submitNickname()}
            />
            <button className="button button-primary" onClick={submitNickname}>
              Join <ArrowLeft size={16} className="arrow-right" />
            </button>
          </div>
        </section>
      ) : state?.status === "waiting" ? (
        <WaitingRoom socket={socket} playerId={playerId} state={state} />
      ) : state?.status === "playing" ? (
        <div className="resume-panel glass-panel">
          <h2>Your match is in progress</h2>
          <button
            className="button button-primary"
            onClick={() => navigate(`/room/${state.roomCode}`)}
          >
            Return to Table
          </button>
        </div>
      ) : (
        <section className="matchmaking-grid">
          <div className="glass-panel join-panel">
            <CreateRoom
              target={target}
              setTarget={setTarget}
              isPublic={isPublic}
              setIsPublic={setIsPublic}
              onCreate={() => {
                socket?.emit("room:create", { numberOfPlayers: target, isPublic });
              }}
            />
            <div className="line"></div>
            <h2>Have a room code?</h2>
            <p>Enter the four-character code to join the room.</p>
            <div className="code-input-row">
              <input
                aria-label="Room code"
                value={code}
                maxLength={4}
                placeholder="F00L"
                onChange={(event) =>
                  setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
                }
                onKeyDown={(event) =>
                  event.key === "Enter" && code.length === 4 && socket?.emit("room:join", { code })
                }
              />
              <button
                className="button-outline button"
                disabled={code.length !== 4}
                onClick={() => socket?.emit("room:join", { code })}
              >
                Join Room <ArrowLeft size={15} className="arrow-right" />
              </button>
            </div>
          </div>
          <div className="glass-panel public-rooms">
            <div className="section-heading">
              <div>
                <div className="section-kicker">JOIN DIRECTLY</div>
                <h2>Public Rooms</h2>
              </div>
              <span className="live-badge">
                <span /> LIVE
              </span>
            </div>
            {rooms.length ? (
              <div className="room-list">
                {rooms.map((room) => (
                  <div className="room-row" key={room.code}>
                    <div className="room-avatar">
                      <Users size={17} />
                    </div>
                    <div className="room-info">
                      <strong>{room.hostNickname}'s table</strong>
                      <small>
                        {room.playerCount}/{room.numberOfPlayers} players ·{" "}
                        {room.numberOfPlayers === 2 ? 5 : room.numberOfPlayers === 3 ? 4 : 3}{" "}
                        Pantheon to win
                      </small>
                    </div>
                    <span className="room-code">{room.code}</span>
                    <button
                      className="button button-small button-secondary"
                      disabled={!loggedIn || room.playerCount >= room.numberOfPlayers}
                      onClick={() => socket?.emit("room:join", { code: room.code })}
                    >
                      Join
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <Users size={22} />
                <span>No public rooms yet</span>
                <small>Create a table and invite your friends.</small>
              </div>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
