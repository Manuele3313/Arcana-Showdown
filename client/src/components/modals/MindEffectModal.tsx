import type { CardInstance, CardTemplate, MindCopySelection } from "@arcana-showdown/shared";
import { CardSprite } from "../CardSprite";
import { Modal } from "./Modal";

interface MindEffectModalProps {
  cards: CardInstance[];
  templates: Record<string, CardTemplate>;
  onChoose: (selection: MindEffectSelection) => void;
  onClose: () => void;
}

export type MindEffectSelection = MindCopySelection;

export function MindEffectModal({ cards, templates, onChoose, onClose }: MindEffectModalProps) {
  return (
    <Modal title="Choose an effect to copy with Mind" onClose={onClose} wide>
      <p className="modal-intro">
        Choose a discarded Major Arcana and the type of effect for Mind to copy.
      </p>
      {cards.length ? (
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
                      onClick={() => onChoose({ targetCardId: card.instanceId, choice: "instant" })}
                    >
                      Instant
                    </button>
                  )}
                  {template?.pantheonEffect && (
                    <button
                      type="button"
                      className="mind-effect-button mind-effect-button-pantheon"
                      onClick={() =>
                        onChoose({ targetCardId: card.instanceId, choice: "pantheon" })
                      }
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
