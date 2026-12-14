import { useState } from "react";
import type { CardInstance, CardTemplate } from "@arcana-showdown/shared";
import { CardSprite } from "../CardSprite";
import { Modal } from "./Modal";

type MindEffectChoice = "instant" | "pantheon";

interface MindEffectModalProps {
  cards: CardInstance[];
  hand: CardInstance[];
  templates: Record<string, CardTemplate>;
  onChoose: (selection: MindEffectSelection) => void;
  onClose: () => void;
}

interface MindEffectSelection {
  targetCardId: string;
  choice: MindEffectChoice;
  commanderChoiceId?: string;
}

export function MindEffectModal({
  cards,
  hand,
  templates,
  onChoose,
  onClose,
}: MindEffectModalProps) {
  const [pendingTime, setPendingTime] = useState<{
    targetCardId: string;
    choice: MindEffectChoice;
  } | null>(null);

  const chooseEffect = (card: CardInstance, choice: MindEffectChoice) => {
    if (choice === "instant" && templates[card.templateId]?.name === "Time") {
      setPendingTime({ targetCardId: card.instanceId, choice });
      return;
    }
    onChoose({ targetCardId: card.instanceId, choice });
  };

  return (
    <Modal title="Choose an effect to copy with Mind" onClose={onClose} wide>
      <p className="modal-intro">
        Choose a discarded Major Arcana and the type of effect for Mind to copy.
      </p>
      {pendingTime ? (
        hand.length ? (
          <div className="effect-target-cards">
            {hand.map((card) => (
              <div className="effect-target-card" key={card.instanceId}>
                <CardSprite template={templates[card.templateId]} />
                <button
                  type="button"
                  onClick={() =>
                    onChoose({
                      ...pendingTime,
                      commanderChoiceId: card.instanceId,
                    })
                  }
                >
                  Choose as Commander
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="modal-intro">There are no eligible cards in your hand to choose.</p>
        )
      ) : cards.length ? (
        <div className="effect-target-cards">
          {cards.map((card) => {
            const template = templates[card.templateId];

            return (
              <div className="effect-target-card mind-effect-card" key={card.instanceId}>
                <CardSprite template={template} />
                <div className="mind-effect-actions">
                  {template?.instantEffect && (
                    <button
                      type="button"
                      className="mind-effect-button mind-effect-button-instant"
                      onClick={() => chooseEffect(card, "instant")}
                    >
                      Instant
                    </button>
                  )}
                  {template?.pantheonEffect && (
                    <button
                      type="button"
                      className="mind-effect-button mind-effect-button-pantheon"
                      onClick={() => chooseEffect(card, "pantheon")}
                    >
                      Pantheon
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty-state">
          <span className="empty-pile-glyph">▤</span>
          <b>No Major Arcana to choose from.</b>
          <small>The Major Arcana discard pile is empty.</small>
        </div>
      )}
    </Modal>
  );
}
