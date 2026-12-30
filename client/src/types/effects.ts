import type { MindCopySelection, Suit } from "@arcana-showdown/shared";

export type EffectSource = "instant" | "pantheon" | "minor" | "resolve-passive";
export type EffectTargetMode =
  | "opponent"
  | "columns"
  | "lovers"
  | "world"
  | "justice"
  | "pantheon-2-card-switch"
  | "hand"
  | "hand-multi"
  | "discard"
  | "field"
  | "own-pantheon"
  | "wounded"
  | "wands-field"
  | "own-field-multi"
  | "opponents-field-multi"
  | "move-field-card"
  | "suit";

export interface PendingTargetSelection {
  source: EffectSource;
  mode: EffectTargetMode;
  cardInstanceId: string;
  name: string;
  effect: string;
  selectedCardId?: string;
  mindCopy?: MindCopySelection;
}

export interface TargetResolution {
  cardInstanceId?: string;
  commanderChoiceId?: string;
  targetPlayerId?: string;
  targetCardId?: string;
  targetColumn?: Suit;
  targetSuit?: Suit;
  choice?: string;
  selectedCardIds?: string[];
}

export interface PendingPantheonActivation {
  cardInstanceId: string;
  name: string;
  effect: string;
}
