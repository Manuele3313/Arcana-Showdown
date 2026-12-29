import type { Dispatch, ReactNode, SetStateAction } from "react";
import {
  ArrowRight,
  BookOpenText,
  ChessKing,
  Crown,
  DoorOpen,
  ShieldX,
  Sparkles,
  Trophy,
  User,
} from "lucide-react";
import type { CardInstance, CardTemplate, GameAction, GameState } from "@arcana-showdown/shared";
import { CardSprite } from "./CardSprite";
import type { EffectSource, EffectTargetMode } from "../types/effects";

interface GameControlsProps {
  state: GameState;
  local: GameState["localPlayer"] | undefined;
  templates: Record<string, CardTemplate>;
  canAct: boolean;
  unresolvedEffects: boolean;
  onLeave: () => void;
  template: (card: CardInstance | null | undefined) => CardTemplate | undefined;
  fatePrompt: { title: string } | null;
  replacementPrompt: GameState["pendingPrompt"];
  promptChoices: string[];
  setPromptChoices: Dispatch<SetStateAction<string[]>>;
  selectedCommander: string | null;
  setSelectedCommander: Dispatch<SetStateAction<string | null>>;
  setFateSelectionOpen: Dispatch<SetStateAction<boolean>>;
  toggleSelected: (id: string) => void;
  beginMinorArcanaResolution: (
    cardInstanceId: string,
    name: string,
    effect: string,
    mode?: EffectTargetMode,
  ) => void;
  beginTargetSelection: (
    source: EffectSource,
    cardInstanceId: string,
    name: string,
    effect: string,
    modeOverride?: EffectTargetMode,
  ) => boolean;
  obeliskBlocksPassives: boolean;
  emit: (action: GameAction) => void;
  submitPrompt: (value: string | string[]) => void;
  onUnresolvedEffects: () => void;
  hudStats: ReactNode;
}

