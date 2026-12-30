import { randomUUID } from "node:crypto";
import {
  CARDS_IN_PANTHEON_TO_WIN,
  SUITS,
  type ActionLogEntry,
  type CardInstance,
  type CardTemplate,
  type ChatMessage,
  type GameAction,
  type GameState,
  type PendingPrompt,
  type PlayerState,
  type PublicPlayerState,
  type RoomSummary,
  type Suit,
} from "@arcana-showdown/shared";
import { createDecks, loadCardsfromCSV, shuffle, type CardCatalogue } from "./cards.js";

//TODO: Difference between "InternalPlayer" and "PlayerState"?
interface InternalPlayer extends PlayerState {
  token: string;
  preparationPhaseStep: "doom" | "deploy" | "commander" | "done";
  remainingCardsToDeployInPreparationPhase: number;
  resolvedStrength: boolean;
  resolvedCatalyst: boolean;
  playedThisRound: boolean;
  resolvedInstants: string[];
  queuedDeployments: QueuedDeployment[];
}

interface RemovedMinorArcana {
  owner: InternalPlayer;
  card: CardInstance;
}

interface QueuedDeployment {
  card: CardInstance;
  resolutionId?: string;
}

interface PendingMajorArcanaResolution {
  id: string;
  sourcePlayerId: string;
  sourceCardInstanceId: string;
  sourceEffect: "instant" | "pantheon";
  completionCardName: string;
  completionEffect: "instant" | "pantheon";
  copiedFromMind: boolean;
  pendingPromptIds: Set<string>;
  pendingDeploymentIds: Set<string>;
  revealAllCommanders: boolean;
  revealPlayerIds: Set<string>;
  checkForWin: boolean;
  finishRoundWinnerId: string | null;
}

interface InternalRoom {
  code: string;
  hostId: string;
  numberOfPlayers: 2 | 3 | 4;
  isPublic: boolean;
  status: "waiting" | "playing" | "finished";
  phase: GameState["phase"];
  preparationPhaseProgress: GameState["preparationPhaseProgress"];
  round: number;
  winnerId: string | null;
  roundWinnerId: string | null;
  players: InternalPlayer[];
  majorDeck: CardInstance[];
  minorDeck: CardInstance[];
  majorDiscard: CardInstance[];
  minorDiscard: CardInstance[];
  purgedPile: CardInstance[];
  turnOrder: string[];
  devilChosenColumn: Suit | null;
  turnIndex: number;
  activePlayerId: string | null;
  prompts: Map<string, PendingPrompt>;
  promptQueues: Map<string, PendingPrompt[]>;
  pendingMajorArcanaResolutions: Map<string, PendingMajorArcanaResolution>;
  resolvingMajorArcanaId: string | null;
  timeOrderPending: boolean;
  devilSuitPending: boolean;
  FoolRoundWinnerId: string | null;
  log: ActionLogEntry[];
  chat: ChatMessage[];
  createdAt: number;
  lastActivityAt: number;
  finishedAt: number | null;
  roundTransitionTimer: ReturnType<typeof setTimeout> | null;
}

export interface GameEngineOptions {
  maxRooms?: number;
  disconnectGraceMs?: number;
  finishedRoomTtlMs?: number;
  emptyWaitingRoomTtlMs?: number;
  idleWaitingRoomTtlMs?: number;
  abandonedMatchTtlMs?: number;
  sessionTtlMs?: number;
}

const DEFAULT_ENGINE_OPTIONS: Required<GameEngineOptions> = {
  maxRooms: 500,
  disconnectGraceMs: 120_000,
  finishedRoomTtlMs: 15 * 60_000,
  emptyWaitingRoomTtlMs: 10 * 60_000,
  idleWaitingRoomTtlMs: 2 * 60 * 60_000,
  abandonedMatchTtlMs: 30 * 60_000,
  sessionTtlMs: 24 * 60 * 60_000,
};

const makeId = () => randomUUID();
const makeCode = () => Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "0");
const emptyField = (): Record<Suit, CardInstance[]> => ({
  Pentacles: [],
  Cups: [],
  Swords: [],
  Wands: [],
});
export class GameEngine {
  readonly catalogue: CardCatalogue;
  private readonly options: Required<GameEngineOptions>;
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly tokens = new Map<
    string,
    { playerId: string; roomCode: string | null; lastSeenAt: number }
  >();
  private readonly disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stateChangeHandler: ((roomCode: string) => void) | undefined;

  constructor(catalogue = loadCardsfromCSV(), options: GameEngineOptions = {}) {
    this.catalogue = catalogue;
    this.options = { ...DEFAULT_ENGINE_OPTIONS, ...options };
  }

  setStateChangeHandler(handler: (roomCode: string) => void): void {
    this.stateChangeHandler = handler;
  }

  createSession(token: string, nickname: string): string {
    const now = Date.now();
    const existing = this.tokens.get(token);
    if (existing) {
      existing.lastSeenAt = now;
      this.clearDisconnectTimer(existing.playerId);
      this.sessionNicknames.set(existing.playerId, nickname.trim());
      const room = existing.roomCode ? this.rooms.get(existing.roomCode) : undefined;
      const player = room?.players.find((p) => p.id === existing.playerId);
      if (room && player) {
        player.connected = true;
        player.nickname = nickname.trim();
        this.refreshRoomLastActivity(room, now);
      }
      return existing.playerId;
    }
    const id = makeId();
    this.tokens.set(token, { playerId: id, roomCode: null, lastSeenAt: now });
    this.playerSessions.set(id, token);
    this.sessionNicknames.set(id, nickname.trim());
    return id;
  }

  private readonly playerSessions = new Map<string, string>();
  private readonly sessionNicknames = new Map<string, string>();

  createRoom(playerId: string, numberOfPlayers: 2 | 3 | 4, isPublic: boolean): InternalRoom {
    if (this.roomOf(playerId)) {
      throw new Error("You are already in a room.");
    }
    if (this.rooms.size >= this.options.maxRooms) {
      throw new Error("The server cannot host any more rooms. Please try again shortly.");
    }
    if (![2, 3, 4].includes(numberOfPlayers)) {
      throw new Error("Choose a room size of 2, 3, or 4 players.");
    }
    let code = makeCode();
    while (this.rooms.has(code)) {
      code = makeCode();
    }
    const now = Date.now();
    const room: InternalRoom = {
      code,
      hostId: playerId,
      numberOfPlayers,
      isPublic,
      status: "waiting",
      phase: "WAITING",
      preparationPhaseProgress: "deploy",
      round: 0,
      winnerId: null,
      roundWinnerId: null,
      players: [],
      majorDeck: [],
      minorDeck: [],
      majorDiscard: [],
      minorDiscard: [],
      purgedPile: [],
      turnOrder: [],
      devilChosenColumn: null,
      turnIndex: -1,
      activePlayerId: null,
      prompts: new Map(),
      promptQueues: new Map(),
      pendingMajorArcanaResolutions: new Map(),
      resolvingMajorArcanaId: null,
      timeOrderPending: false,
      devilSuitPending: false,
      FoolRoundWinnerId: null,
      log: [],
      chat: [],
      createdAt: now,
      lastActivityAt: now,
      finishedAt: null,
      roundTransitionTimer: null,
    };
    this.rooms.set(code, room);
    this.addPlayer(room, playerId);
    this.writeInActionLog(
      room,
      `${this.findPlayerFromId(room, playerId).nickname} created room ${code}.`,
      "system",
    );
    return room;
  }

  joinRoom(playerId: string, code: string): InternalRoom {
    if (this.roomOf(playerId)) {
      throw new Error("Leave your current room before joining another.");
    }
    const room = this.rooms.get(code.toUpperCase());
    if (!room || room.status !== "waiting") {
      throw new Error("That room is unavailable.");
    }
    if (room.players.length >= room.numberOfPlayers) {
      throw new Error("That room is full.");
    }
    this.addPlayer(room, playerId);
    this.refreshRoomLastActivity(room);
    this.writeInActionLog(
      room,
      `${this.findPlayerFromId(room, playerId).nickname} joined the room.`,
      "system",
    );
    return room;
  }

  private addPlayer(room: InternalRoom, id: string): void {
    const token = this.playerSessions.get(id);
    if (!token) {
      throw new Error("Reconnect to your session before joining a room.");
    }
    const player: InternalPlayer = {
      id,
      nickname: this.sessionNicknames.get(id) ?? "Player",
      token,
      connected: true,
      ready: id === room.hostId,
      hand: [],
      commander: null,
      commanderFaceUp: false,
      commanderInstantResolved: false,
      destinySide: "FATE",
      pantheon: [],
      columns: emptyField(),
      playedMinorArcana: [],
      resolvedKingsCount: 0,
      extraRoundPoints: 0,
      columnsPlayed: [],
      resolvedDoom: false,
      mulliganChoiceDone: false,
      turnEnded: false,
      turnOrderIndex: null,
      passiveUntilRoundEnd: [],
      preparationPhaseStep: "done",
      remainingCardsToDeployInPreparationPhase: 0,
      resolvedStrength: false,
      resolvedCatalyst: false,
      playedThisRound: false,
      resolvedInstants: [],
      queuedDeployments: [],
    };
    room.players.push(player);
    const session = this.tokens.get(token);
    if (session) {
      session.roomCode = room.code;
    }
  }

  leaveRoom(playerId: string, reason = "left the room"): string | null {
    const room = this.roomOf(playerId);
    if (!room) {
      return null;
    }
    this.clearDisconnectTimer(playerId);
    const player = this.findPlayerFromId(room, playerId);
    const turnOrderIndex = room.turnOrder.indexOf(playerId);
    const wasActivePlayer = room.activePlayerId === playerId;
    const wasFoolRoundWinner = room.FoolRoundWinnerId === playerId;
    this.handlePlayerLeaving(room, playerId);
    room.players = room.players.filter((p) => p.id !== playerId);
    room.turnOrder = room.turnOrder.filter((id) => id !== playerId);
    if (wasFoolRoundWinner) {
      room.FoolRoundWinnerId = null;
    }
    if (wasActivePlayer) {
      room.activePlayerId = null;
      room.turnIndex = turnOrderIndex - 1;
    } else if (turnOrderIndex >= 0 && turnOrderIndex < room.turnIndex) {
      room.turnIndex -= 1;
    }
    const token = this.playerSessions.get(playerId);
    if (token) {
      const session = this.tokens.get(token);
      if (session) {
        session.roomCode = null;
        session.lastSeenAt = Date.now();
      }
    }
    if (room.hostId === playerId && room.players[0]) {
      room.hostId = room.players[0].id;
    }
    this.refreshRoomLastActivity(room);
    if (room.players.length === 0) {
      this.deleteRoom(room);
    } else if (room.status === "playing" && room.players.length === 1) {
      this.clearRoundTransitionTimer(room);
      room.status = "finished";
      room.phase = "GAME_OVER";
      room.winnerId = room.players[0]!.id;
      room.activePlayerId = null;
      room.finishedAt = Date.now();
      this.writeInActionLog(
        room,
        `${room.players[0]!.nickname} wins the match because no other players remain.`,
        "round",
        room.winnerId,
      );
    } else if (wasFoolRoundWinner) {
      this.finishRound(room);
    } else if (
      room.phase === "MULLIGAN" &&
      room.players.every((remainingPlayer) => remainingPlayer.mulliganChoiceDone)
    ) {
      this.beginRound(room);
    } else if (room.phase === "PREPARATION_PHASE") {
      if (room.preparationPhaseProgress === "deploy") {
        this.completeDeploymentIfReady(room);
      } else if (
        room.players.every(
          (remainingPlayer) =>
            remainingPlayer.preparationPhaseStep === "done" &&
            (remainingPlayer.commander !== null || remainingPlayer.hand.length === 0),
        )
      ) {
        this.startBattlePhase(room);
      }
    } else if (wasActivePlayer && room.phase === "BATTLE_PHASE") {
      this.advanceTurn(room);
    }
    this.writeInActionLog(room, `${player.nickname} ${reason}.`, "system", playerId);
    return room.code;
  }

  disconnect(playerId: string): string | null {
    const room = this.roomOf(playerId);
    const player = room?.players.find((item) => item.id === playerId);
    if (!room || !player) {
      return null;
    }
    player.connected = false;
    this.refreshRoomLastActivity(room);
    if (room.status !== "finished" && this.options.disconnectGraceMs > 0) {
      this.clearDisconnectTimer(playerId);
      const timer = setTimeout(() => {
        this.disconnectTimers.delete(playerId);
        const currentRoom = this.roomOf(playerId);
        const currentPlayer = currentRoom?.players.find((item) => item.id === playerId);
        if (
          !currentRoom ||
          !currentPlayer ||
          currentPlayer.connected ||
          currentRoom.status === "finished"
        ) {
          return;
        }
        const code = this.leaveRoom(playerId, "timed out after disconnecting");
        if (code) {
          this.stateChangeHandler?.(code);
        }
      }, this.options.disconnectGraceMs);
      timer.unref?.();
      this.disconnectTimers.set(playerId, timer);
    }
    return room.code;
  }

