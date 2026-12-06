import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { SpriteLocation } from "../config/spritesheetConfig";

interface CardFullPreviewProps {
  sprite?: SpriteLocation;
  anchorRect: DOMRect | null;
}

const PREVIEW_WIDTH = 600;
const PREVIEW_HEIGHT = 932;
const GAP = 14;

export function CardFullPreview({
  sprite,
  anchorRect,
}: CardFullPreviewProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted || !anchorRect || !sprite) {
    return null;
  }

  const scale = Math.min(
    1,
    (window.innerWidth - 100) / PREVIEW_WIDTH,
    (window.innerHeight - 100) / PREVIEW_HEIGHT
  );
  const previewWidth = PREVIEW_WIDTH * scale;
  const previewHeight = PREVIEW_HEIGHT * scale;

  // Calculate position right beside the anchor card
  let left = anchorRect.right + GAP;
  if (previewWidth > window.innerWidth - 20) {
    left = 10;
  } else if (left + previewWidth > window.innerWidth - 10) {
    // If not enough room on the right, place to the left
    left = Math.max(10, anchorRect.left - previewWidth - GAP);
  }

  // Center vertically relative to target card
  const top = Math.max(
    10,
    Math.min(
      anchorRect.top + anchorRect.height / 2 - previewHeight / 2,
      window.innerHeight - previewHeight - 10
    )
  );

  const backgroundPosition = sprite
    ? `${sprite.cols === 1 ? 0 : (sprite.col / (sprite.cols - 1)) * 100}% ${sprite.rows === 1 ? 0 : (sprite.row / (sprite.rows - 1)) * 100}%`
    : "0% 0%";

  const cardGraphic = (
    <div
      className="card-full-sprite"
      style={{
        backgroundImage: `url("${sprite.url}")`,
        backgroundSize: `${sprite.cols * 100}% ${sprite.rows * 100}%`,
        backgroundPosition,
      }}
    />
  );

  return createPortal(
    <div
      className="card-full-preview-container"
      style={{
        position: "fixed",
        left: `${Math.round(left)}px`,
        top: `${Math.round(top)}px`,
        width: `${previewWidth}px`,
        height: `${previewHeight}px`,
        zIndex: 99999,
        pointerEvents: "none",
      }}
    >
      <div
        className="card-full-preview-inner"
        style={{
          width: `${PREVIEW_WIDTH}px`,
          height: `${PREVIEW_HEIGHT}px`,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
        }}
      >
        {cardGraphic}
      </div>
    </div>,
    document.body
  );
}
