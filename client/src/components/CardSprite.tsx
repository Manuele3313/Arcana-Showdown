import { useEffect, useState } from "react";
import type { CardTemplate } from "@arcana-showdown/shared";
import { CARD_SPRITE_MAP, spriteFor } from "../config/spritesheetConfig";
import { CardFullPreview } from "./CardFullPreview";

interface CardSpriteProps {
  template?: CardTemplate;
  faceDown?: boolean;
  backType?: "major" | "minor";
  // Is used to make the Fate/Doom cards smaller.
  compact?: boolean;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
  label?: string;
}

export function CardSprite({
  template,
  faceDown = false,
  backType,
  compact = false,
  selected = false,
  onClick,
  className = "",
  label,
}: CardSpriteProps) {
  const sprite = faceDown
    ? backType === "minor" || template?.cardType === "Minor Arcana"
      ? CARD_SPRITE_MAP.minor_back
      : CARD_SPRITE_MAP.major_back
    : template
      ? spriteFor(template)
      : undefined;
  const [loaded, setLoaded] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const name = faceDown ? "Unknown Arcana" : (template?.name ?? label ?? "Arcana");
  const typeLine = template
    ? [template.cardType, template.suit, template.rank].filter(Boolean).join(" · ")
    : "Major Arcana";

  useEffect(() => {
    if (!sprite) {
      setLoaded(false);
      return;
    }
    const image = new Image();
    image.onload = () => setLoaded(true);
    image.onerror = () => setLoaded(false);
    image.src = sprite.url;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [sprite?.url]);

  const handleMouseEnter = (event: React.MouseEvent<HTMLDivElement>) => {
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
  const classes = `card-sprite ${compact ? "card-sprite-compact" : ""} ${selected ? "card-selected" : ""} ${onClick ? "card-clickable" : ""} ${className}`;
  const contents =
    loaded && sprite ? (
      <div
        className="sprite-image"
        style={{
          backgroundImage: `url("${sprite.url}")`,
          backgroundSize: `${sprite.cols * 100}% ${sprite.rows * 100}%`,
          backgroundPosition,
        }}
      />
    ) : faceDown ? (
      <div className="card-placeholder card-back">
        <span>✦</span>
        <small>ARCANA</small>
      </div>
    ) : (
      <div
        className={`card-placeholder ${template?.cardType === "Minor Arcana" ? "minor-placeholder" : ""}`}
      >
        <span className="card-number">
          {template ? `${template.number}${template.isClassic === false ? "'" : ""}` : ""}
        </span>
        <strong>{name}</strong>
        <small>{typeLine}</small>
      </div>
    );

  return (
    <>
      <div className={classes} onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave}>
        <button
          type="button"
          className="card-face"
          onClick={onClick}
          aria-label={onClick ? `Select ${name}` : name}
          disabled={!onClick}
        >
          {contents}
        </button>
      </div>
      {isHovered && <CardFullPreview sprite={sprite} anchorRect={anchorRect} />}
    </>
  );
}
