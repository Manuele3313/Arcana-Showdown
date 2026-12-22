import { useState, type Dispatch, type SetStateAction } from "react";
import {
  SUITS,
  type CardInstance,
  type CardTemplate,
  type GameAction,
  type GameState,
  type Suit,
} from "@arcana-showdown/shared";
import { CardSprite } from "../CardSprite";
import { MindEffectModal, type MindEffectSelection } from "./MindEffectModal";
import { Modal, ModalPresence } from "./Modal";
import type {
  PendingPantheonActivation,
  PendingTargetSelection,
  TargetResolution,
} from "../../types/effects";

interface GameDialogsProps {
  state: GameState;
  local: GameState["localPlayer"] | undefined;
  templates: Record<string, CardTemplate>;
  prompt: GameState["pendingPrompt"];
  fatePrompt: { title: string } | null;
  replacementPrompt: GameState["pendingPrompt"];
  template: (card: CardInstance | null | undefined) => CardTemplate | undefined;
  promptChoices: string[];
  setPromptChoices: Dispatch<SetStateAction<string[]>>;
  submitPrompt: (value: string | string[]) => void;
  inspectPile: "major" | "minor" | "purged" | null;
  setInspectPile: Dispatch<SetStateAction<"major" | "minor" | "purged" | null>>;
  selectedDiscard: Array<CardInstance & { template: CardTemplate }>;
  selectedCard: string;
  setSelectedCard: Dispatch<SetStateAction<string>>;
  toggleSelected: (id: string) => void;
  inspectOpponentPantheon: string | null;
  setInspectOpponentPantheon: Dispatch<SetStateAction<string | null>>;
  opponents: GameState["players"];
  playerColorIndex: (id: string) => 1 | 2 | 3 | 4;
  pendingTargetSelection: PendingTargetSelection | null;
  screenSelectionMode: boolean;
  setPendingTargetSelection: Dispatch<SetStateAction<PendingTargetSelection | null>>;
  selectionCardIds: string[];
  setSelectionCardIds: Dispatch<SetStateAction<string[]>>;
  resolveTargetSelection: (selection: PendingTargetSelection, target: TargetResolution) => void;
  beginMindCopySelection: (selection: MindEffectSelection) => void;
  pendingPantheonActivation: PendingPantheonActivation | null;
  setPendingPantheonActivation: Dispatch<SetStateAction<PendingPantheonActivation | null>>;
  emit: (action: GameAction) => void;
  selectedTarget: string;
  selectedOwnPantheon: string | null;
  selectedOpponentPantheon: string | null;
  selectedCommander: string | null;
  selectedEffectChoice: string;
  selectedSuit: Suit;
  selectedColumn: Suit;
  selectedIds: string[];
  unresolvedModal: boolean;
  setUnresolvedModal: Dispatch<SetStateAction<boolean>>;
  onLeave: () => void;
}