  setReady(playerId: string, ready: boolean): InternalRoom {
    const room = this.requireWaitingRoom(playerId);
    const player = this.findPlayerFromId(room, playerId);
    player.ready = ready;
    this.refreshRoomLastActivity(room);
    return room;
  }

  startMatch(playerId: string): InternalRoom {
    const room = this.requireWaitingRoom(playerId);
    if (room.hostId !== playerId) {
      throw new Error("Only the host can start the match.");
    }
    if (room.players.length !== room.numberOfPlayers) {
      throw new Error(
        `Waiting for ${room.numberOfPlayers - room.players.length} more findPlayerFromId(s).`,
      );
    }
    if (room.players.some((player) => !player.ready || !player.connected)) {
      throw new Error("Every player must be connected and ready.");
    }
    const decks = createDecks(this.catalogue);
    room.majorDeck = shuffle(decks.major);
    room.minorDeck = shuffle(decks.minor);
    room.status = "playing";
    room.phase = "MULLIGAN";
    room.round = 0;
    this.refreshRoomLastActivity(room);
    for (const player of room.players) {
      player.destinySide = "FATE";
      this.drawMajorArcana(room, player, 4);
      player.mulliganChoiceDone = false;
    }
    this.writeInActionLog(room, "Match started. Choose to keep hand or mulligan.", "system");
    return room;
  }

  // Routes a player's action
  act(playerId: string, action: GameAction): InternalRoom {
    const room = this.roomOf(playerId);
    if (!room || room.status !== "playing") {
      throw new Error("You are not in an active match.");
    }
    const player = this.findPlayerFromId(room, playerId);

    switch (action.type) {
      case "mulligan":
        this.requirePhase(room, "MULLIGAN");
        if (player.mulliganChoiceDone) {
          throw new Error("You have already chosen to keep or mulligan your hand.");
        }
        if (!action.keep) {
          room.majorDeck.push(...player.hand);
          player.hand = [];
          shuffle(room.majorDeck);
          this.drawMajorArcana(room, player, 4);
          this.writeInActionLog(room, `${player.nickname} drew a new hand.`, "action", playerId);
        } else {
          this.writeInActionLog(room, `${player.nickname} kept their hand.`, "action", playerId);
        }
        player.mulliganChoiceDone = true;
        if (room.players.every((p) => p.mulliganChoiceDone)) {
          this.beginRound(room);
        }
        break;

      case "doom":
        this.requirePhase(room, "PREPARATION_PHASE");
        this.requirepreparationPhaseStep(player, "doom");
        if (action.resolve) {
          if (this.hasPantheonPassive(room, player, "The Trickster")) {
            throw new Error("The Trickster prevents Doom from being resolved.");
          }
          player.destinySide = "FATE";
          player.resolvedDoom = true;
          player.preparationPhaseStep = "commander";
          this.writeInActionLog(
            room,
            `${player.nickname} resolved Doom and skipped deployment.`,
            "action",
            playerId,
          );

          this.completeDeploymentIfReady(room);
        } else {
          player.preparationPhaseStep = "deploy";
          this.startDeployment(room, player);
        }
        break;

      case "prompt-response":
        this.answerPrompt(room, player, action.promptId, action.value);
        break;

      case "choose-commander":
        this.requirePhase(room, "PREPARATION_PHASE");
        if (room.preparationPhaseProgress !== "commander") {
          throw new Error("Wait for every player to finish deploying Minor Arcana.");
        }
        this.requirepreparationPhaseStep(player, "commander");
        if (player.commander) {
          throw new Error("Commander already selected.");
        }
        if (action.cardInstanceId !== null) {
          const card = this.takeCardFrom(player.hand, action.cardInstanceId);
          player.commander = card;
          player.commanderFaceUp = false;
        } else if (player.hand.length > 0) {
          throw new Error("Choose a card from your hand.");
        }
        player.preparationPhaseStep = "done";
        if (room.players.every((p) => p.preparationPhaseStep === "done" && p.commander !== null)) {
          this.startBattlePhase(room);
        }
        break;
      case "play-column":
        this.requireBattlePhaseTurn(room, player);
        this.playColumn(room, player, action.suit);
        break;
      case "resolve-minor-arcana":
        this.requireBattlePhaseTurn(room, player);
        this.resolveMinorArcana(room, player, action);
        break;
      case "resolve-instant":
        this.requireBattlePhaseTurn(room, player);
        this.resolveInstantEffect(room, player, action);
        break;
      case "resolve-pantheon":
        this.requireBattlePhaseTurn(room, player);
        this.resolvePantheonEffect(room, player, action);
        break;
      case "resolve-fate":
        this.requireBattlePhaseTurn(room, player);
        this.resolveFate(room, player, action.cardInstanceId);
        break;
      case "resolve-passive":
        this.requireBattlePhaseTurn(room, player);
        this.resolvePassive(room, player, action);
        break;
      case "end-turn":
        this.requireBattlePhaseTurn(room, player);
        player.turnEnded = true;
        this.writeInActionLog(room, `${player.nickname} ended their turn.`, "system");
        this.advanceTurn(room);
        break;
      default: {
        const unreachable: never = action;
        throw new Error(`Unsupported action: ${JSON.stringify(unreachable)}`);
      }
    }
    this.refreshRoomLastActivity(room);
    return room;
  }

  addChat(playerId: string, text: string): { room: InternalRoom; message: ChatMessage } {
    const room = this.roomOf(playerId);
    if (!room) {
      throw new Error("Join a room before chatting.");
    }
    const normalized = text.trim();
    if (!normalized || normalized.length > 500) {
      throw new Error("Chat messages must contain 1-500 characters.");
    }
    const player = this.findPlayerFromId(room, playerId);
    const message: ChatMessage = {
      id: makeId(),
      playerId,
      nickname: player.nickname,
      text: normalized,
      at: Date.now(),
    };
    room.chat.push(message);
    room.chat = room.chat.slice(-100);
    this.refreshRoomLastActivity(room);
    return { room, message };
  }

  getRoomFor(playerId: string): InternalRoom | undefined {
    return this.roomOf(playerId);
  }

  getRoomPlayerIds(code: string): string[] {
    return this.rooms.get(code)?.players.map((player) => player.id) ?? [];
  }

  getStats(): {
    activeRooms: number;
    waitingRooms: number;
    playingRooms: number;
    finishedRooms: number;
    sessions: number;
  } {
    let waitingRooms = 0;
    let playingRooms = 0;
    let finishedRooms = 0;
    for (const room of this.rooms.values()) {
      if (room.status === "waiting") {
        waitingRooms += 1;
      } else if (room.status === "playing") {
        playingRooms += 1;
      } else {
        finishedRooms += 1;
      }
    }
    return {
      activeRooms: this.rooms.size,
      waitingRooms,
      playingRooms,
      finishedRooms,
      sessions: this.tokens.size,
    };
  }

  pruneStaleState(now = Date.now()): { removedRooms: string[]; removedSessions: number } {
    const removedRooms: string[] = [];
    for (const room of this.rooms.values()) {
      const allDisconnected =
        room.players.length === 0 || room.players.every((player) => !player.connected);
      const shouldEvict =
        (room.status === "finished" &&
          now - (room.finishedAt ?? room.lastActivityAt) >= this.options.finishedRoomTtlMs) ||
        (room.status === "waiting" &&
          allDisconnected &&
          now - room.lastActivityAt >= this.options.emptyWaitingRoomTtlMs) ||
        (room.status === "waiting" &&
          now - room.lastActivityAt >= this.options.idleWaitingRoomTtlMs) ||
        (room.status === "playing" &&
          allDisconnected &&
          now - room.lastActivityAt >= this.options.abandonedMatchTtlMs);
      if (!shouldEvict) {
        continue;
      }
      for (const player of room.players) {
        this.clearDisconnectTimer(player.id);
        const token = this.playerSessions.get(player.id);
        if (token) {
          const session = this.tokens.get(token);
          if (session) {
            session.roomCode = null;
          }
        }
      }
      this.deleteRoom(room);
      removedRooms.push(room.code);
    }
    let removedSessions = 0;
    for (const [token, session] of this.tokens.entries()) {
      if (session.roomCode && this.rooms.has(session.roomCode)) {
        continue;
      }
      if (now - session.lastSeenAt < this.options.sessionTtlMs) {
        continue;
      }
      this.clearDisconnectTimer(session.playerId);
      this.tokens.delete(token);
      this.playerSessions.delete(session.playerId);
      this.sessionNicknames.delete(session.playerId);
      removedSessions += 1;
    }
    return { removedRooms, removedSessions };
  }

  shutdown(): void {
    for (const timer of this.disconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectTimers.clear();
    for (const room of this.rooms.values()) {
      this.clearRoundTransitionTimer(room);
    }
  }

  listPublicRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((room) => room.isPublic && room.status === "waiting")
      .map((room) => ({
        code: room.code,
        hostNickname: room.players.find((player) => player.id === room.hostId)?.nickname ?? "Host",
        numberOfPlayers: room.numberOfPlayers,
        playerCount: room.players.length,
        isPublic: room.isPublic,
      }));
  }

  stateFor(room: InternalRoom, viewerId: string): GameState {
    const me = this.findPlayerFromId(room, viewerId);
    const players: PublicPlayerState[] = room.players.map((player) => {
      const {
        hand: _hand,
        token: _token,
        preparationPhaseStep: _prep,
        remainingCardsToDeployInPreparationPhase: _remaining,
        resolvedStrength: _strength,
        resolvedCatalyst: _catalyst,
        playedThisRound: _played,
        resolvedInstants: _instants,
        passiveUntilRoundEnd: _temporary,
        queuedDeployments: _queued,
        ...publicPlayer
      } = player;
      return {
        ...publicPlayer,
        commander: player.commanderFaceUp ? player.commander : null,
        hasCommander: player.commander !== null,
        pantheon: player.pantheon.map((entry) => ({
          card: entry.faceUp ? entry.card : null,
          faceUp: entry.faceUp,
          isMinor: this.catalogue.templateFor(entry.card).cardType === "Minor Arcana",
        })),
        handCount: player.hand.length,
        roundScore: player.commanderFaceUp ? this.currentScore(room, player) : 0,
      };
    });
    const cardWithTemplate = (card: CardInstance) => ({
      ...card,
      template: this.catalogue.templateFor(card),
    });
    const {
      connected: _connected,
      ready: _ready,
      token: _token,
      preparationPhaseStep: _prep,
      remainingCardsToDeployInPreparationPhase: _remaining,
      resolvedStrength: _strength,
      resolvedCatalyst: _catalyst,
      playedThisRound: _played,
      resolvedInstants: _instants,
      queuedDeployments: _queued,
      ...localPlayer
    } = me;
    return {
      roomCode: room.code,
      hostId: room.hostId,
      status: room.status,
      numberOfPlayers: room.numberOfPlayers,
      isPublic: room.isPublic,
      phase: room.phase,
      preparationPhaseProgress: room.preparationPhaseProgress,
      round: room.round,
      winnerId: room.winnerId,
      roundWinnerId: room.roundWinnerId,
      players,
      localPlayer: {
        ...localPlayer,
        hand: me.hand,
        preparationPhaseStep: me.preparationPhaseStep,
        remainingCardsToDeployInPreparationPhase: me.remainingCardsToDeployInPreparationPhase,
        roundScore: this.currentScore(room, me),
      },
      majorDeckCount: room.majorDeck.length,
      minorDeckCount: room.minorDeck.length,
      majorDiscard: room.majorDiscard,
      minorDiscard: room.minorDiscard,
      purgedPile: room.purgedPile,
      majorDiscardCards: room.majorDiscard.map(cardWithTemplate),
      minorDiscardCards: room.minorDiscard.map(cardWithTemplate),
      purgedCards: room.purgedPile.map(cardWithTemplate),
      turnOrder: room.turnOrder,
      devilChosenColumn: room.devilChosenColumn,
      activePlayerId: room.activePlayerId,
      pendingPrompt: room.prompts.get(viewerId) ?? null,
      actionLog: room.log.slice(-100),
      chat: room.chat,
      pantheonTarget: CARDS_IN_PANTHEON_TO_WIN[room.numberOfPlayers],
    };
  }

