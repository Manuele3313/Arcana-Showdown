import type { CSSProperties, ReactNode } from "react";
import type { Suit } from "@arcana-showdown/shared";

export interface CardData {
  id: string;
  name: string;
  imageUrl: string;
  suit: string;
}

export interface PlayerBoardState {
  score: number;
  destinyCard: CardData | null;
  commander: CardData | null;
  playedMinorArcana: CardData[];
  pentacles: CardData[];
  cups: CardData[];
  swords: CardData[];
  wands: CardData[];
  pantheon: CardData[];
  fieldScores: Record<Suit, number>;
}

export type PlayerBoardZone =
  | "destiny"
  | "commander"
  | "playedMinorArcana"
  | "pentacles"
  | "cups"
  | "swords"
  | "wands"
  | "pantheon";

export interface PlayerBoardProps {
  playerName: string;
  identityLabel: string;
  state: PlayerBoardState;
  isLocal: boolean;
  isActive: boolean;
  playerColor: 1 | 2 | 3 | 4;
  commanderDistortionActive?: boolean;
  style?: CSSProperties;
  renderCard: (card: CardData, zone: PlayerBoardZone, index: number) => ReactNode;
  renderZoneAction?: (zone: PlayerBoardZone, card: CardData, index: number) => ReactNode;
  renderFieldAction?: (suit: "Pentacles" | "Cups" | "Swords" | "Wands") => ReactNode;
  onInspectPantheon?: () => void;
  pantheonTarget?: number;
}
