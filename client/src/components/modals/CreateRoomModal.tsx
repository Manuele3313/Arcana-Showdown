import { Plus, Users } from "lucide-react";
import { Modal } from "./Modal";

export function CreateRoomModal({
  target,
  setTarget,
  isPublic,
  setIsPublic,
  onClose,
  onCreate,
}: {
  target: 2 | 3 | 4;
  setTarget: (value: 2 | 3 | 4) => void;
  isPublic: boolean;
  setIsPublic: (value: boolean) => void;
  onClose: () => void;
  onCreate: () => void;
}) {
  return (
    <Modal title="Create a Room" onClose={onClose}>
      <p className="modal-intro">Set the table for your next showdown.</p>
      <label className="field-label">PLAYER COUNT</label>
      <div className="choice-cards">
        {([2, 3, 4] as const).map((count) => (
          <button
            className={`choice-card ${target === count ? "choice-active" : ""}`}
            onClick={() => setTarget(count)}
            key={count}
          >
            <Users size={17} />
            <strong>{count} Players</strong>
            <small>
              {count === 2 ? 5 : count === 3 ? 4 : 3} Pantheon cards to win
            </small>
          </button>
        ))}
      </div>
      <label className="field-label">VISIBILITY</label>
      <div className="segmented">
        <button
          className={isPublic ? "segment-active" : ""}
          onClick={() => setIsPublic(true)}
        >
          Public table
        </button>
        <button
          className={!isPublic ? "segment-active" : ""}
          onClick={() => setIsPublic(false)}
        >
          Private invite
        </button>
      </div>
      <div className="modal-actions">
        <button className="button button-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="button button-primary" onClick={onCreate}>
          <Plus size={15} /> Create Room
        </button>
      </div>
    </Modal>
  );
}