  private beginRound(room: InternalRoom): void {
    room.round += 1;
    room.phase = "PREPARATION_PHASE";
    room.preparationPhaseProgress = "deploy";
    room.activePlayerId = null;
    room.roundWinnerId = null;
    room.FoolRoundWinnerId = null;
    room.turnOrder = [];
    room.turnIndex = -1;
    room.prompts.clear();
    room.promptQueues.clear();
    room.pendingMajorArcanaResolutions.clear();
    room.resolvingMajorArcanaId = null;
    for (const player of room.players) {
      player.queuedDeployments = [];
    }
    for (const player of room.players) {
      player.commander = null;
      player.commanderFaceUp = false;
      player.commanderInstantResolved = false;
      player.resolvedKingsCount = 0;
      player.extraRoundPoints = 0;
      player.columnsPlayed = [];
      player.resolvedDoom = false;
      player.turnEnded = false;
      player.turnOrderIndex = null;
      player.preparationPhaseStep =
        player.destinySide === "DOOM" && !this.hasPantheonPassive(room, player, "The Trickster")
          ? "doom"
          : "deploy";
      player.remainingCardsToDeployInPreparationPhase = 0;
      player.resolvedStrength = false;
      player.resolvedCatalyst = false;
      player.playedThisRound = false;
      player.resolvedInstants = [];
      player.passiveUntilRoundEnd = [];
    }
    this.writeInActionLog(room, `Round ${room.round}: The Preparation Phase begins.`, "system");
    for (const player of room.players) {
      if (player.preparationPhaseStep === "deploy") {
        this.startDeployment(room, player);
      }
    }
  }

  private startBattlePhase(room: InternalRoom): void {
    room.phase = "BATTLE_PHASE";
    for (const player of room.players) {
      player.commanderFaceUp = player.commander !== null;
    }
    this.createPromptForDistortionOnBattlePhaseStart(room, "The Devil");
    if (!this.createPromptForDistortionOnBattlePhaseStart(room, "Time")) {
      this.setTurnOrder(
        room,
        this.orderedPlayers(room).map((player) => player.id),
      );
    }
    this.writeInActionLog(room, "The Battle Phase begins.", "system");
  }

  // Returns true if the prompt is created
  private createPromptForDistortionOnBattlePhaseStart(
    room: InternalRoom,
    cardName: string,
  ): boolean {
    const cardOwner = room.players.find(
      (player) => player.commander && this.cardHasName(player.commander, cardName),
    );
    if (cardName === "Time" && cardOwner) {
      room.timeOrderPending = true;
      this.queuePrompt(room, {
        id: makeId(),
        playerId: cardOwner.id,
        type: "turn-order",
        title: "Set this round's turn order.",
        options: room.players.map((player) => ({ id: player.id, label: player.nickname })),
        data: { remaining: room.players.map((player) => player.id) },
      });
      return true;
    } else if (cardName === "The Devil" && cardOwner) {
      room.devilSuitPending = true;
      this.queuePrompt(room, {
        id: makeId(),
        playerId: cardOwner.id,
        type: "suit",
        title: "Choose a Column. All Players may only play that Column.",
        options: SUITS.map((suit) => ({ id: suit, label: suit })),
        data: { remaining: room.players.map((player) => player.id) },
      });
      return true;
    }
    return false;
  }

  private beginDeployment(room: InternalRoom, player: InternalPlayer): void {
    player.preparationPhaseStep = "deploy";
    player.remainingCardsToDeployInPreparationPhase =
      this.hasPantheonPassive(room, player, "The Lovers") ||
      this.hasPantheonPassive(room, player, "The Sun")
        ? 3
        : 2;
    this.writeInActionLog(
      room,
      `${player.nickname} deploys ${player.remainingCardsToDeployInPreparationPhase} Minor Arcana.`,
      "system",
      player.id,
    );
    this.deployForPlayerInPreparationPhase(room, player);
  }

  private startDeployment(room: InternalRoom, player: InternalPlayer): void {
    if (
      player.remainingCardsToDeployInPreparationPhase === 0 &&
      player.preparationPhaseStep !== "commander"
    ) {
      this.beginDeployment(room, player);
    }
  }

  //Sets up a prompt if the player can ignore Column restrictions.
  private deployForPlayerInPreparationPhase(room: InternalRoom, player: InternalPlayer): void {
    if (player.remainingCardsToDeployInPreparationPhase <= 0) {
      player.preparationPhaseStep = "commander";
      this.completeDeploymentIfReady(room);
      return;
    }
    const card = this.drawMinorArcana(room);
    if (!card) {
      player.remainingCardsToDeployInPreparationPhase = 0;
      player.preparationPhaseStep = "commander";
      this.completeDeploymentIfReady(room);
      return;
    }

    const suit = this.catalogue.templateFor(card).suit!;
    if (this.canIgnoreColumnRestrictions(room, player, suit)) {
      const id = makeId();
      this.queuePrompt(room, {
        id,
        playerId: player.id,
        type: "column",
        title: `Place ${this.printCardInfo(room, card)} in a column`,
        options: SUITS.map((column) => ({ id: column, label: column })),
        data: {
          cardInstanceId: card.instanceId,
          cardTemplateId: card.templateId,
          source: "deploy",
        },
      });
      player.remainingCardsToDeployInPreparationPhase -= 1;
      return;
    }
    player.columns[suit].push(card);
    player.remainingCardsToDeployInPreparationPhase -= 1;
    this.writeInActionLog(
      room,
      `${player.nickname} deployed ${this.printCardInfo(room, card)} to the ${suit} Column.`,
      "action",
      player.id,
    );
    this.deployForPlayerInPreparationPhase(room, player);
  }

  // Moves to commander selection for all players
  private completeDeploymentIfReady(room: InternalRoom): void {
    if (
      room.players.every(
        (player) =>
          player.preparationPhaseStep === "commander" || player.preparationPhaseStep === "done",
      )
    ) {
      room.preparationPhaseProgress = "commander";
    }
  }

  private answerPrompt(
    room: InternalRoom,
    player: InternalPlayer,
    promptId: string,
    value: string | string[],
  ): void {
    const prompt = room.prompts.get(player.id);
    if (!prompt || prompt.id !== promptId) {
      throw new Error("That prompt is no longer active.");
    }
    if (prompt.type === "column") {
      if (typeof value !== "string" || !SUITS.includes(value as Suit)) {
        throw new Error("Choose one of the four columns.");
      }
      const cardId = String(prompt.data?.cardInstanceId ?? "");
      const templateId = String(prompt.data?.cardTemplateId ?? "");
      const card: CardInstance = { instanceId: cardId, templateId };
      if (!this.catalogue.templates[templateId]) {
        throw new Error("The prompted card is no longer available.");
      }
      const source = prompt.data?.source;
      if (source === "effect") {
        if (player.queuedDeployments[0]?.card.instanceId !== cardId) {
          throw new Error("That deployment is no longer available.");
        }
        const deployment = player.queuedDeployments.shift();
        if (deployment?.resolutionId) {
          room.pendingMajorArcanaResolutions
            .get(deployment.resolutionId)
            ?.pendingDeploymentIds.delete(cardId);
        }
      }
      player.columns[value as Suit].push(card);
      this.writeInActionLog(
        room,
        `${player.nickname} placed ${this.printCardInfo(room, card)} in ${value}.`,
        "action",
        player.id,
      );
      if (source === "deploy") {
        this.deployForPlayerInPreparationPhase(room, player);
      } else if (source === "effect") {
        this.offerQueuedDeployment(room, player);
      }
      this.completePrompt(room, player, prompt);
      return;
    }
    // For "Time"
    if (prompt.type === "turn-order") {
      if (Array.isArray(value)) {
        this.setTurnOrder(room, value);
        room.timeOrderPending = false;
        this.completePrompt(room, player, prompt);
        return;
      }

      const remaining = (prompt.data?.remaining as string[] | undefined) ?? [];
      if (!remaining.includes(value)) {
        throw new Error("Choose a player who has not yet been ordered.");
      }
      const ordered = ((prompt.data?.ordered as string[] | undefined) ?? []).concat(value);
      const next = remaining.filter((id) => id !== value);
      if (next.length) {
        room.prompts.set(player.id, {
          ...prompt,
          options: prompt.options?.filter((option) => next.includes(option.id)),
          data: { remaining: next, ordered },
        });
      } else {
        this.setTurnOrder(room, ordered);
        room.timeOrderPending = false;
        this.completePrompt(room, player, prompt);
      }
      return;
    }
    // For "The Devil"
    if (prompt.type === "suit") {
      if (typeof value === "string" && SUITS.includes(value as Suit)) {
        room.devilChosenColumn = value as Suit;
        room.devilSuitPending = false;
        this.writeInActionLog(
          room,
          "For this Round, all players may only play the " + value + " Column.",
          "system",
        );
        this.completePrompt(room, player, prompt);
      } else {
        throw new Error("Choose one of the four Suits.");
      }
      return;
    }
    if (prompt.type === "choice" && prompt.data?.source === "discard-after-draw") {
      if (typeof value !== "string" || !prompt.options?.some((option) => option.id === value)) {
        throw new Error("Choose a Major Arcana from your hand to destroy.");
      }
      const resolutionId = String(prompt.data.resolutionId ?? "");
      const resolution = room.pendingMajorArcanaResolutions.get(resolutionId);
      if (!resolution) {
        throw new Error("That effect resolution is no longer available.");
      }
      if (
        resolution.sourceEffect === "instant" &&
        player.commander?.instanceId !== resolution.sourceCardInstanceId
      ) {
        throw new Error("That Commander is no longer available.");
      }
      if (resolution.sourceEffect === "pantheon") {
        if (
          !player.pantheon.some(
            (entry) => entry.card.instanceId === resolution.sourceCardInstanceId,
          )
        ) {
          throw new Error("That Pantheon effect is no longer available.");
        }
      }
      this.destroyMajorArcanaFromHand(room, player, player, value);
      this.completePrompt(room, player, prompt);
      return;
    }
    if (prompt.type === "commander") {
      if (typeof value !== "string") {
        throw new Error("Choose a card from your hand.");
      }
      this.continueCommanderPrompt(room, player, prompt, value);
      return;
    }
    throw new Error("This prompt cannot be answered with that action.");
  }

  private continueCommanderPrompt(
    room: InternalRoom,
    player: InternalPlayer,
    prompt: PendingPrompt,
    cardInstanceId: string,
  ): void {
    const replacementAction = prompt.data?.replacementAction;
    if (typeof replacementAction === "string") {
      const cardName = String(prompt.data?.cardName ?? "");
      if (replacementAction === "purge-commander-and-summon") {
        this.purgeCommanderAndSummon(room, player, cardName, cardInstanceId);
      } else if (replacementAction === "destroy-commander-and-summon") {
        this.destroyCommanderAndSummon(room, player, player, cardInstanceId);
      } else if (replacementAction === "summon-after-copied-effect") {
        player.commander = this.summonAfterCopiedEffect(room, player, cardInstanceId);
      } else {
        throw new Error("That Commander replacement choice is no longer available.");
      }
      this.writeInActionLog(
        room,
        `${player.nickname} summoned a new Commander.`,
        "action",
        player.id,
      );
      if (prompt.data?.resolutionId) {
        room.pendingMajorArcanaResolutions
          .get(String(prompt.data.resolutionId))
          ?.revealPlayerIds.add(player.id);
      }
      this.completePrompt(room, player, prompt);
      return;
    }

    if (cardInstanceId !== "none") {
      player.commander = this.takeCardFrom(player.hand, cardInstanceId);
    }
    player.commanderFaceUp = false;
    player.commanderInstantResolved = false;
    this.writeInActionLog(
      room,
      `${player.nickname} summoned a new Commander.`,
      "action",
      player.id,
    );
    if (prompt.data?.source === "summon-commander" && prompt.data.resolutionId) {
      room.pendingMajorArcanaResolutions
        .get(String(prompt.data.resolutionId))
        ?.revealPlayerIds.add(player.id);
    }
    room.prompts.delete(player.id);
    if (!prompt.data?.resolutionId && !this.hasPendingCommanderPrompts(room)) {
      if (prompt.data?.source === "betrayal") {
        for (const owner of room.players) {
          owner.commanderFaceUp = owner.commander !== null;
        }
      } else {
        player.commanderFaceUp = player.commander !== null;
        this.writeInActionLog(
          room,
          `${player.nickname}'s new Commander is revealed.`,
          "system",
          player.id,
        );
      }
    }
    this.completePrompt(room, player, prompt);
  }

