import { Plus, Users } from "lucide-react";

export function CreateRoom({
  target,
  setTarget,
  isPublic,
  setIsPublic,
  onCreate,
}: {
  target: 2 | 3 | 4;
  setTarget: (value: 2 | 3 | 4) => void;
  isPublic: boolean;
  setIsPublic: (value: boolean) => void;
  onCreate: () => void;
}) {
  return (
    <section className="create-room">
      <h2>Create a Room</h2>
      <p className="modal-intro">Create a Room for your next showdown.</p>
      <label className="field-label">PLAYER COUNT</label>
      <div className="choice-cards">
        {([2, 3, 4] as const).map((count) => (
          <button
            type="button"
            className={`choice-card ${target === count ? "choice-active" : ""}`}
            onClick={() => setTarget(count)}
            aria-pressed={target === count}
            key={count}
          >
            <Users size={17} />
            <strong>{count} Players</strong>
          </button>
        ))}
      </div>
      <label className="field-label">VISIBILITY</label>
      <div className="segmented">
        <button
          type="button"
          className={isPublic ? "segment-active" : ""}
          onClick={() => setIsPublic(true)}
          aria-pressed={isPublic}
        >
          Public table
        </button>
        <button
          type="button"
          className={!isPublic ? "segment-active" : ""}
          onClick={() => setIsPublic(false)}
          aria-pressed={!isPublic}
        >
          Private invite
        </button>
      </div>
      <button type="button" className="button button-outline full-button" onClick={onCreate}>
        <Plus size={16} /> Create a Room
      </button>
    </section>
  );
}
