import type { Dispatch, SetStateAction } from "react";
import { SUITS, type CardInstance, type CardTemplate, type GameAction, type GameState, type Suit } from "@arcana-showdown/shared";
import { Users } from "lucide-react";
import { CardSprite } from "../CardSprite";
import { Modal, ModalPresence } from "./Modal";
import type { PendingPantheonActivation, PendingTargetSelection, TargetResolution } from "../../types/effects";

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
  setSelectedCard,
  toggleSelected,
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
  onLeave,
}: GameDialogsProps) {
  const fieldCardsFor = (player: { field: Record<Suit, CardInstance[]> }) =>
    SUITS.flatMap((suit) => player.field[suit].map((card) => ({ card, suit })));
  const fieldCountFor = (player: { field: Record<Suit, CardInstance[]> }) =>
    SUITS.reduce((count, suit) => count + player.field[suit].length, 0);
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
    if (!pendingTargetSelection) return;
    resolveTargetSelection(pendingTargetSelection, {
      selectedCardIds: selectionCardIds,
    });
  };
  const renderTargetSelectionContent = () => {
    const selection = pendingTargetSelection;
    if (!selection) return null;
    const chooseCard = (
      card: CardInstance,
      target: {
        cardInstanceId?: string;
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
    const eligibleMajorPantheonCard = (
      entry: GameState["players"][number]["pantheon"][number],
    ): entry is GameState["players"][number]["pantheon"][number] & {
      card: CardInstance;
    } =>
      !!entry.card &&
      entry.faceUp &&
      !entry.isMinor &&
      templates[entry.card.templateId]?.name !== "The Fool";
    const visiblePantheonCard = (
      entry: GameState["players"][number]["pantheon"][number],
    ): entry is GameState["players"][number]["pantheon"][number] & {
      card: CardInstance;
    } => !!entry.card && entry.faceUp;
    const opponentChoiceList = () => {
      const key = selection.name.toLowerCase().replace(/[^a-z]/g, "");
      const choices = opponents.filter((opponent) => {
        if (key === "theassassin" || key === "thehighpriestess")
          return opponent.handCount > 0;
        if (key === "theabyss") return opponent.hasCommander;
        if (key === "envy" && selection.source === "pantheon") {
          return (
            opponent.hasCommander &&
            !opponent.turnEnded &&
            state.turnOrder.includes(opponent.id)
          );
        }
        return true;
      });
      return choices.length ? (
        <div className="effect-target-opponents">
          {choices.map((opponent) => (
            <button
              type="button"
              className={`opponent-card player-color-${playerColorIndex(opponent.id)}`}
              key={opponent.id}
              onClick={() => chooseOpponent(opponent.id)}
            >
              <strong>{opponent.nickname}</strong>
              <p>
                {opponent.handCount} cards in hand · {opponent.pantheon.length}{" "}
                in Pantheon
              </p>
            </button>
          ))}
        </div>
      ) : (
        <p className="modal-intro">
          There are no eligible opponents for this effect.
        </p>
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
                          {opponent.field[suit].length} card
                          {opponent.field[suit].length === 1 ? "" : "s"}
                        </span>
                      </button>
                      <div className="effect-column-cards">
                        {opponent.field[suit].map((card) => (
                          <CardSprite
                            key={card.instanceId}
                            template={template(card)}
                            compact
                            topHalf
                          />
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
        const blockedByFool = template(local?.commander)?.name === "The Fool";
        const groups = blockedByFool
          ? []
          : opponentCardGroups(eligibleMajorPantheonCard);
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
          <p className="modal-intro">
            No eligible face-up Major Arcana can be swapped.
          </p>
        );
      }
      case "world": {
        const cards =
          local?.pantheon.filter(
            (entry) =>
              !entry.faceUp &&
              entry.card.instanceId !== selection.cardInstanceId &&
              templates[entry.card.templateId]?.cardType === "Major Arcana",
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
            There are no face-down Major Arcana in your Pantheon to turn
            face-up.
          </p>
        );
      }
      case "justice": {
        const localFieldCount = local ? fieldCountFor(local) : 0;
        const groups = opponentCardGroups(visiblePantheonCard);
        const eligible = groups.filter(
          ({ opponent }) => fieldCountFor(opponent) > localFieldCount,
        );
        return eligible.length ? (
          <div className="effect-target-groups">
            {eligible.map(({ opponent, cards }) => (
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
          <p className="modal-intro">
            No opponent has more Minor Arcana in their Field and a visible
            Pantheon card to target.
          </p>
        );
      }
      case "pantheon-pair": {
        const ownChoices =
          local?.pantheon.filter(
            (entry) =>
              entry.faceUp &&
              templates[entry.card.templateId]?.cardType === "Major Arcana" &&
              templates[entry.card.templateId]?.name !== "The Fool",
          ) ?? [];
        if (!selection.selectedCardId) {
          return ownChoices.length ? (
            <>
              <p className="modal-intro">
                First, choose a face-up Major Arcana in your Pantheon.
              </p>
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
              You have no eligible face-up Major Arcana in your Pantheon.
            </p>
          );
        }
        const groups = opponentCardGroups(eligibleMajorPantheonCard);
        return groups.length ? (
          <>
            <p className="modal-intro">
              Now choose a face-up Major Arcana in an opponent's Pantheon.
            </p>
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
          <p className="modal-intro">
            No opponent has an eligible face-up Major Arcana.
          </p>
        );
      }
      case "hand": {
        const cards =
          local?.hand.filter(
            (card) =>
              selection.name !== "Hope" || !!template(card)?.instantEffect,
          ) ?? [];
        return cards.length ? (
          <div className="effect-target-cards">
            {cards.map((card) =>
              cardOption(card, () =>
                chooseCard(
                  card,
                  selection.name === "The Magician"
                    ? { choice: card.instanceId }
                    : selection.name === "Hope"
                      ? { cardInstanceId: card.instanceId, choice: "instant" }
                      : { targetCardId: card.instanceId },
                ),
              ),
            )}
          </div>
        ) : (
          <p className="modal-intro">
            There are no eligible cards in your hand to choose.
          </p>
        );
      }
      case "hand-multi":
        return (
          <>
            <p className="modal-intro">
              Select any Major Arcana in your hand to destroy, or continue
              without selecting one.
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
                {selectionCardIds.length
                  ? ` · Destroy ${selectionCardIds.length}`
                  : ""}
              </button>

            </div>
          </>
        );
      case "discard":
        return state.majorDiscard.length ? (
          <div className="effect-target-cards">
            {state.majorDiscard.map((card) =>
              cardOption(card, () =>
                chooseCard(card, { targetCardId: card.instanceId }),
              ),
            )}
          </div>
        ) : (
          <p className="modal-intro">The Major Arcana discard pile is empty.</p>
        );
      case "field":
        return local ? (
          <div className="effect-target-cards">
            {fieldCardsFor(local).map(({ card }) =>
              cardOption(card, () =>
                chooseCard(card, { targetCardId: card.instanceId }),
              ),
            )}
          </div>
        ) : null;
      case "own-field-multi": {
        const cards = local ? fieldCardsFor(local) : [];
        const countRequired = selection.name === "The Devil" ? 3 : 1;
        const max = selection.name === "The Devil" ? 3 : cards.length;
        return (
          <>
            <p className="modal-intro">
              {selection.name === "The Devil"
                ? "Select exactly three Minor Arcana in your Field."
                : "Select Minor Arcana in your Field to destroy."}
            </p>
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
              <button
                type="button"
                className="button button-primary"
                disabled={selectionCardIds.length < countRequired}
                onClick={submitSelectedIds}
              >
                Destroy {selectionCardIds.length} card
                {selectionCardIds.length === 1 ? "" : "s"}
              </button>
            </div>
          </>
        );
      }
      case "opponents-field-multi": {
        const cards = opponents.flatMap((opponent) =>
          fieldCardsFor(opponent).map(({ card, suit }) => ({
            card,
            suit,
            opponent,
          })),
        );
        return (
          <>
            <p className="modal-intro">
              Select up to two Minor Arcana in opponents' Fields.
            </p>
            <div className="effect-target-groups">
              {opponents.map((opponent) => {
                const targetCards = cards.filter(
                  (entry) => entry.opponent.id === opponent.id,
                );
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
              <button
                type="button"
                className="button button-primary"
                onClick={submitSelectedIds}
              >
                Resolve Effect
                {selectionCardIds.length
                  ? ` · Destroy ${selectionCardIds.length}`
                  : ""}
              </button>
            </div>
          </>
        );
      }
      case "move-field-card":
        if (!selection.selectedCardId) {
          return local ? (
            <>
              <p className="modal-intro">
                Choose a Minor Arcana in your Field to move.
              </p>
              <div className="effect-target-cards">
                {fieldCardsFor(local).map(({ card }) =>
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
            <p className="modal-intro">
              Choose a different column for the selected Minor Arcana.
            </p>
            <div className="effect-column-options">
              {SUITS.filter(
                (suit) =>
                  !local?.field[suit].some(
                    (card) => card.instanceId === selection.selectedCardId,
                  ),
              ).map((suit) => (
                <button
                  type="button"
                  className="effect-column-option effect-column-option-eligible"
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
          <div className="effect-target-opponents">
            {SUITS.map((suit) => (
              <button
                type="button"
                className="opponent-card"
                key={suit}
                onClick={() =>
                  resolveTargetSelection(selection, { targetSuit: suit })
                }
              >
                <strong>{suit}</strong>
                <small>Choose this suit</small>
              </button>
            ))}
          </div>
        );
      case "wrath":
        return (
          <div className="effect-target-opponents">
            <button
              type="button"
              className="opponent-card"
              onClick={() =>
                resolveTargetSelection(selection, { choice: "destroy" })
              }
            >
              <strong>Destroy your hand</strong>
              <small>Destroy all Major Arcana in your hand for points.</small>
            </button>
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
            wide={
              prompt.type === "choice" &&
              prompt.data?.source === "discard-after-draw"
            }
          >
            {prompt.type === "commander" ? (
              <>
                <div className="commander-prompt-options">
                  {prompt.options?.map((option) => {
                    const card = local?.hand.find(
                      (item) => item.instanceId === option.id,
                    );
                    return (

                      <button
                        type="button"
                        className={`commander-prompt-card ${promptChoices[0] === option.id ? "commander-prompt-card-selected" : ""}`}
                        onClick={() => setPromptChoices([option.id])}
                        key={option.id}
                      >
                        <CardSprite
                          template={template(card)}
                          selected={promptChoices[0] === option.id}
                        />
                        <span>{option.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="modal-actions">
                  <button
                    className="button button-primary"
                    disabled={!promptChoices[0]}
                    onClick={() => {
                      if (promptChoices[0]) submitPrompt(promptChoices[0]);
                      setPromptChoices([]);
                    }}
                  >
                    Choose Commander
                  </button>
                </div>
              </>
            ) : prompt.type === "choice" &&
              prompt.data?.source === "discard-after-draw" ? (
              <div className="effect-target-cards">
                {prompt.options?.map((option) => {
                  const card = local?.hand.find(
                    (item) => item.instanceId === option.id,
                  );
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
            ) : prompt.type === "scry" ? (
              <>
                <div className="scry-options">
                  {prompt.options?.map((option) => (
                    <button
                      className={`scry-option ${promptChoices.includes(option.id) ? "scry-option-selected" : ""}`}
                      onClick={() => {
                        const count = Number(prompt.data?.choiceCount ?? 1);
                        setPromptChoices((current) =>
                          current.includes(option.id)
                            ? current.filter((id) => id !== option.id)
                            : current.length < count
                              ? [...current, option.id]
                              : current,
                        );
                      }}
                      key={option.id}
                    >
                      <b>{option.label}</b>
                      <small>{option.detail ?? "No effect"}</small>
                    </button>
                  ))}
                </div>
                <div className="modal-actions">
                  <button
                    className="button button-primary"
                    disabled={
                      promptChoices.length !==
                      Math.min(
                        Number(prompt.data?.choiceCount ?? 1),
                        prompt.options?.length ?? 0,
                      )
                    }
                    onClick={() => {
                      submitPrompt(promptChoices);
                      setPromptChoices([]);
                    }}
                  >
                    Deploy selected
                  </button>
                </div>
              </>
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
                {prompt.type === "turn-order" && (
                  <p className="modal-intro">
                    Select each player in their desired turn order, one at a
                    time.
                  </p>
                )}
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
                ? `Major Arcana Discard Pile (${selectedDiscard.length})`
                : inspectPile === "minor"
                  ? `Minor Arcana Discard Pile (${selectedDiscard.length})`
                  : `Purged Major Arcana (${selectedDiscard.length})`
            }
            onClose={() => setInspectPile(null)}
            wide
          >
            <div className="discard-pile-view">
              <div className="discard-pile-instructions">
                <span>
                  Hover any card to view it. Click a card to select or deselect it.
                </span>
                <span className="discard-pile-count">
                  {selectedDiscard.length} cards
                </span>
              </div>
              <div className="pile-viewer">
                {selectedDiscard.length ? (
                  selectedDiscard.map((card) => (
                    <CardSprite
                      template={card.template}
                      className={`pile-card-cell ${selectedCard === card.instanceId ? "selected-pile-card" : ""}`}
                      selected={selectedCard === card.instanceId}
                      onClick={() => {
                        setSelectedCard((current) =>
                          current === card.instanceId ? "" : card.instanceId,
                        );
                        toggleSelected(card.instanceId);
                      }}
                    />
                  ))
                ) : (
                  <div className="empty-state">
                    <span className="empty-pile-glyph">▤</span>
                    <b>This pile is empty.</b>
                    <small>
                      No cards have been discarded to this pile yet.
                    </small>
                  </div>
                )}
              </div>
              <div className="modal-actions">
                {selectedCard &&
                  selectedDiscard.some(
                    (c) => c.instanceId === selectedCard,
                  ) && (
                    <span className="discard-selected-label">
                      Card selected:{" "}
                      <b>
                        {
                          templates[
                            selectedDiscard.find(
                              (c) => c.instanceId === selectedCard,
                            )?.templateId ?? ""
                          ]?.name
                        }
                      </b>
                    </span>
                  )}
                <button
                  className="button button-primary"
                  onClick={() => setInspectPile(null)}
                >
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
            const opponent = opponents.find(
              (player) => player.id === inspectOpponentPantheon,
            );
            if (!opponent) return null;
            return (
              <Modal
                title={`${opponent.nickname}'s Pantheon (${opponent.pantheon.length})`}
                onClose={() => setInspectOpponentPantheon(null)}
                wide
              >
                <div className="discard-pile-view">
                  <div className="discard-pile-instructions">
                    <span>
                      Cards currently in this Pantheon. Face down cards are
                      hidden.
                    </span>
                    <span className="discard-pile-count">
                      {opponent.pantheon.length} cards
                    </span>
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
        {pendingTargetSelection && !screenSelectionMode && (
          <Modal
            title={`Choose for ${pendingTargetSelection.name}`}
            onClose={() => {
              setPendingTargetSelection(null);
              setSelectionCardIds([]);
            }}
            wide={[
              "columns",
              "lovers",
              "world",
              "justice",
              "pantheon-pair",
              "discard",
              "field",
              "own-field-multi",
              "opponents-field-multi",
              "move-field-card",
            ].includes(pendingTargetSelection.mode)}
          >
            <p className="modal-intro">{pendingTargetSelection.effect}</p>
            {renderTargetSelectionContent()}
          </Modal>
        )}
      </ModalPresence>
      <ModalPresence>
        {pendingPantheonActivation && (
          <Modal
            title={`Activate ${pendingPantheonActivation.name}'s Pantheon effect?`}
            onClose={() => setPendingPantheonActivation(null)}
          >
            <p className="modal-intro">{pendingPantheonActivation.effect}</p>
            <p className="warning-copy">
              Activating this effect will turn the card face-down.
            </p>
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
                    targetCardId: [
                      "Temperance",
                      "The Magician",
                      "The World",
                    ].includes(sourceName)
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
          <Modal
            title="Unresolved Effects"
            onClose={() => setUnresolvedModal(false)}
          >
            <p className="warning-copy">
              You still have unresolved card effects available! Are you sure you
              want to end your turn without resolving them?
            </p>
            <div className="modal-actions">
              <button
                className="button button-secondary"
                onClick={() => setUnresolvedModal(false)}
              >
                Go Back
              </button>
              <button
                className="button button-danger"
                onClick={() => {
                  setUnresolvedModal(false);
                  emit({ type: "end-turn", force: true });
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