  private queuePrompt(
    room: InternalRoom,
    prompt: PendingPrompt,
    resolutionId = room.resolvingMajorArcanaId ?? undefined,
  ): void {
    let queuedPrompt = prompt;
    if (resolutionId) {
      const resolution = room.pendingMajorArcanaResolutions.get(resolutionId);
      if (!resolution) {
        throw new Error("The Major Arcana resolution is no longer available.");
      }
      queuedPrompt = {
        ...prompt,
        data: { ...prompt.data, resolutionId },
      };
      resolution.pendingPromptIds.add(prompt.id);
    }

    if (!room.prompts.has(prompt.playerId)) {
      room.prompts.set(prompt.playerId, queuedPrompt);
      return;
    }

    const queue = room.promptQueues.get(prompt.playerId) ?? [];
    queue.push(queuedPrompt);
    room.promptQueues.set(prompt.playerId, queue);
  }

  private createMajorArcanaResolution(
    room: InternalRoom,
    player: InternalPlayer,
    sourceCard: CardInstance,
    sourceCardName: string,
    sourceEffect: "instant" | "pantheon",
  ): PendingMajorArcanaResolution {
    const resolution: PendingMajorArcanaResolution = {
      id: makeId(),
      sourcePlayerId: player.id,
      sourceCardInstanceId: sourceCard.instanceId,
      sourceEffect,
      completionCardName: sourceCardName,
      completionEffect: sourceEffect,
      copiedFromMind: false,
      pendingPromptIds: new Set(),
      pendingDeploymentIds: new Set(),
      revealAllCommanders: false,
      revealPlayerIds: new Set(),
      checkForWin: false,
      finishRoundWinnerId: null,
    };
    room.pendingMajorArcanaResolutions.set(resolution.id, resolution);
    return resolution;
  }

  private hasPendingCommanderPrompts(room: InternalRoom): boolean {
    return (
      [...room.prompts.values()].some((prompt) => prompt.type === "commander") ||
      [...room.promptQueues.values()].some((prompts) =>
        prompts.some((prompt) => prompt.type === "commander"),
      )
    );
  }

  private completePrompt(room: InternalRoom, player: InternalPlayer, prompt: PendingPrompt): void {
    if (room.prompts.get(player.id)?.id === prompt.id) {
      room.prompts.delete(player.id);
    }

    const resolutionId = String(prompt.data?.resolutionId ?? "");
    const resolution = room.pendingMajorArcanaResolutions.get(resolutionId);
    resolution?.pendingPromptIds.delete(prompt.id);

    this.activateNextPrompt(room, player);
    this.offerQueuedDeployment(room, player);

    if (resolution && this.isMajorArcanaResolutionReady(resolution)) {
      this.finalizeMajorArcanaResolution(room, resolution);
    }
  }

  private activateNextPrompt(room: InternalRoom, player: InternalPlayer): void {
    if (room.prompts.has(player.id)) {
      return;
    }
    const queue = room.promptQueues.get(player.id);
    while (queue?.length) {
      const next = queue.shift()!;
      const resolutionId = String(next.data?.resolutionId ?? "");
      if (resolutionId && !room.pendingMajorArcanaResolutions.has(resolutionId)) {
        continue;
      }
      room.prompts.set(player.id, next);
      break;
    }
    if (queue && !queue.length) {
      room.promptQueues.delete(player.id);
    }
  }

  private isMajorArcanaResolutionReady(resolution: PendingMajorArcanaResolution): boolean {
    return resolution.pendingPromptIds.size === 0 && resolution.pendingDeploymentIds.size === 0;
  }

  private finalizeMajorArcanaResolution(
    room: InternalRoom,
    resolution: PendingMajorArcanaResolution,
  ): void {
    if (
      !this.isMajorArcanaResolutionReady(resolution) ||
      !room.pendingMajorArcanaResolutions.delete(resolution.id)
    ) {
      return;
    }

    const source = room.players.find((player) => player.id === resolution.sourcePlayerId);
    if (!source) {
      return;
    }
    if (resolution.sourceEffect === "instant") {
      if (!source.resolvedInstants.includes(resolution.sourceCardInstanceId)) {
        source.resolvedInstants.push(resolution.sourceCardInstanceId);
      }
      if (source.commander?.instanceId === resolution.sourceCardInstanceId) {
        source.commanderInstantResolved = true;
      }
    } else {
      const entry = source.pantheon.find(
        (item) => item.card.instanceId === resolution.sourceCardInstanceId,
      );
      if (entry) {
        entry.faceUp = false;
      }
    }

    if (resolution.revealAllCommanders) {
      for (const player of room.players) {
        player.commanderFaceUp = player.commander !== null;
      }
      this.writeInActionLog(room, "Betrayal Commanders revealed simultaneously.", "system");
    }
    for (const playerId of resolution.revealPlayerIds) {
      const player = room.players.find((entry) => entry.id === playerId);
      if (player?.commander) {
        player.commanderFaceUp = true;
        this.writeInActionLog(
          room,
          `${player.nickname}'s new Commander was revealed.`,
          "system",
          player.id,
        );
      }
    }

    if (resolution.finishRoundWinnerId) {
      const winnerId = resolution.finishRoundWinnerId;
      room.FoolRoundWinnerId = winnerId;
      room.roundWinnerId = winnerId;
      room.phase = "END_PHASE";
      room.activePlayerId = null;
      this.writeInActionLog(
        room,
        `${source.nickname} wins the Round immediately with The Fool.`,
        "round",
        source.id,
      );
      this.finishRound(room, winnerId);
    } else if (resolution.checkForWin) {
      this.checkForWin(room, source);
    }
  }

  private handlePlayerLeaving(room: InternalRoom, playerId: string): void {
    const sourceResolutions = [...room.pendingMajorArcanaResolutions.values()].filter(
      (resolution) => resolution.sourcePlayerId === playerId,
    );
    for (const resolution of sourceResolutions) {
      this.dropMajorArcanaResolution(room, resolution.id);
    }

    const activePrompt = room.prompts.get(playerId);
    if (activePrompt) {
      const resolutionId = String(activePrompt.data?.resolutionId ?? "");
      room.pendingMajorArcanaResolutions
        .get(resolutionId)
        ?.pendingPromptIds.delete(activePrompt.id);
      room.prompts.delete(playerId);
    }
    for (const prompt of room.promptQueues.get(playerId) ?? []) {
      const resolutionId = String(prompt.data?.resolutionId ?? "");
      room.pendingMajorArcanaResolutions.get(resolutionId)?.pendingPromptIds.delete(prompt.id);
    }
    room.promptQueues.delete(playerId);

    const player = room.players.find((entry) => entry.id === playerId);
    if (player) {
      for (const deployment of player.queuedDeployments) {
        if (deployment.resolutionId) {
          room.pendingMajorArcanaResolutions
            .get(deployment.resolutionId)
            ?.pendingDeploymentIds.delete(deployment.card.instanceId);
        }
      }
      player.queuedDeployments = [];
    }

    for (const resolution of room.pendingMajorArcanaResolutions.values()) {
      if (this.isMajorArcanaResolutionReady(resolution)) {
        this.finalizeMajorArcanaResolution(room, resolution);
      }
    }
    for (const remainingPlayer of room.players) {
      this.activateNextPrompt(room, remainingPlayer);
      this.offerQueuedDeployment(room, remainingPlayer);
    }
  }

  private dropMajorArcanaResolution(room: InternalRoom, resolutionId: string): void {
    if (!room.pendingMajorArcanaResolutions.delete(resolutionId)) {
      return;
    }
    for (const [playerId, prompt] of room.prompts) {
      if (prompt.data?.resolutionId === resolutionId) {
        room.prompts.delete(playerId);
      }
    }
    for (const [playerId, prompts] of room.promptQueues) {
      const retained = prompts.filter((prompt) => prompt.data?.resolutionId !== resolutionId);
      if (retained.length) {
        room.promptQueues.set(playerId, retained);
      } else {
        room.promptQueues.delete(playerId);
      }
    }
    for (const player of room.players) {
      player.queuedDeployments = player.queuedDeployments.filter(
        (deployment) => deployment.resolutionId !== resolutionId,
      );
    }
  }

  private setTurnOrder(room: InternalRoom, order: string[]): void {
    if (
      order.length !== room.players.length ||
      new Set(order).size !== order.length ||
      order.some((id) => !room.players.some((p) => p.id === id))
    ) {
      throw new Error("Turn order must contain each player exactly once.");
    }
    room.turnOrder = order;
    order.forEach((id, index) => {
      this.findPlayerFromId(room, id).turnOrderIndex = index + 1;
    });
    room.turnIndex = 0;
    room.activePlayerId = room.turnOrder[0] ?? null;
    this.writeInActionLog(
      room,
      `Turn order: ${order.map((id) => this.findPlayerFromId(room, id).nickname).join(" → ")}.`,
      "system",
    );
  }

  // Orders by the number of the Commander. Breaks tie with "isClassic"
  private orderedPlayers(room: InternalRoom): InternalPlayer[] {
    return [...room.players].sort((a, b) => {
      const ca = a.commander ? this.catalogue.templateFor(a.commander) : null;
      const cb = b.commander ? this.catalogue.templateFor(b.commander) : null;
      if (!ca || !cb) {
        return ca ? -1 : cb ? 1 : 0;
      }
      return cb.number - ca.number || Number(cb.isClassic) - Number(ca.isClassic);
    });
  }

  private playColumn(room: InternalRoom, player: InternalPlayer, suit: Suit): void {
    if (player.columnsPlayed.length >= this.maxColumns(room, player)) {
      throw new Error("You cannot play any more Columns.");
    }

    if (
      this.hasPantheonPassive(room, player, "The Wounded") &&
      (suit === "Swords" || suit === "Pentacles")
    ) {
      throw new Error("The Wounded prevents you from playing this Column.");
    }
    if (this.hasPantheonPassive(room, player, "The Emperor") && suit === "Wands") {
      throw new Error("The Emperor prevents you from playing this Column.");
    }
    if (room.devilChosenColumn !== null && room.devilChosenColumn !== suit) {
      throw new Error("The Devil's distortion does not allow you to play this Column.");
    }
    const cards = player.columns[suit];
    if (!cards.length) {
      throw new Error("This column is empty.");
    }
    player.columns[suit] = [];
    player.playedMinorArcana.push(...cards.map((card) => ({ card, effectResolved: false })));
    player.columnsPlayed.push(suit);
    player.playedThisRound = true;
    this.writeInActionLog(
      room,
      `${player.nickname} played the ${suit} column (${cards.length} card${cards.length === 1 ? "" : "s"}).`,
      "action",
      player.id,
    );
  }

  private resolveMinorArcana(
    room: InternalRoom,
    player: InternalPlayer,
    action: Extract<GameAction, { type: "resolve-minor-arcana" }>,
  ): void {
    // Did the player play the Minor Arcana?
    const played = player.playedMinorArcana.find(
      (entry) => entry.card.instanceId === action.cardInstanceId,
    );
    if (!played || played.effectResolved) {
      throw new Error("You cannot resolve this effect.");
    }
    const template = this.catalogue.templateFor(played.card);

    switch (template.rank) {
      case "King":
        this.resolveKing(room, player);
        break;
      case "Queen":
        this.deployMinorArcanaFromDeck(room, player, 2);
        break;
      case "Knight":
        this.resolveKnight(room, player, action);
        break;
      case "Page":
        this.resolvePage(room, player);
        break;
      case "Sigil":
        // TODO: Add functions to resolve Sigils
        if (template.suit === "Pentacles") {
          this.deployMinorArcanaFromDeck(room, player, 1);
        } else if (template.suit === "Cups") {
          if (this.allCardsInFieldForPlayer(player).length <= 0) {
            throw new Error("There are no Minor Arcana left in your Field");
          }
          const card = this.findCardInPlayerField(player, action.targetCardId);
          if (!card || !action.targetColumn || !SUITS.includes(action.targetColumn)) {
            throw new Error("Choose a Field card and destination column.");
          }
          this.removeMinorArcanaFromField(player, card.instanceId);
          player.columns[action.targetColumn].push(card);
        } else if (template.suit === "Wands") {
          if (this.allCardsInFieldForPlayer(player).length <= 0) {
            throw new Error("There are no Minor Arcana left in your Field");
          }
          const card = this.findCardInPlayerField(player, action.targetCardId);
          if (!card) {
            throw new Error("Choose a Minor Arcana in your Field.");
          }
          this.removeMinorArcanaFromField(player, card.instanceId);
          player.playedMinorArcana.push({ card, effectResolved: false });
        }
        break;
    }
    played.effectResolved = true;
    this.writeInActionLog(
      room,
      `${player.nickname} resolved ${this.printCardInfo(room, played.card)}.`,
      "effect",
      player.id,
    );
  }

