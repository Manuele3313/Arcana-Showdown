import type { CardTemplate } from "@arcana-showdown/shared";
import classicSpritesheet from "../assets/major-arcana-classic-spritesheet.png";
import variantSpritesheet from "../assets/major-arcana-variant-spritesheet.png";
import minorSpritesheet from "../assets/minor-arcana-spritesheet.png";

export const SPRITESHEET_URL = classicSpritesheet;
export const GRID_COLS = 6;
export const GRID_ROWS = 4;
export const MINOR_GRID_COLS = 6;
export const MINOR_GRID_ROWS = 4;
export const CARD_ASPECT_RATIO = 624 / 968;

export interface SpriteLocation {
  url: string;
  row: number;
  col: number;
  cols: number;
  rows: number;
}

export const CARD_SPRITE_MAP: Record<string, SpriteLocation> = {};
const classicUrl = SPRITESHEET_URL;
const variantUrl = variantSpritesheet;
const minorUrl = minorSpritesheet;

// Major Arcana: 4 rows x 6 columns
// Major Arcana 1 (classic) has cards 0-21, card back at row 4 col 5 (3, 4), and FATE at row 4 col 6 (3, 5)
// Major Arcana 2 (variant) has cards 0-21, and DOOM at row 4 col 6 (3, 5)
for (let index = 0; index < 44; index += 1) {
  const number = Math.floor(index / 2);
  const isClassic = index % 2 === 1;
  CARD_SPRITE_MAP[`major-${index}`] = {
    url: isClassic ? classicUrl : variantUrl,
    row: Math.floor(number / GRID_COLS),
    col: number % GRID_COLS,
    cols: GRID_COLS,
    rows: GRID_ROWS,
  };
}
CARD_SPRITE_MAP.major_back = { url: classicUrl, row: 3, col: 4, cols: GRID_COLS, rows: GRID_ROWS };
CARD_SPRITE_MAP["destiny-fate"] = {
  url: classicUrl,
  row: 3,
  col: 5,
  cols: GRID_COLS,
  rows: GRID_ROWS,
};
CARD_SPRITE_MAP["destiny-doom"] = {
  url: variantUrl,
  row: 3,
  col: 5,
  cols: GRID_COLS,
  rows: GRID_ROWS,
};
CARD_SPRITE_MAP.destiny_fate = CARD_SPRITE_MAP["destiny-fate"]!;
CARD_SPRITE_MAP.destiny_doom = CARD_SPRITE_MAP["destiny-doom"]!;

// Minor Arcana: 4 rows x 6 columns
// Rows: Pentacles (0), Cups (1), Swords (2), Wands (3)
// Columns: King (0), Page (1), Queen (2), Sigil (3)
// Back of Minor Arcana is at row 1, column 5 (0, 4)
const suits = ["Pentacles", "Cups", "Swords", "Wands"] as const;
const ranks = ["King", "Queen", "Knight", "Page", "Sigil"] as const;
const columnOfRank = { King: 0, Queen: 1, Knight: 2, Page: 3, Sigil: 4 } as const;

for (const [row, suit] of suits.entries()) {
  for (const rank of ranks) {
    const location: SpriteLocation = {
      url: minorUrl,
      row,
      col: columnOfRank[rank],
      cols: MINOR_GRID_COLS,
      rows: MINOR_GRID_ROWS,
    };
    CARD_SPRITE_MAP[`minor-${suit.toLowerCase()}-${rank.toLowerCase()}`] = location;
    CARD_SPRITE_MAP[`${suit}-${rank}`] = location;
    CARD_SPRITE_MAP[`${suit.toLowerCase()}-${rank.toLowerCase()}`] = location;
  }
}
CARD_SPRITE_MAP.minor_back = {
  url: minorUrl,
  row: 0,
  col: 5,
  cols: MINOR_GRID_COLS,
  rows: MINOR_GRID_ROWS,
};

export function spriteFor(template: CardTemplate): SpriteLocation | undefined {
  if (template.cardType === "Destiny Card") {
    return template.name.toUpperCase().includes("DOOM")
      ? CARD_SPRITE_MAP["destiny-doom"]
      : CARD_SPRITE_MAP["destiny-fate"];
  }
  return CARD_SPRITE_MAP[template.id];
}