export function GameDialogs({
  state,
  local,
  templates,
  prompt,
  fatePrompt,
  replacementPrompt,
  template,
  promptChoices,
  setPromptChoices,
  submitPrompt,
  inspectPile,
  setInspectPile,
  selectedDiscard,
  selectedCard,
  inspectOpponentPantheon,
  setInspectOpponentPantheon,
  opponents,
  playerColorIndex,
  pendingTargetSelection,
  screenSelectionMode,
  setPendingTargetSelection,
  selectionCardIds,
  setSelectionCardIds,
  resolveTargetSelection,
  beginMindCopySelection,
  pendingPantheonActivation,
  setPendingPantheonActivation,
  emit,
  selectedTarget,
  selectedOwnPantheon,
  selectedOpponentPantheon,
  selectedCommander,
  selectedEffectChoice,
  selectedSuit,
  selectedColumn,
  selectedIds,
  unresolvedModal,
  setUnresolvedModal,
}: GameDialogsProps) {
  const [playerTurnOrderArray, setPlayerTurnOrderArray] = useState<Array<string | null>>(() =>
    Array.from({ length: state.players.length }, () => null),
  );
  const turnOrderPrompt = prompt?.type === "turn-order" ? prompt : null;
  // The first null is the position that needs to be filled
  const nextTurnOrderPosition = playerTurnOrderArray.findIndex((player) => player === null);
  const selectTurnOrderPlayer = (playerId: string) => {
    if (!turnOrderPrompt) {
      return;
    }
    const nextOrder = playerTurnOrderArray.slice();
    const isOrderEmpty = nextOrder.every((player) => player === null);
    if (isOrderEmpty) {
      setPlayerTurnOrderArray([playerId, ...nextOrder.slice(1)]);
      return;
    }

    const currentPosition = nextOrder.indexOf(playerId);
    if (currentPosition >= 0) {
      nextOrder[currentPosition] = null;
    } else if (nextTurnOrderPosition >= 0) {
      nextOrder[nextTurnOrderPosition] = playerId;
    } else {
      return;
    }

    setPlayerTurnOrderArray(nextOrder);
  };
  const fieldColumnsCardsFor = (player: { fieldColumns: Record<Suit, CardInstance[]> }) =>
    SUITS.flatMap((suit) => player.fieldColumns[suit].map((card) => ({ card, suit })));
  const renderTargetCard = (card: CardInstance, onSelect: () => void) => (
    <div className="effect-target-card" key={card.instanceId}>
      <CardSprite
        template={template(card)}
        selected={selectionCardIds.includes(card.instanceId)}
        onClick={onSelect}
      />
    </div>
  );
  const submitSelectedIds = () => {
    if (!pendingTargetSelection) {
      return;
    }
    resolveTargetSelection(pendingTargetSelection, {
      selectedCardIds: selectionCardIds,
    });
  };
  const renderTargetSelectionContent = () => {
    const selection = pendingTargetSelection;
    if (!selection) {
      return null;
    }
    const chooseCard = (
      card: CardInstance,
      target: {
        cardInstanceId?: string;
        commanderChoiceId?: string;
        targetPlayerId?: string;
        targetCardId?: string;
        choice?: string;
      },
    ) => resolveTargetSelection(selection, target);
    const chooseOpponent = (targetPlayerId: string) =>
      resolveTargetSelection(selection, { targetPlayerId });
    const cardOption = (card: CardInstance, onSelect: () => void) =>
      renderTargetCard(card, onSelect);
    const opponentCardGroups = (
      filter: (
        entry: GameState["players"][number]["pantheon"][number],
      ) => entry is GameState["players"][number]["pantheon"][number] & {
        card: CardInstance;
      },
    ) =>
      opponents
        .map((opponent) => ({
          opponent,
          cards: opponent.pantheon.filter(filter),
        }))
        .filter((group) => group.cards.length > 0);
    const faceUpMajorArcanaInPantheon = (
      entry: GameState["players"][number]["pantheon"][number],
    ): entry is GameState["players"][number]["pantheon"][number] & {
      card: CardInstance;
    } =>
      !!entry.card &&
      entry.faceUp &&
      !entry.isMinor &&
      templates[entry.card.templateId]?.cardType === "Major Arcana" &&
      templates[entry.card.templateId]?.name !== "The Fool";
    const majorArcanaInPantheon = (
      entry: GameState["players"][number]["pantheon"][number],
    ): entry is GameState["players"][number]["pantheon"][number] & {
      card: CardInstance;
    } =>
      !!entry.card &&
      !entry.isMinor &&
      templates[entry.card.templateId]?.cardType === "Major Arcana" &&
      templates[entry.card.templateId]?.name !== "The Fool";
    const opponentChoiceList = () => {
      const cardName = selection.name;
      const choices = opponents.filter((opponent) => {
        if (cardName === "The Assassin" || cardName === "The High Priestess") {
          return opponent.handCount > 0;
        }
        if (cardName === "The Abyss" && selection.source === "pantheon") {
          return opponent.hasCommander;
        }
        if (cardName === "Envy" && selection.source === "pantheon") {
          return opponent.hasCommander;
        }
        return true;
      });
      return choices.length ? (
        <div className="effect-target-opponents">
          {choices.map((opponent) => (
            <button
              type="button"
              className="opponent-card"
              data-color={playerColorIndex(opponent.id)}
              key={opponent.id}
              onClick={() => chooseOpponent(opponent.id)}
            >
              <strong>{opponent.nickname}</strong>
              <p>
                {opponent.handCount} cards in hand · {opponent.pantheon.length} in Pantheon
              </p>
            </button>
          ))}
        </div>
      ) : (
        <p className="modal-intro">There are no eligible opponents for this effect.</p>
      );
    };
    switch (selection.mode) {
      case "opponent":
        return opponentChoiceList();
      case "columns":
        return (
          <div className="effect-target-groups">
            {opponents.map((opponent) => (
              <section className="effect-target-group" key={opponent.id}>
                <h3>{opponent.nickname}</h3>
                <div className="effect-column-options">
                  {SUITS.map((suit) => (
                    <div className="effect-column-option" key={suit}>
                      <button
                        type="button"
                        className="effect-column-select"
                        onClick={() =>
                          resolveTargetSelection(selection, {
                            targetPlayerId: opponent.id,
                            targetColumn: suit,
                          })
                        }
                      >
                        <strong>{suit}</strong>
                        <span>
                          {opponent.fieldColumns[suit].length} card
                          {opponent.fieldColumns[suit].length === 1 ? "" : "s"}
                        </span>
                      </button>
                      <div className="effect-column-cards">
                        {opponent.fieldColumns[suit].map((card) => (
                          <CardSprite key={card.instanceId} template={template(card)} compact />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        );
      case "lovers": {
        const groups = opponentCardGroups(faceUpMajorArcanaInPantheon);
        return groups.length ? (
          <div className="effect-target-groups">
            {groups.map(({ opponent, cards }) => (
              <section className="effect-target-group" key={opponent.id}>
                <h3>{opponent.nickname}</h3>
                <div className="effect-target-cards">
                  {cards.map((entry) =>
                    cardOption(entry.card!, () =>
                      chooseCard(entry.card!, {
                        targetPlayerId: opponent.id,
                        targetCardId: entry.card!.instanceId,
                      }),
                    ),
                  )}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <p className="modal-intro">No face up Major Arcana can be swapped.</p>
        );
      }
      case "world": {
        const cards =
          local?.pantheon.filter(
            (entry) =>
              entry.card.instanceId !== selection.cardInstanceId &&
              templates[entry.card.templateId]?.cardType === "Major Arcana" &&
              templates[entry.card.templateId]?.name !== "The Fool",
          ) ?? [];
        return cards.length ? (
          <div className="effect-target-cards">
            {cards.map((entry) =>
              cardOption(entry.card, () =>
                chooseCard(entry.card, { targetCardId: entry.card.instanceId }),
              ),
            )}
          </div>
        ) : (
          <p className="modal-intro">There are no other Major Arcana in your Pantheon to flip.</p>
        );
      }
      case "own-pantheon": {
        const cards =
          local?.pantheon.filter(
            (entry) => entry.faceUp && templates[entry.card.templateId]?.name !== "The Fool",
          ) ?? [];
        return cards.length ? (
          <div className="effect-target-cards">
            {cards.map((entry) =>
              cardOption(entry.card, () =>
                chooseCard(entry.card, { targetCardId: entry.card.instanceId }),
              ),
            )}
          </div>
        ) : (
          <p className="modal-intro">
            There are no eligible face up cards in your Pantheon to turn down.
          </p>
        );
      }
      case "wounded": {
        if (!selection.selectedCardId) {
          const opponents = local
            ? state.players.filter((opponent) => opponent.id !== local.id)
            : [];
          return (
            <div className="effect-target-opponents">
              {opponents.map((opponent) => (
                <button
                  type="button"
                  className="opponent-card"
                  data-color={playerColorIndex(opponent.id)}
                  key={opponent.id}
                  onClick={() =>
                    setPendingTargetSelection({
                      ...selection,
                      selectedCardId: opponent.id,
                    })
                  }
                >
                  <strong>{opponent.nickname}</strong>
                  <p>
                    {opponent.handCount} cards in hand · {opponent.pantheon.length} in Pantheon
                  </p>
                </button>
              ))}
            </div>
          );
        }
        // Second Propmt
        const commanders =
          local?.hand.filter((card) => templates[card.templateId]?.cardType === "Major Arcana") ??
          [];
        return commanders.length ? (
          <>
            <p className="modal-intro">Choose a Commander to summon from your hand.</p>
            <div className="effect-target-cards">
              {commanders.map((card) =>
                cardOption(card, () =>
                  resolveTargetSelection(selection, {
                    targetPlayerId: selection.selectedCardId,
                    commanderChoiceId: card.instanceId,
                  }),
                ),
              )}
            </div>
          </>
        ) : (
          <p className="modal-intro">There are no Major Arcana in your hand.</p>
        );
      }
      case "pantheon-pair": {
        const ownChoices =
          local?.pantheon.filter(
            (entry) =>
              entry.faceUp &&
              templates[entry.card.templateId]?.cardType === "Major Arcana" &&
              templates[entry.card.templateId]?.name !== "The Fool" &&
              // Temperance cannot choose itself
              templates[entry.card.templateId]?.name !== "Temperance",
          ) ?? [];
        if (!selection.selectedCardId) {
          return ownChoices.length ? (
            <>
              <p className="modal-intro">First, choose a face up Major Arcana in your Pantheon.</p>
              <div className="effect-target-cards">
                {ownChoices.map((entry) =>
                  cardOption(entry.card, () =>
                    setPendingTargetSelection({
                      ...selection,
                      selectedCardId: entry.card.instanceId,
                    }),
                  ),
                )}
              </div>
            </>
          ) : (
            <p className="modal-intro">
              You have no eligible face up Major Arcana in your Pantheon.
            </p>
          );
        }
        const groups = opponentCardGroups(majorArcanaInPantheon);
        return groups.length ? (
          <>
            <p className="modal-intro">Now choose a Major Arcana in an opponent's Pantheon.</p>
            <div className="effect-target-groups">
              {groups.map(({ opponent, cards }) => (
                <section className="effect-target-group" key={opponent.id}>
                  <h3>{opponent.nickname}</h3>
                  <div className="effect-target-cards">
                    {cards.map((entry) =>
                      cardOption(entry.card!, () =>
                        resolveTargetSelection(selection, {
                          targetPlayerId: opponent.id,
                          targetCardId: selection.selectedCardId,
                          choice: entry.card!.instanceId,
                        }),
                      ),
                    )}
                  </div>
                </section>
              ))}
            </div>
          </>
        ) : (
          <p className="modal-intro">No opponent has an eligible Major Arcana.</p>
        );
      }
      case "hand": {
        const cards = local?.hand ?? [];
        return cards.length ? (
          <div className="effect-target-cards">
            {cards.map((card) =>
              cardOption(card, () =>
                chooseCard(
                  card,
                  selection.name === "Time" ||
                    selection.name === "The Wounded" ||
                    selection.name === "Hope"
                    ? { commanderChoiceId: card.instanceId }
                    : { targetCardId: card.instanceId },
                ),
              ),
            )}
          </div>
        ) : (
          <p className="modal-intro">There are no eligible cards in your hand to choose.</p>
        );
      }
      case "hand-multi":
        return (
          <>
            <p className="modal-intro">
              Select any Major Arcana in your hand to destroy, or continue without selecting one.
            </p>
            <div className="effect-target-cards">
              {local?.hand.map((card) =>
                cardOption(card, () =>
                  setSelectionCardIds((current) =>
                    current.includes(card.instanceId)
                      ? current.filter((id) => id !== card.instanceId)
                      : [...current, card.instanceId],
                  ),
                ),
              )}
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  setPendingTargetSelection(null);
                  setSelectionCardIds([]);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => submitSelectedIds()}
              >
                Continue
                {selectionCardIds.length ? ` · Destroy ${selectionCardIds.length}` : ""}
              </button>
            </div>
          </>
        );
      case "discard":
        return state.majorDiscard.length ? (
          <div className="effect-target-cards">
            {state.majorDiscard.map((card) =>
              cardOption(card, () => chooseCard(card, { targetCardId: card.instanceId })),
            )}
          </div>
        ) : (
          <p className="modal-intro">The Major Arcana discard pile is empty.</p>
        );
      case "field":
        return local ? (
          <div className="effect-target-cards">
            {fieldColumnsCardsFor(local).map(({ card }) =>
              cardOption(card, () => chooseCard(card, { targetCardId: card.instanceId })),
            )}
          </div>
        ) : null;
      case "own-field-multi": {
        const cards = local ? fieldColumnsCardsFor(local) : [];
        const max = cards.length;
        return (
          <>
            <p className="modal-intro">
              {selection.name === "The Hanged Man"
                ? "Select any number of Minor Arcana in your field to destroy and deploy replacements."
                : "Select Minor Arcana in your Field to destroy."}
            </p>
            //TODO: Change this with a select-from-field
            <div className="effect-target-cards">
              {cards.map(({ card }) =>
                cardOption(card, () =>
                  setSelectionCardIds((current) =>
                    current.includes(card.instanceId)
                      ? current.filter((id) => id !== card.instanceId)
                      : current.length < max
                        ? [...current, card.instanceId]
                        : current,
                  ),
                ),
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="button button-primary" onClick={submitSelectedIds}>
                {selection.name === "The Hanged Man"
                  ? `Destroy ${selectionCardIds.length} and deploy the same number`
                  : `Destroy ${selectionCardIds.length} card${selectionCardIds.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </>
        );
      }
      case "opponents-field-multi": {
        const cards = opponents.flatMap((opponent) =>
          fieldColumnsCardsFor(opponent).map(({ card, suit }) => ({
            card,
            suit,
            opponent,
          })),
        );
        return (
          //TODO: Remove?
          <>
            <p className="modal-intro">
              Select up to two Minor Arcana of your opponents to destroy.
            </p>
            <div className="effect-target-groups">
              {opponents.map((opponent) => {
                const targetCards = cards.filter((entry) => entry.opponent.id === opponent.id);
                return (
                  <section className="effect-target-group" key={opponent.id}>
                    <h3>{opponent.nickname}</h3>
                    <div className="effect-target-cards">
                      {targetCards.map(({ card }) =>
                        cardOption(card, () =>
                          setSelectionCardIds((current) =>
                            current.includes(card.instanceId)
                              ? current.filter((id) => id !== card.instanceId)
                              : current.length < 2
                                ? [...current, card.instanceId]
                                : current,
                          ),
                        ),
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
            <div className="modal-actions">
              <button type="button" className="button button-primary" onClick={submitSelectedIds}>
                Resolve Effect
                {selectionCardIds.length ? ` · Destroy ${selectionCardIds.length}` : ""}
              </button>
            </div>
          </>
        );
      }
      //TODO: Remove?
      case "move-field-card":
        if (!selection.selectedCardId) {
          return local ? (
            <>
              <p className="modal-intro">Choose a Minor Arcana in your Columns to move.</p>
              <div className="effect-target-cards">
                {fieldColumnsCardsFor(local).map(({ card }) =>
                  cardOption(card, () =>
                    setPendingTargetSelection({
                      ...selection,
                      selectedCardId: card.instanceId,
                    }),
                  ),
                )}
              </div>
            </>
          ) : null;
        }
        return (
          <>
            <p className="modal-intro">Choose a different column for the selected Minor Arcana.</p>
            <div className="effect-column-options">
              {SUITS.filter(
                (suit) =>
                  !local?.fieldColumns[suit].some(
                    (card) => card.instanceId === selection.selectedCardId,
                  ),
              ).map((suit) => (
                <button
                  type="button"
                  className="effect-column-option effect-column-option-eligible suit-card"
                  data-suit={suit.toLowerCase()}
                  key={suit}
                  onClick={() =>
                    resolveTargetSelection(selection, {
                      targetCardId: selection.selectedCardId,
                      targetColumn: suit,
                    })
                  }
                >
                  <strong>{suit}</strong>
                </button>
              ))}
            </div>
          </>
        );
      case "suit":
        return (
          <div className="effect-choose-suit">
            {SUITS.map((suit) => (
              <button
                type="button"
                className="suit-card"
                data-suit={suit.toLowerCase()}
                key={suit}
                onClick={() => resolveTargetSelection(selection, { targetSuit: suit })}
              >
                <strong>{suit}</strong>
              </button>
            ))}
          </div>
        );
    }
  };

  return (
    <>
      <ModalPresence>
        {prompt && !fatePrompt && !replacementPrompt && (
          <Modal
            title={prompt.title}
            onClose={() => {}}
            wide={prompt.type === "commander" && prompt.data?.source === "betrayal"}
          >
            {prompt.type === "turn-order" ? (
              <>
                {nextTurnOrderPosition >= 0 && (
                  <p className="modal-intro">
                    Choose the player who will go{" "}
                    {["first", "second", "third", "fourth"][nextTurnOrderPosition]}.
                  </p>
                )}
                {nextTurnOrderPosition === -1 && (
                  <p className="modal-intro">You have selected the turn order for this Round.</p>
                )}
                <div className="effect-target-opponents">
                  {prompt.options?.map((opponent) => {
                    const position = playerTurnOrderArray.indexOf(opponent.id);
                    return (
                      <button
                        type="button"
                        className="opponent-card turn-order-option"
                        data-color={playerColorIndex(opponent.id)}
                        aria-pressed={position >= 0}
                        onClick={() => selectTurnOrderPlayer(opponent.id)}
                        key={opponent.id}
                      >
                        <strong>{`${position < 0 ? "" : position + 1 + "."} ${opponent.label}`}</strong>
                      </button>
                    );
                  })}
                </div>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="button button-primary"
                    // Some players still need to be placed in the turn order
                    disabled={playerTurnOrderArray.some((playerId) => playerId === null)}
                    onClick={() =>
                      submitPrompt(
                        playerTurnOrderArray.filter(
                          (playerId): playerId is string => playerId !== null,
                        ),
                      )
                    }
                  >
                    Confirm turn order
                  </button>
                </div>
              </>
            ) : prompt.type === "column" ? (
              <div className="effect-choose-suit">
                {prompt.options?.map((suit) => (
                  <button
                    type="button"
                    className="suit-card"
                    data-suit={suit.id.toLowerCase()}
                    onClick={() => submitPrompt(suit.id)}
                    key={suit.id}
                  >
                    <strong>{suit.label}</strong>
                  </button>
                ))}
              </div>
            ) : prompt.type === "suit" ? (
              <div className="effect-choose-suit">
                {prompt.options?.map((suit) => (
                  <button
                    type="button"
                    className="suit-card"
                    data-suit={suit.id.toLowerCase()}
                    onClick={() => submitPrompt(suit.id)}
                    key={suit.id}
                  >
                    <strong>{suit.label}</strong>
                  </button>
                ))}
              </div>
            ) : prompt.type === "commander" ? (
              <>
                <div className="effect-target-cards">
                  {prompt.options?.map((card) => {
                    const targetCard = local?.hand.find((item) => item.instanceId === card.id);
                    return (
                      <div className="effect-target-card" key={card.id}>
                        <CardSprite
                          template={template(targetCard)}
                          onClick={() => {
                            submitPrompt(card.id);
                            setPromptChoices([]);
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="modal-actions">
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
              </>
            ) : prompt.type === "choice" && prompt.data?.source === "discard-after-draw" ? (
              <div className="effect-target-cards">
                {prompt.options?.map((option) => {
                  const card = local?.hand.find((item) => item.instanceId === option.id);
                  return (
                    <div className="effect-target-card" key={option.id}>
                      <CardSprite
                        template={template(card)}
                        onClick={() => {
                          submitPrompt(option.id);
                          setPromptChoices([]);
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="prompt-options">
                  {prompt.options?.map((option) => (
                    <button
                      className="button button-secondary"
                      onClick={() => submitPrompt(option.id)}
                      key={option.id}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {inspectPile && (
          <Modal
            title={
              inspectPile === "major"
                ? `Major Arcana Discard Pile (${selectedDiscard.length} Cards)`
                : inspectPile === "minor"
                  ? `Minor Arcana Discard Pile (${selectedDiscard.length} Cards)`
                  : `Purged Major Arcana (${selectedDiscard.length} Cards)`
            }
            onClose={() => setInspectPile(null)}
            wide
          >
            <div className="discard-pile-view">
              <div className="discard-pile-instructions">
                <span>Hover any card to view it.</span>
              </div>
              <div className="pile-viewer">
                {selectedDiscard.length ? (
                  selectedDiscard.map((card) => (
                    <CardSprite
                      template={card.template}
                      className={
                        inspectPile === "major" ? "pile-card-cell-major" : "pile-card-cell-minor"
                      }
                      selected={selectedCard === card.instanceId}
                    />
                  ))
                ) : (
                  <div className="empty-state">
                    <span className="empty-pile-glyph">▤</span>
                    <b>This pile is empty.</b>
                  </div>
                )}
              </div>
              <div className="modal-actions">
                <button className="button button-primary" onClick={() => setInspectPile(null)}>
                  Close Discard Pile
                </button>
              </div>
            </div>
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {inspectOpponentPantheon &&
          (() => {
            const opponent = opponents.find((player) => player.id === inspectOpponentPantheon);
            if (!opponent) {
              return null;
            }
            return (
              <Modal
                title={`${opponent.nickname}'s Pantheon (${opponent.pantheon.length})`}
                onClose={() => setInspectOpponentPantheon(null)}
                wide
              >
                <div className="discard-pile-view">
                  <div className="discard-pile-instructions">
                    <span>Cards currently in this Pantheon. Face down cards are hidden.</span>
                    <span className="discard-pile-count">{opponent.pantheon.length} cards</span>
                  </div>
                  <div className="pile-viewer opponent-pantheon-viewer">
                    {opponent.pantheon.length ? (
                      opponent.pantheon.map((entry, index) => {
                        const cardTemplate = entry.card
                          ? templates[entry.card.templateId]
                          : undefined;
                        return (
                          <div
                            className="pile-card-cell"
                            key={entry.card?.instanceId ?? `hidden-${index}`}
                          >
                            <CardSprite
                              template={cardTemplate}
                              faceDown={!entry.faceUp}
                              backType={entry.isMinor ? "minor" : "major"}
                            />
                            <small className="pile-card-subtitle">
                              {entry.faceUp
                                ? cardTemplate
                                  ? `${cardTemplate.cardType}${cardTemplate.suit ? ` · ${cardTemplate.suit}` : ""}`
                                  : "Card details unavailable"
                                : "Hidden"}
                            </small>
                          </div>
                        );
                      })
                    ) : (
                      <div className="empty-state">
                        <span className="empty-pile-glyph">♛</span>
                        <b>This Pantheon is empty.</b>
                        <small>Winning rounds adds cards to a Pantheon.</small>
                      </div>
                    )}
                  </div>
                  <div className="modal-actions">
                    <button
                      className="button button-primary"
                      onClick={() => setInspectOpponentPantheon(null)}
                    >
                      Close Pantheon
                    </button>
                  </div>
                </div>
              </Modal>
            );
          })()}
      </ModalPresence>
      <ModalPresence>
        {pendingTargetSelection &&
          !screenSelectionMode &&
          (pendingTargetSelection.name === "Mind" ? (
            <MindEffectModal
              cards={state.majorDiscard}
              templates={templates}
              onChoose={beginMindCopySelection}
              onClose={() => {
                setPendingTargetSelection(null);
                setSelectionCardIds([]);
              }}
            />
          ) : (
            <Modal
              title={`Choose for ${pendingTargetSelection.name}`}
              wide={
                pendingTargetSelection.mode !== "opponent" &&
                pendingTargetSelection.mode !== "wounded" &&
                pendingTargetSelection.mode !== "suit" &&
                pendingTargetSelection.mode !== "move-field-card"
              }
              onClose={() => {
                setPendingTargetSelection(null);
                setSelectionCardIds([]);
              }}
            >
              <p className="modal-intro">{pendingTargetSelection.effect}</p>
              {renderTargetSelectionContent()}
            </Modal>
          ))}
      </ModalPresence>
      <ModalPresence>
        {pendingPantheonActivation && (
          <Modal
            title={`Activate ${pendingPantheonActivation.name}'s Pantheon effect?`}
            onClose={() => setPendingPantheonActivation(null)}
            wide
          >
            <p className="modal-intro">{pendingPantheonActivation.effect}</p>
            <p className="warning-copy">Resolving this effect will turn the card face down.</p>
            <div className="modal-actions">
              <button
                className="button button-secondary"
                onClick={() => setPendingPantheonActivation(null)}
              >
                Cancel
              </button>
              <button
                className="button button-primary"
                onClick={() => {
                  const sourceName = pendingPantheonActivation.name;
                  emit({
                    type: "resolve-pantheon",
                    cardInstanceId: pendingPantheonActivation.cardInstanceId,
                    targetPlayerId: selectedTarget || undefined,
                    targetCardId: ["Temperance", "The World"].includes(sourceName)
                      ? (selectedOwnPantheon ?? undefined)
                      : selectedCard || undefined,
                    targetSuit: selectedSuit,
                    targetColumn: selectedColumn,
                    choice:
                      sourceName === "Temperance"
                        ? (selectedOpponentPantheon ?? undefined)
                        : (selectedCommander ?? selectedEffectChoice),
                    selectedCardIds: selectedIds,
                  });
                  setPendingPantheonActivation(null);
                }}
              >
                Activate Effect
              </button>
            </div>
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {unresolvedModal && (
          <Modal title="Unresolved Effects" onClose={() => setUnresolvedModal(false)}>
            <p className="warning-copy">
              You still have unresolved card effects available! Are you sure you want to end your
              turn without resolving them?
            </p>
            <div className="modal-actions">
              <button className="button button-secondary" onClick={() => setUnresolvedModal(false)}>
                Go Back
              </button>
              <button
                className="button button-danger"
                onClick={() => {
                  setUnresolvedModal(false);
                  emit({ type: "end-turn" });
                }}
              >
                End Turn Anyway
              </button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </>
  );
}