export function GameControls({
  state,
  local,
  templates,
  canAct,
  unresolvedEffects,
  onLeave,
  template,
  fatePrompt,
  replacementPrompt,
  promptChoices,
  setPromptChoices,
  selectedCommander,
  setSelectedCommander,
  setFateSelectionOpen,
  toggleSelected,
  beginMinorArcanaResolution,
  beginTargetSelection,
  obeliskBlocksPassives,
  emit,
  submitPrompt,
  onUnresolvedEffects,
  hudStats,
}: GameControlsProps) {
  return (
    <section className="player-control-menu" aria-label="Player controls">
      <div className="player-action-panel" aria-label="Turn controls">
        <span
          className="player-action-connected"
          aria-label={`${state.players.filter((player) => player.connected).length} players connected`}
        >
          <span className="connection-dot is-connected" aria-hidden="true" />
          {state.players.filter((player) => player.connected).length} players connected
        </span>
        <button
          type="button"
          className="player-action-control player-action-end-turn"
          disabled={!canAct}
          onClick={() => (unresolvedEffects ? onUnresolvedEffects() : emit({ type: "end-turn" }))}
        >
          <ArrowRight size={14} aria-hidden="true" />
          End Turn
        </button>
        <button
          type="button"
          className="player-action-control player-action-leave"
          onClick={onLeave}
        >
          <DoorOpen size={14} aria-hidden="true" />
          Leave
        </button>
      </div>
      <div className="hand-section">
        <div className="hand-play-area">
          <div className="hand-cards">
            {local?.hand.map((card, index, hand) => (
              <div
                key={card.instanceId}
                className="hand-card-wrap"
                style={{
                  rotate: `${(index - (hand.length - 1) / 2) * 4}deg`,
                }}
              >
                <CardSprite
                  template={template(card)}
                  selected={
                    fatePrompt || replacementPrompt
                      ? promptChoices[0] === card.instanceId
                      : selectedCommander === card.instanceId
                  }
                  onClick={() => {
                    if (fatePrompt || replacementPrompt) {
                      setPromptChoices([card.instanceId]);
                    } else {
                      setSelectedCommander(card.instanceId);
                      toggleSelected(card.instanceId);
                    }
                  }}
                />
              </div>
            ))}
          </div>
        </div>
        <div className="player-control-actions">
          {canAct && (
            <div className="effect-resolution-actions" aria-label="Available card effects">
              {local?.playedMinorArcana.map((entry) => {
                const cardTemplate = template(entry.card);
                if (!cardTemplate?.passiveEffect || entry.effectResolved) {
                  return null;
                }
                const mode =
                  cardTemplate.rank === "Knight"
                    ? "opponents-field-multi"
                    : cardTemplate.rank === "Sigil" && cardTemplate.suit === "Cups"
                      ? "move-field-card"
                      : cardTemplate.rank === "Sigil" && cardTemplate.suit === "Wands"
                        ? "wands-field"
                        : undefined;
                const suitClass = cardTemplate.suit
                  ? `button-${cardTemplate.suit.toLowerCase()}`
                  : "";
                const icon =
                  cardTemplate.rank === "King" ? (
                    <Crown size={14} />
                  ) : cardTemplate.rank === "Queen" ? (
                    <ChessKing size={14} />
                  ) : cardTemplate.rank === "Knight" ? (
                    <ShieldX size={14} />
                  ) : cardTemplate.rank === "Page" ? (
                    <BookOpenText size={14} />
                  ) : (
                    <Sparkles size={14} />
                  );
                return (
                  <button
                    key={entry.card.instanceId}
                    className={`button button-small button-outline ${suitClass}`}
                    onClick={() =>
                      beginMinorArcanaResolution(
                        entry.card.instanceId,
                        cardTemplate.name,
                        cardTemplate.passiveEffect ?? "",
                        mode,
                      )
                    }
                  >
                    {icon} Resolve {cardTemplate.name} Effect
                  </button>
                );
              })}
              {canAct &&
                (local?.pantheon.some(
                  (entry) =>
                    entry.faceUp && templates[entry.card.templateId]?.name === "The Hanged Man",
                ) ||
                  local?.passiveUntilRoundEnd.some((effect) =>
                    effect.startsWith("The Hanged Man:"),
                  )) && (
                  <button
                    className="button button-small button-outline"
                    disabled={obeliskBlocksPassives}
                    onClick={() =>
                      beginTargetSelection(
                        "resolve-passive",
                        "",
                        "The Hanged Man",
                        "Destroy Minor Arcana in your field: gain 2 points for any card destroyed this way.",
                      )
                    }
                  >
                    <User size={14} />
                    Resolve The Hanged Man
                  </button>
                )}
            </div>
          )}
          {fatePrompt && (
            <div className="hand-banner">
              <div>
                <b>{fatePrompt.title}</b>
                <span>Select a Commander from your hand</span>
              </div>
              <div>
                <button
                  className="button button-secondary"
                  onClick={() => {
                    setFateSelectionOpen(false);
                    setPromptChoices([]);
                  }}
                >
                  Cancel selection
                </button>
                <button
                  className="button button-primary"
                  disabled={!promptChoices[0]}
                  onClick={() => {
                    if (promptChoices[0]) {
                      emit({
                        type: "resolve-fate",
                        cardInstanceId: promptChoices[0],
                      });
                    }
                    setFateSelectionOpen(false);
                    setPromptChoices([]);
                  }}
                >
                  Choose Commander
                </button>
              </div>
            </div>
          )}
          {replacementPrompt && (
            <div className="hand-banner">
              <div>
                <b>{replacementPrompt.title}</b>
                <span>Select a Commander from your hand</span>
              </div>
              <div>
                <button
                  className="button button-primary"
                  disabled={!promptChoices[0]}
                  onClick={() => {
                    if (promptChoices[0]) {
                      submitPrompt(promptChoices[0]);
                    }
                    setPromptChoices([]);
                  }}
                >
                  Choose Commander
                </button>
              </div>
            </div>
          )}
          {state.phase === "MULLIGAN" && !local?.mulliganChoiceDone && (
            <div className="hand-banner">
              <div>
                <b>One chance to redraw</b>
                <span>Keep this hand, or shuffle all four Major Arcana and draw again.</span>
              </div>
              <div>
                <button
                  className="button button-secondary"
                  onClick={() => emit({ type: "mulligan", keep: true })}
                >
                  Keep Hand
                </button>
                <button
                  className="button button-outline"
                  onClick={() => emit({ type: "mulligan", keep: false })}
                >
                  Mulligan
                </button>
              </div>
            </div>
          )}
          {state.phase === "PREPARATION_PHASE" && local?.preparationPhaseStep === "doom" && (
            <div className="hand-banner hand-banner-doom">
              <div>
                <b>Resolve Doom?</b>
                <span>
                  Resolving the Doom card flips it to Fate and skips your Minor Arcana deployment.
                </span>
              </div>
              <div>
                <button
                  className="button button-secondary"
                  onClick={() => emit({ type: "doom", resolve: false })}
                >
                  Deploy instead
                </button>
                <button
                  className="button button-primary"
                  onClick={() => emit({ type: "doom", resolve: true })}
                >
                  Resolve Doom
                </button>
              </div>
            </div>
          )}
          {state.phase === "MULLIGAN" && local?.mulliganChoiceDone === true && (
            <div className="hand-banner">
              <div>
                <b>Waiting for the other Players</b>
                <span>Wait for the other players to choose to mulligan their hand.</span>
              </div>
            </div>
          )}
          {state.phase === "PREPARATION_PHASE" &&
            state.preparationPhaseProgress === "commander" &&
            local?.preparationPhaseStep === "commander" && (
              <div className="hand-banner">
                <div>
                  <b>Choose your Commander</b>
                  <span>Choose one Major Arcana from your hand as your Commander</span>
                </div>
                <div>
                  <button
                    className="button button-primary"
                    disabled={!selectedCommander}
                    onClick={() => {
                      if (selectedCommander) {
                        emit({
                          type: "choose-commander",
                          cardInstanceId: selectedCommander,
                        });
                      }
                      setSelectedCommander(null);
                    }}
                  >
                    Choose Commander
                  </button>
                  {local.hand.length === 0 && (
                    <button
                      className="button button-outline"
                      onClick={() =>
                        emit({
                          type: "choose-commander",
                          cardInstanceId: null,
                        })
                      }
                    >
                      No Commander
                    </button>
                  )}
                </div>
              </div>
            )}
          {state.phase === "PREPARATION_PHASE" &&
            (local?.preparationPhaseStep === "commander" ||
              local?.preparationPhaseStep === "deploy") &&
            state.preparationPhaseProgress === "deploy" && (
              <div className="hand-banner hand-banner-doom">
                <div>
                  <b>Waiting for the other Players</b>
                  <span>Wait for the other players to choose to resolve their Doom card.</span>
                </div>
              </div>
            )}
          {state.phase === "END_PHASE" && (
            <div className="hand-banner">
              <div>
                <b>End of Round</b>
                <span>Calculating the winner and preparing the next round…</span>
              </div>
            </div>
          )}
          {state.phase === "GAME_OVER" && (
            <div className="hand-banner game-winner">
              <Trophy size={22} aria-hidden="true" />
              <div>
                <b>
                  {state.players.find((player) => player.id === state.winnerId)?.nickname ??
                    "A player"}{" "}
                  won!
                </b>
                <span>The match has ended.</span>
              </div>
              <button type="button" className="button button-primary" onClick={onLeave}>
                Return to Lobby
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="player-control-piles">{hudStats}</div>
    </section>
  );
}
