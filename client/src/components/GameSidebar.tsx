import type { RefObject } from "react";
import { MessageCircle, ScrollText, Send } from "lucide-react";
import type { GameState } from "@arcana-showdown/shared";
import type { GameSocket } from "../types/socket";

interface GameSidebarProps {
  state: GameState;
  playerId: string;
  socket: GameSocket | null;
  playerColorIndex: (id: string) => number;
  activeTab: "log" | "chat";
  onActiveTabChange: (tab: "log" | "chat") => void;
  chatMessagesRef: RefObject<HTMLDivElement>;
  chatText: string;
  onChatTextChange: (text: string) => void;
}

export function GameSidebar({
  state,
  playerId,
  socket,
  playerColorIndex,
  activeTab,
  onActiveTabChange,
  chatMessagesRef,
  chatText,
  onChatTextChange,
}: GameSidebarProps) {
  return (
    <aside className="game-sidebar">
      <div className="sidebar-tabs">
        <button
          className={activeTab === "log" ? "sidebar-tab-active" : ""}
          onClick={() => onActiveTabChange("log")}
        >
          <ScrollText size={15} /> Action Log
        </button>
        <button
          className={activeTab === "chat" ? "sidebar-tab-active" : ""}
          onClick={() => onActiveTabChange("chat")}
        >
          <MessageCircle size={15} /> Chat{" "}
          <span className="chat-count">{state.chat.length}</span>
        </button>
      </div>
      {activeTab === "log" ? (
        <div className="log-feed">
          {state.actionLog
            .slice()
            .reverse()
            .map((entry) => (
              <div key={entry.id} className={`log-entry log-${entry.kind}`}>
                <span className="log-time">
                  {new Date(entry.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <p>{entry.message}</p>
              </div>
            ))}
        </div>
      ) : (
        <div className="chat-panel">
          <div className="chat-messages" ref={chatMessagesRef}>
            {state.chat.map((message) => (
              <div
                className={`chat-message player-color-${playerColorIndex(message.playerId)} ${message.playerId === playerId ? "chat-own" : ""}`}
                key={message.id}
              >
                <b>{message.nickname}</b>
                <p>{message.text}</p>
                <small>
                  {new Date(message.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </small>
              </div>
            ))}
          </div>
          <form
            className="chat-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (chatText.trim()) socket?.emit("chat:send", { text: chatText });
              onChatTextChange("");
            }}
          >
            <input
              value={chatText}
              maxLength={500}
              placeholder="Send a message…"
              onChange={(event) => onChatTextChange(event.target.value)}
            />
            <button aria-label="Send chat message">
              <Send size={16} />
            </button>
          </form>
        </div>
      )}
    </aside>
  );
}
