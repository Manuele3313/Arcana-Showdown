export const SUITS = ["Pentacles", "Cups", "Swords", "Wands"] as const;
export type Suit = (typeof SUITS)[number];
export type DestinySide = "FATE" | "DOOM";
export type MajorEffectType = "instant" | "distortion" | "pantheon" | "resolve-passive";
export type GamePhase =
  | "WAITING"
  | "MULLIGAN"
  | "PREPARATION_PHASE"
  | "BATTLE_PHASE"
  | "END_PHASE"
  | "GAME_OVER";

export interface CardTemplate {
  id: string;
  name: string;
  number: number;
  cardType: "Major Arcana" | "Minor Arcana" | "Destiny";
  isClassic?: boolean;
  suit?: Suit;
  rank?: "Sigil" | "King" | "Queen" | "Knight" | "Page";
  instantEffect: string | null;
  distortionEffect: string | null;
  pantheonEffect: string | null;
  passiveEffect: string | null;
  destinyEffect: string | null;
}

export interface CardInstance {
  instanceId: string;
  templateId: string;
}

export interface PantheonCard {
  card: CardInstance;
  faceUp: boolean;
}

export interface playedMinorArcana {
  card: CardInstance;
  effectResolved: boolean;
}

export interface PlayerState {
  id: string;
  nickname: string;
  connected: boolean;
  ready: boolean;
  hand: CardInstance[];
  commander: CardInstance | null;
  commanderFaceUp: boolean;
  commanderInstantResolved: boolean;
  destinySide: DestinySide;
  pantheon: PantheonCard[];
  fieldColumns: Record<Suit, CardInstance[]>;
  playedMinorArcana: playedMinorArcana[];
  resolvedKingsCount: number;
  extraRoundPoints: number;
  columnsPlayed: Suit[];
  resolvedDoom: boolean;
  mulliganDone: boolean;
  turnEnded: boolean;
  turnOrderIndex: number | null;
  passiveUntilRoundEnd: string[];
}

export interface PendingPrompt {
  id: string;
  playerId: string;
  type: "column" | "choice" | "target" | "turn-order" | "commander";
  title: string;
  options?: Array<{ id: string; label: string; detail?: string }>;
  data?: Record<string, unknown>;
}

export interface ActionLogEntry {
  id: string;
  at: number;
  message: string;
  kind: "system" | "action" | "effect" | "round" | "chat";
  playerId?: string;
}

export interface ChatMessage {
  id: string;
  playerId: string;
  nickname: string;
  text: string;
  at: number;
}

export interface PublicPantheonCard {
  card: CardInstance | null;
  faceUp: boolean;
  isMinor: boolean;
}

export interface PublicPlayerState extends Omit<
  PlayerState,
  "hand" | "passiveUntilRoundEnd" | "pantheon"
> {
  handCount: number;
  roundScore: number;
  hasCommander: boolean;
  pantheon: PublicPantheonCard[];
}

export interface GameState {
  roomCode: string;
  hostId: string;
  status: "waiting" | "playing" | "finished";
  numberOfPlayers: 2 | 3 | 4;
  isPublic: boolean;
  phase: GamePhase;
  preparationPhaseProgress: "deploy" | "commander";
  round: number;
  winnerId: string | null;
  roundWinnerId: string | null;
  players: PublicPlayerState[];
  localPlayer: Omit<PlayerState, "connected" | "ready"> & {
    connected?: boolean;
    ready?: boolean;
    prepStep: "doom" | "deploy" | "commander" | "done";
    prepDeployRemaining: number;
    roundScore: number;
  };
  majorDeckCount: number;
  minorDeckCount: number;
  majorDiscard: CardInstance[];
  minorDiscard: CardInstance[];
  purgedPile: CardInstance[];
  majorDiscardCards: Array<CardInstance & { template: CardTemplate }>;
  minorDiscardCards: Array<CardInstance & { template: CardTemplate }>;
  purgedCards: Array<CardInstance & { template: CardTemplate }>;
  turnOrder: string[];
  activePlayerId: string | null;
  pendingPrompt: PendingPrompt | null;
  actionLog: ActionLogEntry[];
  chat: ChatMessage[];
  pantheonTarget: number;
  distortingEffects: string[];
}

export interface RoomSummary {
  code: string;
  hostNickname: string;
  numberOfPlayers: 2 | 3 | 4;
  playerCount: number;
  isPublic: boolean;
}

export interface ClientToServerEvents {
  "session:join": (data: { sessionToken: string; nickname: string }) => void;
  "room:create": (data: { numberOfPlayers: 2 | 3 | 4; isPublic: boolean }) => void;
  "room:join": (data: { code: string }) => void;
  "room:leave": () => void;
  "room:ready": (data: { ready: boolean }) => void;
  "match:start": () => void;
  "game:action": (data: GameAction) => void;
  "chat:send": (data: { text: string }) => void;
}

export interface MindCopySelection {
  targetCardId: string;
  choice: "instant" | "pantheon";
}

export type GameAction =
  | { type: "mulligan"; keep: boolean }
  | { type: "doom"; resolve: boolean }
  | { type: "choose-commander"; cardInstanceId: string | null }
  //TODO: Remove "force"
  | { type: "end-turn"; force?: boolean }
  | { type: "play-column"; suit: Suit }
  | {
      type: "resolve-minor-arcana";
      cardInstanceId: string;
      targetCardId?: string;
      targetPlayerId?: string;
      targetSuit?: Suit;
      targetColumn?: Suit;
      choice?: string;
      selectedCardIds?: string[];
    }
  | {
      type: "resolve-instant";
      mindCopy?: MindCopySelection;
      targetCardId?: string;
      targetPlayerId?: string;
      targetSuit?: Suit;
      targetColumn?: Suit;
      choice?: string;
      cardInstanceId?: string;
      commanderChoiceId?: string;
      turnOrder?: string[];
      selectedCardIds?: string[];
    }
  | {
      type: "resolve-pantheon";
      cardInstanceId: string;
      targetCardId?: string;
      targetPlayerId?: string;
      targetSuit?: Suit;
      targetColumn?: Suit;
      choice?: string;
      selectedCardIds?: string[];
    }
  | { type: "resolve-fate"; cardInstanceId: string }
  | {
      type: "resolve-passive";
      ability: string;
      targetCardId?: string;
      targetPlayerId?: string;
      targetSuit?: Suit;
      targetColumn?: Suit;
      choice?: string;
      selectedCardIds?: string[];
      cardInstanceId?: string;
    }
  // TODO: Remove "prompt-response"?
  | { type: "prompt-response"; promptId: string; value: string | string[] };

export interface ServerToClientEvents {
  "session:ready": (data: { playerId: string; sessionToken: string }) => void;
  "room:state": (state: GameState) => void;
  "room:list": (rooms: RoomSummary[]) => void;
  "server:error": (data: { message: string }) => void;
  "chat:message": (message: ChatMessage) => void;
  "cards:catalogue": (templates: Record<string, CardTemplate>) => void;
}

export const CARDS_IN_PANTHEON_TO_WIN: Record<2 | 3 | 4, number> = { 2: 5, 3: 4, 4: 3 };
export const SUIT_COLUMNS = SUITS;

export function isSuit(value: unknown): value is Suit {
  return typeof value === "string" && (SUITS as readonly string[]).includes(value);
}

export function isRoomCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z0-9]{4}$/.test(value);
}

export function isNickname(value: unknown): value is string {
  return typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 24;
}
