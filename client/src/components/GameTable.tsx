import type { ReactNode } from "react";
import { Swords } from "lucide-react";
import type { CardInstance, GameState, Suit } from "@arcana-showdown/shared";
import { PlayerBoard } from "./PlayerBoard";
import type { PlayerBoardProps, PlayerBoardState } from "../types/board";
import type { PendingTargetSelection, TargetResolution } from "../types/effects";

interface GameTableProps {
  state: GameState;
  screenSelectionMode: boolean;
  pendingTargetSelection: PendingTargetSelection | null;
  selectedIds: string[];
  resolveTargetSelection: (selection: PendingTargetSelection, target: TargetResolution) => void;
  playerCount: number;
  opponentBoards: ReactNode;
  localBoard: PlayerBoardState | null;
  local: GameState["localPlayer"] | undefined;
  active: boolean;
  playerColorIndex: (id: string) => 1 | 2 | 3 | 4;
  commanderHasDistortion: (commander: CardInstance | null, visible: boolean) => boolean;
  localGridArea: string;
  localRenderCard: PlayerBoardProps["renderCard"];
  localRenderZoneAction: PlayerBoardProps["renderZoneAction"];
  localRenderFieldAction: (suit: Suit) => ReactNode;
  onInspectPantheon: () => void;
}

export function GameTable({
  state,
  screenSelectionMode,
  pendingTargetSelection,
  selectedIds,
  resolveTargetSelection,
  playerCount,
  opponentBoards,
  localBoard,
  local,
  active,
  playerColorIndex,
  commanderHasDistortion,
  localGridArea,
  localRenderCard,
  localRenderZoneAction,
  localRenderFieldAction,
  onInspectPantheon,
}: GameTableProps) {
  return (
    <section className="game-table">
      {screenSelectionMode && (
        <div className="effect-selection-toast" role="status">
          <strong>
            {pendingTargetSelection?.mode === "wands-field"
              ? "Select a Minor Arcana in your Field."
              : pendingTargetSelection?.mode === "columns"
                ? "Choose an opponent's Column."
                : pendingTargetSelection?.mode === "move-field-card"
                  ? pendingTargetSelection.selectedCardId
                    ? "Choose a destination Column."
                    : "Select a Minor Arcana in your Field."
                  : "Choose up to two Minor Arcana from opponents' Fields."}
          </strong>
          {pendingTargetSelection?.mode === "opponents-field-multi" && (
            <button
              type="button"
              className="button button-small button-primary"
              disabled={!selectedIds.length}
              onClick={() =>
                resolveTargetSelection(pendingTargetSelection, {
                  selectedCardIds: selectedIds,
                })
              }
            >
              Resolve ({selectedIds.length}/2)
            </button>
          )}
        </div>
      )}
      <div
        className={`player-mats player-mats-${playerCount}`}
        style={{
          gridTemplateColumns: playerCount === 2 ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
          gridTemplateRows: "minmax(0, 1fr) auto minmax(0, 1fr)",
        }}
      >
        {opponentBoards}
        {localBoard && local && (
          <div className="player-board-container" style={{ gridArea: localGridArea }}>
            <PlayerBoard
              playerName={local.nickname}
              identityLabel={
                active
                  ? "Your Battle turn"
                  : state.phase === "PREPARATION_PHASE"
                    ? local.preparationPhaseStep
                    : "Waiting for your turn"
              }
              state={localBoard}
              isLocal
              isActive={active}
              playerColor={playerColorIndex(local.id)}
              commanderDistortionActive={commanderHasDistortion(local.commander, true)}
              renderCard={localRenderCard}
              renderZoneAction={localRenderZoneAction}
              renderFieldAction={localRenderFieldAction}
              onInspectPantheon={onInspectPantheon}
              pantheonTarget={state.pantheonTarget}
            />
          </div>
        )}
        <div className="turn-ribbon">
          <div className="turn-round-badge">Round {state.round}</div>
          <div className="turn-order-group">
            <div className="turn-order-label">
              <Swords size={15} /> TURN ORDER
            </div>
            {state.turnOrder.length ? (
              state.turnOrder.map((id, index) => (
                <span
                  key={id}
                  className={`turn-player ${state.activePlayerId === id ? "turn-active" : ""}`}
                >
                  {index + 1}.{" "}
                  {state.players.find((player) => player.id === id)?.nickname ?? "Player"}
                  {id === local?.id ? " (you)" : ""}
                </span>
              ))
            ) : (
              <span className="muted">Determined after Commanders reveal</span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
