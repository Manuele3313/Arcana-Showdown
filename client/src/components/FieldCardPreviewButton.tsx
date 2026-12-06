import { useState } from "react";
import type { CardInstance, CardTemplate } from "@arcana-showdown/shared";
import { spriteFor } from "../config/spritesheetConfig";
import { CardFullPreview } from "./CardFullPreview";

interface FieldCardPreviewButtonProps {
  card: CardInstance;
  template?: CardTemplate;
  selectedForEffect?: boolean;
  onClick?: () => void;
  className?: string;
}

export function FieldCardPreviewButton({
  card: _card,
  template,
  selectedForEffect = false,
  onClick,
  className = "",
}: FieldCardPreviewButtonProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const sprite = template ? spriteFor(template) : undefined;
  const name = template?.name ?? "Minor Arcana";

  const handleMouseEnter = (event: React.MouseEvent<HTMLButtonElement>) => {
    setAnchorRect(event.currentTarget.getBoundingClientRect());
    setIsHovered(true);
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    setAnchorRect(null);
  };
  const backgroundPosition = sprite
    ? `${sprite.cols === 1 ? 0 : (sprite.col / (sprite.cols - 1)) * 100}% ${sprite.rows === 1 ? 0 : (sprite.row / (sprite.rows - 1)) * 100}%`
    : "0% 0%";

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={`field-card ${
          selectedForEffect ? "selected-for-effect" : ""
        } ${className}`}
        title={template?.passiveEffect ?? template?.name}
      >
        {sprite ? (
          <span
            className="field-card-art"
            aria-hidden="true"
            style={{
              backgroundImage: `url("${sprite.url}")`,
              backgroundSize: `${sprite.cols * 100}% ${sprite.rows * 100}%`,
              backgroundPosition,
            }}
          />
        ) : (
          <span className="field-card-fallback">{name}</span>
        )}
      </button>

      {isHovered && (
        <CardFullPreview
          sprite={sprite}
          anchorRect={anchorRect}
        />
      )}
    </>
  );
}