  private resolveKing(room: InternalRoom, player: InternalPlayer) {
    player.resolvedKingsCount += 1;
    this.writeInActionLog(
      room,
      `${player.nickname} resolved a King. Their Minor Arcana score is now ×${2 ** player.resolvedKingsCount}.`,
      "effect",
      player.id,
    );
  }

  private resolveKnight(
    room: InternalRoom,
    player: InternalPlayer,
    action: Extract<GameAction, { type: "resolve-minor-arcana" }>,
  ) {
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield Prevents destroying Minor Arcana.");
    }
    if (
      !room.players.some(
        (other) => other.id !== player.id && this.allCardsInFieldForPlayer(other).length > 0,
      )
    ) {
      throw new Error("There are no Minor Arcana for you to destroy.");
    }

    if (!(action.selectedCardIds ?? []).length) {
      throw new Error("You must select at least one Minor Arcana to destroy.");
    }
    this.destroySelectedMinorArcana(room, player, action.selectedCardIds ?? [], 2);
  }

  private resolvePage(room: InternalRoom, player: InternalPlayer) {
    if (player.destinySide === "FATE") {
      throw new Error("You already have the Fate Card.");
    }
    player.destinySide = "FATE";
    this.writeInActionLog(room, `${player.nickname} flipped their Doom card`, "effect", player.id);
  }

  private resolveInstantEffect(
    room: InternalRoom,
    player: InternalPlayer,
    action: Extract<GameAction, { type: "resolve-instant" }>,
  ): void {
    const commander = player.commander;
    if (!commander) {
      throw new Error("You do not have a Commander.");
    }
    if (player.commanderInstantResolved) {
      throw new Error("This Commander's Instant effect cannot be resolved.");
    }
    const template = this.catalogue.templateFor(commander);
    if (!template.instantEffect) {
      throw new Error("This Commander has no Instant effect.");
    }
    const resolution = this.createMajorArcanaResolution(
      room,
      player,
      commander,
      template.name,
      "instant",
    );
    const previousResolutionId = room.resolvingMajorArcanaId;
    room.resolvingMajorArcanaId = resolution.id;
    try {
      this.applyInstantEffect(room, player, template, action, resolution);
    } catch (error) {
      this.dropMajorArcanaResolution(room, resolution.id);
      throw error;
    } finally {
      room.resolvingMajorArcanaId = previousResolutionId;
    }
    if (this.isMajorArcanaResolutionReady(resolution)) {
      this.finalizeMajorArcanaResolution(room, resolution);
    }
  }

  private resolvePantheonEffect(
    room: InternalRoom,
    player: InternalPlayer,
    action: Extract<GameAction, { type: "resolve-pantheon" }>,
  ): void {
    const entry = player.pantheon.find((item) => item.card.instanceId === action.cardInstanceId);
    if (!entry?.faceUp) {
      throw new Error("Choose a face up card in your Pantheon.");
    }
    const template = this.catalogue.templateFor(entry.card);
    if (!template.pantheonEffect) {
      throw new Error("That card has no Pantheon effect.");
    }
    if (this.obeliskDistortion(room)) {
      throw new Error("The Obelisk blocks Pantheon effects.");
    }
    const resolution = this.createMajorArcanaResolution(
      room,
      player,
      entry.card,
      template.name,
      "pantheon",
    );
    const previousResolutionId = room.resolvingMajorArcanaId;
    room.resolvingMajorArcanaId = resolution.id;
    try {
      this.applyPantheonEffect(room, player, template, action, resolution);
    } catch (error) {
      this.dropMajorArcanaResolution(room, resolution.id);
      throw error;
    } finally {
      room.resolvingMajorArcanaId = previousResolutionId;
    }
    if (this.isMajorArcanaResolutionReady(resolution)) {
      this.finalizeMajorArcanaResolution(room, resolution);
    }
  }

  private applyInstantEffect(
    room: InternalRoom,
    player: InternalPlayer,
    template: CardTemplate,
    action: Extract<GameAction, { type: "resolve-instant" }>,
    resolution: PendingMajorArcanaResolution,
    copiedFromMind = false,
  ): void {
    const name = template.name;
    const findTargetPlayer = () => {
      const target = room.players.find((p) => p.id === action.targetPlayerId && p.id !== player.id);
      if (!target) {
        throw new Error("Choose a target opponent.");
      }
      return target;
    };
    // Write in the log BEFORE resolving the effect
    const mindText = resolution.copiedFromMind ? " through Mind" : "";
    this.writeInActionLog(
      room,
      `${player.nickname} resolves ${resolution.completionCardName}'s instant effect${mindText}.`,
      "effect",
      player.id,
    );
    switch (name) {
      case "The Fool": {
        const opponents = room.players.filter((other) => other.id !== player.id);
        if (opponents.some((other) => player.pantheon.length < other.pantheon.length)) {
          resolution.finishRoundWinnerId = player.id;
        }
        return;
      }
      case "Mind": {
        const mindCopy =
          action.mindCopy ??
          (action.targetCardId && (action.choice === "pantheon" || action.choice === "instant")
            ? { targetCardId: action.targetCardId, choice: action.choice }
            : undefined);
        const selectedCard =
          mindCopy && room.majorDiscard.find((entry) => entry.instanceId === mindCopy.targetCardId);
        if (!selectedCard || !mindCopy) {
          throw new Error(
            "Choose a Pantheon or Instant effect of a Major Arcana in the Discard Pile.",
          );
        }
        const chosen = this.catalogue.templateFor(selectedCard);
        const chosenEffect = mindCopy.choice;
        if (chosenEffect === "pantheon" && chosen.pantheonEffect && this.obeliskDistortion(room)) {
          throw new Error("The Obelisk blocks Pantheon effects.");
        }
        const card = this.purgeMajorArcanaFromDiscard(room, mindCopy.targetCardId);
        this.writeInActionLog(
          room,
          `${player.nickname} purged ${this.catalogue.templateFor(card).name} with Mind.`,
          "effect",
          player.id,
        );
        if (chosenEffect === "pantheon" && chosen.pantheonEffect) {
          resolution.completionCardName = chosen.name;
          resolution.completionEffect = "pantheon";
          resolution.copiedFromMind = true;
          this.applyPantheonEffect(room, player, chosen, action, resolution);
        } else if (chosenEffect === "instant" && chosen.instantEffect) {
          resolution.completionCardName = chosen.name;
          resolution.completionEffect = "instant";
          resolution.copiedFromMind = true;
          this.applyInstantEffect(room, player, chosen, action, resolution, true);
        }
        return;
      }
      case "The Merchant": {
        const pentaclesDestroyed = this.destroyMinorArcanaMatching(
          room,
          player,
          room.players,
          (card) => this.catalogue.templateFor(card).suit === "Pentacles",
        );
        player.extraRoundPoints += pentaclesDestroyed.length * 5;
        return;
      }
      case "The Magician": {
        this.deployMinorArcanaFromDeck(room, player, 4);
        return;
      }
      case "The Assassin": {
        const target = findTargetPlayer();
        const cards = this.destroyAllMajorArcanaInHand(room, player, target);
        const destroyedNumbers = cards
          .filter((card) => !target.hand.some((item) => item.instanceId === card.instanceId))
          .map((card) => this.catalogue.templateFor(card).number);
        if (destroyedNumbers.length) {
          player.extraRoundPoints += Math.min(...destroyedNumbers);
        }
        return;
      }
      case "The High Priestess": {
        const target = findTargetPlayer();
        player.hand.push(...target.hand.splice(0));
        return;
      }
      case "The Witch": {
        this.drawMajorArcana(room, player, 3);
        return;
      }
      case "The Empress": {
        for (const id of action.selectedCardIds ?? []) {
          const card = player.hand.find((item) => item.instanceId === id);
          if (card) {
            this.destroyMajorArcanaFromHand(room, player, player, id);
          }
        }
        this.drawMajorArcana(room, player, Math.max(0, 5 - player.hand.length));
        return;
      }
      case "Time": {
        if (player.commander && this.cardHasName(player.commander, template.name)) {
          if (!action.commanderChoiceId) {
            throw new Error("Choose a new Commander.");
          }
          this.purgeCommanderAndSummon(room, player, template.name, action.commanderChoiceId);
        } else if (copiedFromMind) {
          if (this.shieldDistortion(room)) {
            throw new Error("The Shield prevents purging Time.");
          }
          if (!action.commanderChoiceId) {
            throw new Error("Choose a new Commander.");
          }
          player.commander = this.summonAfterCopiedEffect(room, player, action.commanderChoiceId);
        } else {
          throw new Error("Time must be your Commander to resolve its Instant effect.");
        }
        resolution.revealPlayerIds.add(player.id);
        this.writeInActionLog(
          room,
          `${player.nickname} summoned a new Commander.`,
          "action",
          player.id,
        );
        return;
      }
      case "Hope": {
        this.destroyAllMajorArcanaInHand(room, player, player);
        this.destroyMinorArcanaMatching(room, player, [player], () => true);
        this.deployMinorArcanaFromDeck(room, player, 4);
        this.drawMajorArcana(room, player, 4);
        if (player.hand.length) {
          this.queuePrompt(room, {
            id: makeId(),
            playerId: player.id,
            type: "commander",
            title: "Hope: choose a new Commander",
            options: player.hand.map((card) => ({
              id: card.instanceId,
              label: this.printCardInfo(room, card),
            })),
            data: {
              source: "summon-commander",
              replacementAction: "destroy-commander-and-summon",
            },
          });
        } else {
          throw new Error("No Major Arcana is available to summon as your new Commander.");
        }

        return;
      }
      case "The Hierophant": {
        const target = findTargetPlayer();
        const column = action.targetColumn;
        if (!column || !SUITS.includes(column)) {
          throw new Error("Choose an opponent's column.");
        }
        const cards = target.columns[column].splice(0);
        for (const card of cards) {
          const playedMinorArcana = { card, effectResolved: false };
          player.playedMinorArcana.push(playedMinorArcana);
        }
        return;
      }
      case "Betrayal": {
        for (const player of room.players) {
          if (player.commander) {
            this.destroyCommander(room, player, player);
          }
        }
        resolution.revealAllCommanders = true;
        for (const owner of room.players) {
          owner.commanderInstantResolved = false;
          if (owner.hand.length) {
            this.queuePrompt(room, {
              id: makeId(),
              playerId: owner.id,
              type: "commander",
              title: "Betrayal: summon a new Commander",
              options: owner.hand.map((card) => ({
                id: card.instanceId,
                label: this.printCardInfo(room, card),
              })),
              data: { source: "betrayal" },
            });
          }
        }
        return;
      }
      case "The Lovers": {
        const target = findTargetPlayer();
        const chosenCard = target.pantheon.find(
          (item) =>
            item.card.instanceId === action.targetCardId &&
            item.faceUp &&
            this.catalogue.templateFor(item.card).cardType === "Major Arcana" &&
            this.catalogue.templateFor(item.card).name !== "The Fool",
        );
        if (!chosenCard) {
          throw new Error("Choose a face up Major Arcana in an opponent's Pantheon.");
        }
        if (!player.commander) {
          throw new Error("The Lovers is no longer your Commander.");
        }
        const commander = player.commander;
        // Swap the player's Commander
        player.commander = chosenCard.card;
        player.commanderFaceUp = true;
        player.commanderInstantResolved = false;
        chosenCard.card = commander;
        chosenCard.faceUp = true;
        return;
      }
      case "Wrath": {
        const cards = this.destroyAllMajorArcanaInHand(room, player, player);
        if (cards.length) {
          player.extraRoundPoints += Math.min(
            ...cards.map((card) => this.catalogue.templateFor(card).number),
          );
        }
        return;
      }
      case "The Chariot": {
        const removedCard = this.removeMinorArcanaFromFields(
          room.players.filter((target) => target.id !== player.id),
          () => true,
          Infinity,
        );
        for (const { card } of removedCard) {
          this.deployMinorArcana(room, player, card);
        }
        return;
      }
      case "The Wounded": {
        if (!player.commander || !this.cardHasName(player.commander, template.name)) {
          throw new Error("The Wounded is no longer your Commander.");
        }
        const target = findTargetPlayer();
        const replacement = action.commanderChoiceId
          ? player.hand.find(
              (card) =>
                card.instanceId === action.commanderChoiceId &&
                this.catalogue.templateFor(card).cardType === "Major Arcana",
            )
          : undefined;
        if (!replacement) {
          throw new Error("Choose a new Commander from your hand.");
        }
        target.pantheon.push({ card: player.commander, faceUp: true });
        player.commander = this.takeCardFrom(player.hand, replacement.instanceId);
        player.commanderFaceUp = true;
        player.commanderInstantResolved = false;
        this.checkForWin(room, target);
        return;
      }
      case "Catalyst": {
        player.resolvedCatalyst = true;
        return;
      }
      case "Strength": {
        player.resolvedStrength = true;
        return;
      }
      case "The Hermit": {
        findTargetPlayer().extraRoundPoints -= 5;
        return;
      }
      case "Wheel Of Fortune": {
        if (!action.targetSuit || !SUITS.includes(action.targetSuit)) {
          throw new Error("Choose one of the four suits.");
        }
        const card = this.drawMinorArcana(room);
        if (!card) {
          return;
        }
        const suit = this.catalogue.templateFor(card).suit;
        if (suit === action.targetSuit) {
          player.pantheon.push({ card, faceUp: false });
          this.checkForWin(room, player);
        } else {
          this.deployMinorArcana(room, player, card);
        }
        return;
      }
      case "Envy": {
        const chosenCard = player.pantheon.find(
          (item) =>
            item.card.instanceId === action.targetCardId &&
            item.faceUp &&
            this.catalogue.templateFor(item.card).name !== "The Fool",
        );
        if (!chosenCard) {
          throw new Error("Choose a face up card other than The Fool in your Pantheon.");
        }
        chosenCard.faceUp = false;
        this.deployMinorArcanaFromDeck(room, player, 4);
        return;
      }
      case "The Hanged Man": {
        const selectedCardIds = action.selectedCardIds ?? [];
        const selectedIds = new Set(selectedCardIds);
        const fieldCards = Object.values(player.columns).flat();
        if (
          selectedIds.size !== selectedCardIds.length ||
          selectedCardIds.some((cardId) => !fieldCards.some((card) => card.instanceId === cardId))
        ) {
          throw new Error("Choose cards from your Field.");
        }
        if (selectedCardIds.length && this.shieldDistortion(room)) {
          throw new Error("The Shield prevents destroying or purging cards.");
        }
        const destroyed = this.destroyMinorArcanaMatching(room, player, [player], (card) =>
          selectedIds.has(card.instanceId),
        );
        this.deployMinorArcanaFromDeck(room, player, destroyed.length);
        return;
      }
      case "Conquest": {
        const destroyed = this.destroyMinorArcanaMatching(
          room,
          player,
          room.players,
          (card) => this.catalogue.templateFor(card).rank === "King",
        );
        player.extraRoundPoints += destroyed.length * 5;
        return;
      }
      case "Gluttony": {
        if (player.playedThisRound) {
          throw new Error("You have already played Minor Arcana this round.");
        }
        const allMinorArcanaFromFields: RemovedMinorArcana[] = this.removeMinorArcanaFromFields(
          room.players,
          () => true,
          Infinity,
        );
        for (const removedMinorArcana of allMinorArcanaFromFields) {
          player.playedMinorArcana.push({ card: removedMinorArcana.card, effectResolved: true });
        }
        player.playedThisRound = true;
        return;
      }
      case "Temperance": {
        const card = room.majorDiscard.find((item) => item.instanceId === action.targetCardId);
        if (!card) {
          throw new Error("Choose a Major Arcana in the Discard Pile.");
        }
        if (this.catalogue.templateFor(card).name === "Temperance") {
          throw new Error("Temperance cannot choose itself.");
        }
        room.majorDiscard.splice(room.majorDiscard.indexOf(card), 1);
        player.hand.push(card);
        return;
      }
      case "The Prophet": {
        for (const target of room.players.filter((p) => p.id !== player.id)) {
          if (target.destinySide === "FATE") {
            target.destinySide = "DOOM";
          }
        }
        return;
      }
      case "The Wild": {
        this.deployRankFromDiscard(room, player, "Page");
        return;
      }
      case "The Tower": {
        for (const target of room.players) {
          target.destinySide = target.destinySide === "FATE" ? "DOOM" : "FATE";
        }
        return;
      }
      case "Darkness": {
        const opponents = room.players.filter((owner) => owner.id !== player.id);
        const allWands = this.removeMinorArcanaFromFieldsBySuit(opponents, "Wands");
        for (const card of allWands) {
          this.deployMinorArcana(room, player, card);
        }
        return;
      }
      case "The Star": {
        player.destinySide = "FATE";
        return;
      }
      case "Space":
      case "The Sun": {
        this.drawMajorArcana(room, player, 1);
        if (player.hand.length && !this.shieldDistortion(room)) {
          this.promptDestroyMajorArcanaInHand(
            room,
            player,
            name,
            "instant",
            resolution.sourceCardInstanceId,
          );
        }
        return;
      }
      default:
        throw new Error(`${template.name}'s Instant effect does not have a game rule handler.`);
    }
  }

  private applyPantheonEffect(
    room: InternalRoom,
    player: InternalPlayer,
    template: CardTemplate,
    action: Extract<
      GameAction,
      { type: "resolve-instant" | "resolve-pantheon" | "resolve-minor-arcana" | "resolve-passive" }
    >,
    resolution: PendingMajorArcanaResolution,
  ): void {
    const name = template.name;
    const findTargetPlayer = () => {
      const target = room.players.find((p) => p.id === action.targetPlayerId && p.id !== player.id);
      if (!target) {
        throw new Error("Choose a target opponent.");
      }
      return target;
    };
    switch (name) {
      case "Wrath":
        this.destroyMinorArcanaMatching(
          room,
          player,
          room.players.filter((target) => target.id !== player.id),
          () => true,
        );
        return;
      case "Wheel Of Fortune":
        if (!action.targetSuit || !SUITS.includes(action.targetSuit)) {
          throw new Error("Choose one of the four suits.");
        }
        const card = this.drawMinorArcana(room);
        if (!card) {
          return;
        }
        const suit = this.catalogue.templateFor(card).suit;
        if (suit === action.targetSuit) {
          player.pantheon.push({ card, faceUp: false });
          this.checkForWin(room, player);
        } else {
          this.deployMinorArcana(room, player, card);
        }
        return;
      case "The Shield":
        this.deployRankFromDiscard(room, player, "King");
        return;
      case "Justice":
        this.deployRankFromDiscard(room, player, "Queen");
        return;
      case "Envy": {
        const target = findTargetPlayer();
        if (!target.commander) {
          throw new Error("That player has no Commander.");
        }
        player.hand.push(target.commander);
        target.commander = null;
        target.commanderFaceUp = false;
        resolution.revealPlayerIds.add(target.id);
        if (target.hand.length) {
          this.queuePrompt(room, {
            id: makeId(),
            playerId: target.id,
            type: "commander",
            title: "Envy: summon a new Commander",
            options: target.hand.map((card) => ({
              id: card.instanceId,
              label: this.printCardInfo(room, card),
            })),
            data: { source: "envy" },
          });
        }
        return;
      }
      case "Temperance": {
        const playerPantheonCard = player.pantheon.find(
          (pantheonCard) =>
            pantheonCard.card.instanceId === action.targetCardId &&
            pantheonCard.faceUp &&
            // Temperance cannot target itself
            pantheonCard.card.instanceId !== action.cardInstanceId,
        );
        const targetPlayer = findTargetPlayer();
        const opponentPantheonCard = targetPlayer.pantheon.find(
          (pantheonCard) => pantheonCard.card.instanceId === action.choice,
        );
        if (!playerPantheonCard || !opponentPantheonCard) {
          throw new Error(
            "Choose a face up Major Arcana in your Pantheon one in an opponent's Pantheon.",
          );
        }
        if (
          this.catalogue.templateFor(playerPantheonCard.card).cardType !== "Major Arcana" ||
          this.catalogue.templateFor(playerPantheonCard.card).name === "The Fool" ||
          this.catalogue.templateFor(playerPantheonCard.card).name === "Temperance"
        ) {
          throw new Error("The card you selected cannot be swapped.");
        }
        if (
          this.catalogue.templateFor(opponentPantheonCard.card).cardType !== "Major Arcana" ||
          this.catalogue.templateFor(opponentPantheonCard.card).name === "The Fool"
        ) {
          throw new Error("The card you selected cannot be swapped.");
        }
        [playerPantheonCard.card, opponentPantheonCard.card] = [
          opponentPantheonCard.card,
          playerPantheonCard.card,
        ];
        return;
      }
      case "The Tower":
        for (const target of room.players) {
          target.destinySide = target.destinySide === "FATE" ? "DOOM" : "FATE";
        }
        return;
      case "Darkness": {
        for (const player of room.players) {
          if (player.destinySide === "DOOM") {
            this.deployMinorArcanaFromDeck(room, player, 2);
          }
        }
        return;
      }
      case "The Star": {
        let numberOfPentaclesInField = 0;
        for (const cards of Object.values(player.columns)) {
          numberOfPentaclesInField += cards.filter(
            (card) => this.catalogue.templateFor(card).suit === "Pentacles",
          ).length;
        }
        this.deployMinorArcanaFromDeck(room, player, numberOfPentaclesInField * 2);
        return;
      }
      case "The Abyss": {
        const target = findTargetPlayer();
        this.purgeCommander(room, target);
        resolution.revealPlayerIds.add(target.id);
        if (target.hand.length) {
          this.queuePrompt(room, {
            id: makeId(),
            playerId: target.id,
            type: "commander",
            title: "The Abyss: summon a new Commander",
            options: target.hand.map((card) => ({
              id: card.instanceId,
              label: this.printCardInfo(room, card),
            })),
            data: { source: "abyss" },
          });
        }
        return;
      }
      case "The Moon": {
        this.drawMajorArcana(room, player, 3);
        if (player.hand.length && !this.shieldDistortion(room)) {
          this.promptDestroyMajorArcanaInHand(
            room,
            player,
            name,
            "pantheon",
            resolution.sourceCardInstanceId,
          );
        }
        return;
      }
      case "Space": {
        const time = room.purgedPile.find((card) => this.cardHasName(card, "Time"));
        if (time) {
          player.hand.push(this.takeCardFrom(room.purgedPile, time.instanceId));
        }
        return;
      }
      case "Leviathan":
        if (player.destinySide !== "DOOM") {
          throw new Error("You already have the Fate card.");
        } else if (player.destinySide === "DOOM") {
          player.destinySide = "FATE";
        }
        return;
      case "Judgement": {
        const card = room.majorDiscard.find((item) => item.instanceId === action.targetCardId);
        if (!card) {
          throw new Error("Choose a Major Arcana in the Discard Pile.");
        }
        if (card.instanceId === action.cardInstanceId) {
          throw new Error("Judgement cannot choose itself.");
        }
        // When Mind copies this effect, it cannot choose Judgement as a target.
        if (this.cardHasName(card, "Judgement")) {
          throw new Error("Judgement cannot choose itself.");
        }
        room.majorDiscard.splice(room.majorDiscard.indexOf(card), 1);
        if (player.commander) {
          room.majorDiscard.push(player.commander);
        }
        player.commander = card;
        player.commanderFaceUp = true;
        player.commanderInstantResolved = false;
        return;
      }
      case "The World": {
        const chosenCard = player.pantheon.find(
          (item) => item.card.instanceId === action.targetCardId,
        );
        if (!chosenCard) {
          throw new Error("Choose a card in your Pantheon.");
        }
        // It cannot flip itself
        if (chosenCard.card.instanceId === action.cardInstanceId) {
          throw new Error("Choose another Major Arcana in your Pantheon.");
        }
        if (this.catalogue.templateFor(chosenCard.card).cardType !== "Major Arcana") {
          throw new Error("Choose another Major Arcana in your Pantheon.");
        }
        if (this.cardHasName(chosenCard.card, "The Fool")) {
          throw new Error("The Fool cannot be flipped.");
        }
        // Flip the chosen Major Arcana
        chosenCard.faceUp = !chosenCard.faceUp;
        return;
      }
      default:
        throw new Error(`${template.name}'s Pantheon effect does not have a game rule handler.`);
    }
  }

  private resolveFate(room: InternalRoom, player: InternalPlayer, newCommanderId: string): void {
    if (player.destinySide !== "FATE") {
      throw new Error("You must have the Fate card.");
    }
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield prevents destroying your Commander.");
    }
    if (player.hand.length === 0) {
      throw new Error("You have no Major Arcana in your hand to summon.");
    }
    this.destroyCommanderAndSummon(room, player, player, newCommanderId);
    if (!player.resolvedCatalyst) {
      player.destinySide = "DOOM";
    }
    const newCommanderName = this.catalogue.templateFor(player.commander!).name;
    if (this.hasPantheonPassive(room, player, "The Devil")) {
      player.extraRoundPoints += 5;
    }
    this.writeInActionLog(
      room,
      `${player.nickname} resolved Fate and summoned ${newCommanderName}.`,
      "effect",
      player.id,
    );
  }

  private resolvePassive(
    room: InternalRoom,
    player: InternalPlayer,
    action: Extract<GameAction, { type: "resolve-passive" }>,
  ): void {
    const name = action.ability;
    if (this.obeliskDistortion(room)) {
      throw new Error("The Obelisk blocks all Passive effects.");
    }
    if (name === "hanged-man") {
      if (!this.hasPantheonPassive(room, player, "The Hanged Man")) {
        throw new Error("You cannot use The Hanged Man's Passive effect.");
      }
      const selectedIds = new Set(action.selectedCardIds ?? []);
      const destroyed = this.destroyMinorArcanaMatching(room, player, [player], (card) =>
        selectedIds.has(card.instanceId),
      );
      if (!destroyed.length) {
        throw new Error("Choose Minor Arcana in your Field to destroy.");
      }
      player.extraRoundPoints += destroyed.length * 2;
    } else {
      throw new Error("That Passive ability is unavailable.");
    }
    this.writeInActionLog(room, `${player.nickname} used a Passive effect.`, "effect", player.id);
  }

  private finishRound(room: InternalRoom, foolWinnerId: string | null = null): void {
    if (room.status !== "playing") {
      return;
    }
    room.phase = "END_PHASE";
    if (room.devilChosenColumn !== null) {
      room.devilChosenColumn = null;
    }
    let winner: InternalPlayer | undefined;
    if (foolWinnerId) {
      winner = this.findPlayerFromId(room, foolWinnerId);
    } else {
      const tricksterActive: boolean = room.players.some(
        (player) =>
          player.commander &&
          !this.catalogue.templateFor(player.commander).isClassic &&
          this.cardHasName(player.commander, "The Trickster"),
      );
      const playerScores = room.players
        //Players without a Commander cannot win the Round
        .filter((player) => player.commander !== null)
        .map((player) => {
          const score = this.currentScore(room, player);
          return { player, score };
        })
        .sort(
          (a, b) =>
            // The Trickster makes the player with the lowest score win
            (tricksterActive ? a.score - b.score : b.score - a.score) ||
            this.catalogue.templateFor(a.player.commander!).number -
              this.catalogue.templateFor(b.player.commander!).number ||
            // Classic Major Arcana break the tie against Variant Major Arcana
            Number(this.catalogue.templateFor(a.player.commander!).isClassic) -
              Number(this.catalogue.templateFor(b.player.commander!).isClassic),
        );
      winner = playerScores[0]?.player;
    }
    if (!winner) {
      this.writeInActionLog(room, "No player has a Commander. The Round has no winner.", "round");
    } else {
      room.roundWinnerId = winner.id;
      if (winner.commander) {
        winner.pantheon.push({ card: winner.commander, faceUp: true });
        winner.commander = null;
        this.writeInActionLog(
          room,
          `${winner.nickname} wins Round ${room.round}.`,
          "round",
          winner.id,
        );
      }
      if (this.checkForWin(room, winner)) {
        return;
      }
    }
    for (const player of room.players) {
      room.minorDiscard.push(...player.playedMinorArcana.map((entry) => entry.card));
      player.playedMinorArcana = [];
      player.columnsPlayed = [];
      player.resolvedKingsCount = 0;
      if (player.commander) {
        room.majorDiscard.push(player.commander);
      }
      player.commander = null;
      player.commanderFaceUp = false;
      player.commanderInstantResolved = false;
      player.extraRoundPoints = 0;
      player.passiveUntilRoundEnd = [];
      const handLimit = this.hasPantheonPassive(room, player, "The Hermit") ? 5 : 4;
      this.drawMajorArcana(room, player, Math.max(0, handLimit - player.hand.length));
    }
    room.activePlayerId = null;
    room.prompts.clear();
    room.promptQueues.clear();
    room.pendingMajorArcanaResolutions.clear();
    room.resolvingMajorArcanaId = null;
    for (const player of room.players) {
      player.mulliganChoiceDone = true;
    }
    for (const player of room.players) {
      player.queuedDeployments = [];
    }
    this.clearRoundTransitionTimer(room);
    room.roundTransitionTimer = setTimeout(() => {
      room.roundTransitionTimer = null;
      if (room.status !== "playing" || !this.rooms.has(room.code)) {
        return;
      }
      this.beginRound(room);
      this.refreshRoomLastActivity(room);
      this.stateChangeHandler?.(room.code);
    }, 1200);
    room.roundTransitionTimer.unref?.();
  }

  private checkForWin(room: InternalRoom, player: InternalPlayer): boolean {
    if (player.pantheon.length < CARDS_IN_PANTHEON_TO_WIN[room.numberOfPlayers]) {
      return false;
    }
    this.clearRoundTransitionTimer(room);
    room.status = "finished";
    room.phase = "GAME_OVER";
    room.winnerId = player.id;
    room.activePlayerId = null;
    room.finishedAt = Date.now();
    this.writeInActionLog(
      room,
      `${player.nickname} wins the match with ${player.pantheon.length} cards in the Pantheon!`,
      "round",
      player.id,
    );
    return true;
  }

  private currentScore(room: InternalRoom, player: InternalPlayer): number {
    const minor =
      player.playedMinorArcana.reduce(
        (sum, entry) => sum + this.catalogue.templateFor(entry.card).number,
        0,
      ) *
      2 ** player.resolvedKingsCount;
    const commanderNumber = player.commander
      ? this.catalogue.templateFor(player.commander).number
      : 0;
    let score = minor + commanderNumber + player.extraRoundPoints;
    if (player.resolvedStrength && commanderNumber < 10) {
      score *= 2;
    }
    if (
      room.players.some(
        (owner) => owner.commander && this.cardHasName(owner.commander, "The Emperor"),
      )
    ) {
      score = score % 10;
    }
    if (
      room.players.some(
        (owner) => owner.commander && this.cardHasName(owner.commander, "Justice"),
      ) &&
      commanderNumber > 11
    ) {
      score -= 10;
    }
    if (
      room.players.some((owner) => owner.commander && this.cardHasName(owner.commander, "Death")) &&
      player.destinySide === "DOOM"
    ) {
      score = 0;
    }
    return score;
  }

  private advanceTurn(room: InternalRoom): void {
    if (room.FoolRoundWinnerId) {
      this.finishRound(room, room.FoolRoundWinnerId);
      return;
    }
    const next = room.turnOrder
      .slice(room.turnIndex + 1)
      .find((id) => !this.findPlayerFromId(room, id).turnEnded);
    if (next) {
      room.turnIndex = room.turnOrder.indexOf(next);
      room.activePlayerId = next;
      return;
    }
    this.finishRound(room);
  }

  private playerHasUnresolvedEffects(room: InternalRoom, player: InternalPlayer): boolean {
    return (
      (!!player.commander &&
        !!this.catalogue.templateFor(player.commander).instantEffect &&
        !player.commanderInstantResolved) ||
      player.playedMinorArcana.some((entry) => !entry.effectResolved)
    );
  }

  private drawMajorArcana(room: InternalRoom, player: InternalPlayer, count: number): void {
    for (let i = 0; i < count; i += 1) {
      if (!room.majorDeck.length && room.majorDiscard.length) {
        room.majorDiscard = this.removeDuplicates(room.majorDiscard);
        room.majorDeck = shuffle(room.majorDiscard.splice(0));
        this.writeInActionLog(
          room,
          "The Major Discard Pile was shuffled into a new Major Deck.",
          "system",
        );
      }
      const card = room.majorDeck.pop();
      if (card) {
        player.hand.push(card);
      }
    }
  }

  // There should never be duplicates, but just in case...
  private removeDuplicates<T>(array: Array<T>) {
    return [...new Set(array)];
  }

  private promptDestroyMajorArcanaInHand(
    room: InternalRoom,
    player: InternalPlayer,
    cardName: string,
    effect: "instant" | "pantheon",
    sourceCardInstanceId: string,
  ): void {
    this.queuePrompt(room, {
      id: makeId(),
      playerId: player.id,
      type: "choice",
      title: `${cardName}: choose a Major Arcana in your hand to destroy`,
      options: player.hand.map((card) => ({
        id: card.instanceId,
        label: this.printCardInfo(room, card),
      })),
      data: { source: "discard-after-draw", cardName, effect, sourceCardInstanceId },
    });
  }

  private drawMinorArcana(room: InternalRoom): CardInstance | undefined {
    this.shuffleMinorDeckIfEmpty(room);
    return room.minorDeck.pop();
  }

  private deployMinorArcanaFromDeck(
    room: InternalRoom,
    player: InternalPlayer,
    count: number,
  ): void {
    for (let i = 0; i < count; i++) {
      this.shuffleMinorDeckIfEmpty(room);
      let minorArcana: CardInstance | undefined = this.drawMinorArcana(room);
      if (minorArcana !== undefined) {
        this.deployMinorArcana(room, player, minorArcana);
      }
    }
    return;
  }

  private shuffleMinorDeckIfEmpty(room: InternalRoom) {
    if (!room.minorDeck.length && room.minorDiscard.length) {
      room.minorDeck = shuffle(room.minorDiscard.splice(0));
      this.writeInActionLog(
        room,
        "Minor Arcana Discard was shuffled into a new Minor Deck.",
        "system",
      );
    }
  }

  private deployMinorArcana(room: InternalRoom, player: InternalPlayer, card: CardInstance): void {
    const cardSuit = this.catalogue.templateFor(card).suit;
    if (!cardSuit) {
      return;
    }
    if (this.canIgnoreColumnRestrictions(room, player, cardSuit)) {
      const resolutionId = room.resolvingMajorArcanaId ?? undefined;
      player.queuedDeployments.push({ card, resolutionId });
      if (resolutionId) {
        room.pendingMajorArcanaResolutions
          .get(resolutionId)
          ?.pendingDeploymentIds.add(card.instanceId);
      }
      this.offerQueuedDeployment(room, player);
      return;
    }
    player.columns[cardSuit].push(card);
  }

  private offerQueuedDeployment(room: InternalRoom, player: InternalPlayer): void {
    if (room.prompts.has(player.id) || !player.queuedDeployments.length) {
      return;
    }
    const deployment = player.queuedDeployments[0]!;
    const { card } = deployment;
    this.queuePrompt(
      room,
      {
        id: makeId(),
        playerId: player.id,
        type: "column",
        title: `Choose a column for ${this.printCardInfo(room, card)}`,
        options: SUITS.map((suit) => ({ id: suit, label: suit })),
        data: {
          source: "effect",
          cardInstanceId: card.instanceId,
          cardTemplateId: card.templateId,
        },
      },
      deployment.resolutionId,
    );
  }

  private canIgnoreColumnRestrictions(
    room: InternalRoom,
    player: InternalPlayer,
    suit: Suit,
  ): boolean {
    if (this.obeliskDistortion(room)) {
      return false;
    }
    const passiveToSuit: Partial<Record<Suit, string>> = {
      Pentacles: "The Wild",
      Cups: "The Abyss",
      Swords: "The Moon",
      Wands: "Conquest",
    };
    const temporaryPattern: Record<Suit, RegExp> = {
      Pentacles: /wild|pentacles.{0,45}ignore column/i,
      Cups: /abyss|cups.{0,45}ignore column/i,
      Swords: /moon|swords.{0,45}ignore column/i,
      Wands: /conquest|wands.{0,45}ignore column/i,
    };
    return (
      this.hasPantheonPassive(room, player, passiveToSuit[suit] ?? "") ||
      player.passiveUntilRoundEnd.some((effect) => temporaryPattern[suit].test(effect))
    );
  }

  // TODO change this to a player's property
  private maxColumns(room: InternalRoom, player: InternalPlayer): number {
    return this.hasPantheonPassive(room, player, "The Hierophant") ? 2 : 1;
  }

  private destroyMajorArcanaFromHand(
    room: InternalRoom,
    source: InternalPlayer,
    owner: InternalPlayer,
    targetCardId: string,
  ): void {
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield prevents Major Arcana from being destroyed");
    }
    const index = owner.hand.findIndex((card) => card.instanceId === targetCardId);
    if (index < 0) {
      throw new Error("That Major Arcana is no longer in your hand.");
    }
    const [card] = owner.hand.splice(index, 1);
    this.discardMajorArcana(room, card!);
    this.writeInActionLog(
      room,
      `${this.catalogue.templateFor(card!).name} was destroyed.`,
      "effect",
      source.id,
    );
  }

  private destroyAllMajorArcanaInHand(
    room: InternalRoom,
    source: InternalPlayer,
    owner: InternalPlayer,
  ): CardInstance[] {
    const destroyed: CardInstance[] = [];
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield prevents Major Arcana from being destroyed");
    }
    for (let index = 0; index < owner.hand.length;) {
      const card = owner.hand[index]!;
      if (this.catalogue.templateFor(card).cardType !== "Major Arcana") {
        index += 1;
        continue;
      }
      destroyed.push(owner.hand.splice(index, 1)[0]!);
    }
    for (const card of destroyed) {
      this.discardMajorArcana(room, card);
      this.writeInActionLog(
        room,
        `${this.catalogue.templateFor(card).name} was destroyed.`,
        "effect",
        source.id,
      );
    }
    return destroyed;
  }

  private destroyCommander(
    room: InternalRoom,
    source: InternalPlayer,
    target: InternalPlayer,
  ): CardInstance {
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield prevents Commanders from being destroyed");
    }
    const commander = target.commander;
    if (!commander) {
      throw new Error("That player has no Commander.");
    }
    target.commander = null;
    target.commanderFaceUp = false;
    target.commanderInstantResolved = false;
    this.discardMajorArcana(room, commander);
    this.writeInActionLog(
      room,
      `${this.catalogue.templateFor(commander).name} was destroyed.`,
      "effect",
      source.id,
    );
    return commander;
  }

  private discardMajorArcana(room: InternalRoom, card: CardInstance): void {
    room.majorDiscard.push(card);
  }

  private destroyMinorArcanaMatching(
    room: InternalRoom,
    source: InternalPlayer,
    owners: InternalPlayer[],
    matches: (card: CardInstance, owner: InternalPlayer) => boolean,
    limit = Infinity,
  ): CardInstance[] {
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield prevents destroying Minor Arcana");
    }
    const removed = this.removeMinorArcanaFromFields(owners, matches, limit);
    for (const entry of removed) {
      this.discardMinorArcana(room, source, entry);
    }
    return removed.map(({ card }) => card);
  }

  private discardMinorArcana(
    room: InternalRoom,
    source: InternalPlayer,
    { owner, card }: RemovedMinorArcana,
  ): void {
    const template = this.catalogue.templateFor(card);
    const chariotOwner = room.players.find((player) =>
      player.pantheon.some((entry) => entry.faceUp && this.cardHasName(entry.card, "The Chariot")),
    );
    if (chariotOwner && owner.id !== chariotOwner.id && source.id === chariotOwner.id) {
      this.deployMinorArcana(room, chariotOwner, card);
      this.writeInActionLog(
        room,
        `${this.findPlayerFromId(room, chariotOwner.id).nickname}'s Chariot redeployed the ${template.name}.`,
        "effect",
        chariotOwner.id,
      );
    } else {
      room.minorDiscard.push(card);
    }
    this.writeInActionLog(room, `The ${template.name} was destroyed.`, "effect", source.id);
  }

  private shieldDistortion(room: InternalRoom): boolean {
    return (
      room.phase === "BATTLE_PHASE" &&
      room.players.some(
        (player) => player.commander && this.cardHasName(player.commander, "The Shield"),
      )
    );
  }

  private obeliskDistortion(room: InternalRoom): boolean {
    return (
      room.phase === "BATTLE_PHASE" &&
      room.players.some(
        (player) => player.commander && this.cardHasName(player.commander, "The Obelisk"),
      )
    );
  }

  // TODO: Move this method to the player class
  private hasPantheonPassive(room: InternalRoom, player: InternalPlayer, name: string): boolean {
    // The Obelisk blocks all Passive effects
    if (this.obeliskDistortion(room)) {
      return false;
    }
    return (
      player.pantheon.some((entry) => entry.faceUp && this.cardHasName(entry.card, name)) ||
      player.passiveUntilRoundEnd.some((effect) => (effect.split(":")[0] ?? "") === name)
    );
  }

  private cardHasName(card: CardInstance, name: string): boolean {
    return this.catalogue.templateFor(card).name === name;
  }

  private purgeMajorArcanaFromDiscard(room: InternalRoom, id: string): CardInstance {
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield prevents purging Major Arcana.");
    }
    const index = room.majorDiscard.findIndex((card) => card.instanceId === id);
    if (index < 0) {
      throw new Error("Choose a Major Arcana in the Discard Pile.");
    }
    const card = room.majorDiscard.splice(index, 1)[0]!;
    room.purgedPile.push(card);
    return card;
  }

  private purgeCommander(room: InternalRoom, player: InternalPlayer): CardInstance {
    if (this.shieldDistortion(room)) {
      throw new Error("The Shield prevents purging Commanders.");
    }
    const commander = player.commander;
    if (!commander) {
      throw new Error("Commander not found.");
    }
    room.purgedPile.push(commander);
    player.commander = null;
    player.commanderFaceUp = false;
    player.commanderInstantResolved = false;
    return commander;
  }

  private destroyCommanderAndSummon(
    room: InternalRoom,
    source: InternalPlayer,
    target: InternalPlayer,
    newCommanderId: string,
  ): void {
    const newCommander = target.hand.find((card) => card.instanceId === newCommanderId);
    if (!newCommander) {
      throw new Error("That card is no longer available.");
    }
    // If a player has no commander, they can still summon a new one
    if (target.commander !== null) {
      this.destroyCommander(room, source, target);
    }
    target.commander = this.takeCardFrom(target.hand, newCommanderId);
    target.commanderFaceUp = true;
    target.commanderInstantResolved = false;
  }

  private purgeCommanderAndSummon(
    room: InternalRoom,
    player: InternalPlayer,
    cardName: string,
    newCommanderId: string,
  ): void {
    if (!player.commander || !this.cardHasName(player.commander, cardName)) {
      throw new Error(`${cardName} is no longer your Commander.`);
    }
    const newCommander = player.hand.find((card) => card.instanceId === newCommanderId);
    if (!newCommander) {
      throw new Error("That card is no longer available.");
    }
    // If a player has no commander, they can still summon a new one
    if (player.commander !== null) {
      this.purgeCommander(room, player);
    }
    player.commander = this.takeCardFrom(player.hand, newCommanderId);
    player.commanderFaceUp = true;
  }

  private summonAfterCopiedEffect(
    room: InternalRoom,
    player: InternalPlayer,
    replacementId: string,
  ): CardInstance {
    if (!player.hand.some((card) => card.instanceId === replacementId)) {
      throw new Error("That card is no longer available.");
    }
    if (player.commander) {
      room.majorDiscard.push(player.commander);
    }
    const commander = this.takeCardFrom(player.hand, replacementId);
    player.commanderFaceUp = true;
    player.commanderInstantResolved = false;
    return commander;
  }

  private deployRankFromDiscard(room: InternalRoom, player: InternalPlayer, rank: string): void {
    for (const card of room.minorDiscard) {
      if (this.catalogue.templateFor(card).rank === rank) {
        room.minorDiscard.splice(room.minorDiscard.indexOf(card), 1);
        this.deployMinorArcana(room, player, card);
      }
    }
  }

  // Used for the Knight effect.
  private destroySelectedMinorArcana(
    room: InternalRoom,
    source: InternalPlayer,
    selectedIds: string[],
    limit: number,
  ): void {
    const ids = new Set(selectedIds);
    this.destroyMinorArcanaMatching(
      room,
      source,
      room.players.filter((player) => player.id !== source.id),
      (card) => ids.has(card.instanceId),
      limit,
    );
  }

  //Should be used when you want to find only one card.
  private findCardInPlayerField(player: InternalPlayer, id?: string): CardInstance | undefined {
    for (const card of this.allCardsInFieldForPlayer(player)) {
      if (card.instanceId === id) {
        return card;
      }
    }
    return undefined;
  }

  private removeMinorArcanaFromFieldsBySuit(
    owners: InternalPlayer[],
    targetSuit: Suit,
  ): CardInstance[] {
    return this.removeMinorArcanaFromFields(
      owners,
      (card) => this.catalogue.templateFor(card).suit === targetSuit,
    ).map(({ card }) => card);
  }

  private removeMinorArcanaFromField(player: InternalPlayer, id: string): CardInstance {
    const removed = this.removeMinorArcanaFromFields([player], (card) => card.instanceId === id, 1);
    if (!removed.length) {
      throw new Error("Minor Arcana not found.");
    }
    return removed[0]!.card;
  }

  private removeMinorArcanaFromFields(
    players: InternalPlayer[],
    matches: (card: CardInstance, player: InternalPlayer) => boolean,
    limit = Infinity,
  ): RemovedMinorArcana[] {
    const removed: RemovedMinorArcana[] = [];
    for (const player of players) {
      for (const suit of SUITS) {
        const column = player.columns[suit];
        for (let index = 0; index < column.length && removed.length < limit;) {
          const card = column[index]!;
          if (!matches(card, player)) {
            index += 1;
            continue;
          }
          removed.push({ owner: player, card: column.splice(index, 1)[0]! });
        }
      }
    }
    return removed;
  }

  private allCardsInFieldForPlayer(player: InternalPlayer): CardInstance[] {
    return SUITS.flatMap((suit) => player.columns[suit]);
  }

  private takeCardFrom(items: CardInstance[], id: string): CardInstance {
    const index = items.findIndex((card) => card.instanceId === id);
    if (index < 0) {
      throw new Error("That card is no longer available.");
    }
    return items.splice(index, 1)[0]!;
  }

  private printCardInfo(room: InternalRoom, card: CardInstance): string {
    const template = this.catalogue.templateFor(card);
    return template.cardType === "Major Arcana"
      ? `${template.number}${template.isClassic ? "" : "'"} ${template.name}`
      : `${template.name} of ${template.suit}`;
  }

  private requireBattlePhaseTurn(room: InternalRoom, player: InternalPlayer): void {
    this.requirePhase(room, "BATTLE_PHASE");
    if (room.devilSuitPending === true) {
      throw new Error("The Devil distortion must be resolved before taking another action.");
    }
    if (room.timeOrderPending === true) {
      throw new Error("Time distortion must be resolved before taking another action.");
    }
    if (room.activePlayerId !== player.id) {
      throw new Error("It is not your Battle Phase turn.");
    }
    if (
      [...room.pendingMajorArcanaResolutions.values()].some(
        (resolution) => resolution.sourcePlayerId === player.id,
      )
    ) {
      throw new Error(`An effect you activated is still being resolved.`);
    }
    if (room.prompts.has(player.id)) {
      throw new Error("Answer your pending prompt before taking another action.");
    }
    if ([...room.prompts.values()].some((prompt) => prompt.type === "commander")) {
      throw new Error("Wait for every player to choose a Commander.");
    }
  }

  private requirePhase(room: InternalRoom, phase: InternalRoom["phase"]): void {
    if (room.phase !== phase) {
      throw new Error(`This action is not available during ${room.phase}.`);
    }
  }

  private requirepreparationPhaseStep(
    player: InternalPlayer,
    step: InternalPlayer["preparationPhaseStep"],
  ): void {
    if (player.preparationPhaseStep !== step) {
      throw new Error(`You cannot perform this action right now.`);
    }
  }

  private requireWaitingRoom(playerId: string): InternalRoom {
    const room = this.roomOf(playerId);
    if (!room || room.status !== "waiting") {
      throw new Error("You are not in a waiting room.");
    }
    return room;
  }

  private findPlayerFromId(room: InternalRoom, id: string): InternalPlayer {
    const player = room.players.find((item) => item.id === id);
    if (!player) {
      throw new Error("Player is not in this room.");
    }
    return player;
  }

  private roomOf(playerId: string): InternalRoom | undefined {
    return [...this.rooms.values()].find((room) =>
      room.players.some((player) => player.id === playerId),
    );
  }

  private writeInActionLog(
    room: InternalRoom,
    message: string,
    kind: ActionLogEntry["kind"],
    playerId?: string,
  ): void {
    room.log.push({ id: makeId(), at: Date.now(), message, kind, playerId });
    room.log = room.log.slice(-200);
  }

  private refreshRoomLastActivity(room: InternalRoom, now = Date.now()): void {
    room.lastActivityAt = now;
  }

  private clearDisconnectTimer(playerId: string): void {
    const timer = this.disconnectTimers.get(playerId);
    if (!timer) {
      return;
    }
    clearTimeout(timer);
    this.disconnectTimers.delete(playerId);
  }

  private clearRoundTransitionTimer(room: InternalRoom): void {
    if (!room.roundTransitionTimer) {
      return;
    }
    clearTimeout(room.roundTransitionTimer);
    room.roundTransitionTimer = null;
  }

  private deleteRoom(room: InternalRoom): void {
    this.clearRoundTransitionTimer(room);
    for (const player of room.players) {
      this.clearDisconnectTimer(player.id);
    }
    this.rooms.delete(room.code);
  }
}
