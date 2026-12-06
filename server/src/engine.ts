import { randomUUID } from "node:crypto";
import {
  PANTHEON_TARGET,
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
import { createDeck, loadCatalogue, shuffle, type CardCatalogue } from "./cards.js";

interface InternalPlayer extends PlayerState {
  token: string;
  prepStep: "doom" | "deploy" | "commander" | "done";
  prepDeployRemaining: number;
  strengthResolved: boolean;
  catalystResolved: boolean;
  playedThisRound: boolean;
  resolvedInstants: string[];
  queuedDeployments: CardInstance[];
  hopeDistortion: string | null;
}

interface InternalRoom {
  code: string;
  hostId: string;
  targetPlayers: 2 | 3 | 4;
  isPublic: boolean;
  status: "waiting" | "playing" | "finished";
  phase: GameState["phase"];
  preparationStage: GameState["preparationStage"];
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
  turnIndex: number;
  activePlayerId: string | null;
  prompts: Map<string, PendingPrompt>;
  timeOrderPending: boolean;
  forcedRoundWinnerId: string | null;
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
const emptyField = (): Record<Suit, CardInstance[]> => ({ Pentacles: [], Cups: [], Swords: [], Wands: [] });
const normalizeName = (name: string): string => name.toLowerCase().replace(/[^a-z]/g, "");

export class GameEngine {
  readonly catalogue: CardCatalogue;
  private readonly options: Required<GameEngineOptions>;
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly tokens = new Map<string, { playerId: string; roomCode: string | null; lastSeenAt: number }>();
  private readonly disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stateChangeHandler: ((roomCode: string) => void) | undefined;

  constructor(catalogue = loadCatalogue(), options: GameEngineOptions = {}) {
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
        this.touchRoom(room, now);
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

  createRoom(playerId: string, targetPlayers: 2 | 3 | 4, isPublic: boolean): InternalRoom {
    if (this.roomOf(playerId)) throw new Error("You are already in a room.");
    if (this.rooms.size >= this.options.maxRooms) throw new Error("The server is currently at room capacity. Please try again shortly.");
    if (![2, 3, 4].includes(targetPlayers)) throw new Error("Choose a room size of 2, 3, or 4 players.");
    let code = makeCode();
    while (this.rooms.has(code)) code = makeCode();
    const now = Date.now();
    const room: InternalRoom = {
      code, hostId: playerId, targetPlayers, isPublic, status: "waiting", phase: "WAITING", preparationStage: "deploy", round: 0,
      winnerId: null, roundWinnerId: null, players: [], majorDeck: [], minorDeck: [], majorDiscard: [], minorDiscard: [],
      purgedPile: [], turnOrder: [], turnIndex: -1, activePlayerId: null, prompts: new Map(), timeOrderPending: false,
      forcedRoundWinnerId: null, log: [], chat: [], createdAt: now, lastActivityAt: now, finishedAt: null, roundTransitionTimer: null,
    };
    this.rooms.set(code, room);
    this.addPlayer(room, playerId);
    this.note(room, `${this.player(room, playerId).nickname} created room ${code}.`, "system");
    return room;
  }

  joinRoom(playerId: string, code: string): InternalRoom {
    if (this.roomOf(playerId)) throw new Error("Leave your current room before joining another.");
    const room = this.rooms.get(code.toUpperCase());
    if (!room || room.status !== "waiting") throw new Error("That room is unavailable.");
    if (room.players.length >= room.targetPlayers) throw new Error("That room is full.");
    this.addPlayer(room, playerId);
    this.touchRoom(room);
    this.note(room, `${this.player(room, playerId).nickname} joined the room.`, "system");
    return room;
  }

  private addPlayer(room: InternalRoom, id: string): void {
    const token = this.playerSessions.get(id);
    if (!token) throw new Error("Reconnect to your session before joining a room.");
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
      commanderInstantLocked: false,
      destinySide: "FATE",
      pantheon: [],
      field: emptyField(),
      playedMinor: [],
      resolvedKingsCount: 0,
      roundBonusPoints: 0,
      columnsPlayed: [],
      resolvedDoom: false,
      mulliganDone: false,
      turnEnded: false,
      turnOrderIndex: null,
      passiveUntilRoundEnd: [],
      prepStep: "done",
      prepDeployRemaining: 0,
      strengthResolved: false,
      catalystResolved: false,
      playedThisRound: false,
      resolvedInstants: [],
      queuedDeployments: [],
      hopeDistortion: null,
    };
    room.players.push(player);
    const session = this.tokens.get(token);
    if (session) session.roomCode = room.code;
  }

  leaveRoom(playerId: string, reason = "left the room"): string | null {
    const room = this.roomOf(playerId);
    if (!room) return null;
    this.clearDisconnectTimer(playerId);
    const player = this.player(room, playerId);
    const turnOrderIndex = room.turnOrder.indexOf(playerId);
    const wasActivePlayer = room.activePlayerId === playerId;
    const wasForcedRoundWinner = room.forcedRoundWinnerId === playerId;
    room.players = room.players.filter((p) => p.id !== playerId);
    room.prompts.delete(playerId);
    room.turnOrder = room.turnOrder.filter((id) => id !== playerId);
    if (wasForcedRoundWinner) room.forcedRoundWinnerId = null;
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
    if (room.hostId === playerId && room.players[0]) room.hostId = room.players[0].id;
    this.touchRoom(room);
    if (room.players.length === 0) {
      this.deleteRoom(room);
    } else if (room.status === "playing" && room.players.length === 1) {
      this.clearRoundTransitionTimer(room);
      room.status = "finished";
      room.phase = "GAME_OVER";
      room.winnerId = room.players[0]!.id;
      room.activePlayerId = null;
      room.finishedAt = Date.now();
      this.note(room, `${room.players[0]!.nickname} wins the match because no other players remain.`, "round", room.winnerId);
    } else if (wasForcedRoundWinner) {
      this.finishRound(room);
    } else if (room.phase === "MULLIGAN" && room.players.every((remainingPlayer) => remainingPlayer.mulliganDone)) {
      this.beginRound(room);
    } else if (room.phase === "PREPARATION_PHASE") {
      if (room.preparationStage === "deploy") {
        this.completePreparationIfReady(room);
      } else if (room.players.every((remainingPlayer) =>
        remainingPlayer.prepStep === "done" && (remainingPlayer.commander !== null || remainingPlayer.hand.length === 0))) {
        this.beginBattle(room);
      }
    } else if (wasActivePlayer && room.phase === "BATTLE_PHASE") {
      this.advanceTurn(room);
    }
    this.note(room, `${player.nickname} ${reason}.`, "system", playerId);
    return room.code;
  }

  disconnect(playerId: string): string | null {
    const room = this.roomOf(playerId);
    const player = room?.players.find((item) => item.id === playerId);
    if (!room || !player) return null;
    player.connected = false;
    this.touchRoom(room);
    if (room.status !== "finished" && this.options.disconnectGraceMs > 0) {
      this.clearDisconnectTimer(playerId);
      const timer = setTimeout(() => {
        this.disconnectTimers.delete(playerId);
        const currentRoom = this.roomOf(playerId);
        const currentPlayer = currentRoom?.players.find((item) => item.id === playerId);
        if (!currentRoom || !currentPlayer || currentPlayer.connected || currentRoom.status === "finished") return;
        const code = this.leaveRoom(playerId, "timed out after disconnecting");
        if (code) this.stateChangeHandler?.(code);
      }, this.options.disconnectGraceMs);
      timer.unref?.();
      this.disconnectTimers.set(playerId, timer);
    }
    return room.code;
  }

  setReady(playerId: string, ready: boolean): InternalRoom {
    const room = this.requireWaitingRoom(playerId);
    const player = this.player(room, playerId);
    player.ready = ready;
    this.touchRoom(room);
    return room;
  }

  startMatch(playerId: string): InternalRoom {
    const room = this.requireWaitingRoom(playerId);
    if (room.hostId !== playerId) throw new Error("Only the host can start the match.");
    if (room.players.length !== room.targetPlayers) throw new Error(`Waiting for ${room.targetPlayers - room.players.length} more player(s).`);
    if (room.players.some((player) => !player.ready || !player.connected)) throw new Error("Every player must be connected and ready.");
    const decks = createDeck(this.catalogue);
    room.majorDeck = shuffle(decks.major);
    room.minorDeck = shuffle(decks.minor);
    room.status = "playing";
    room.phase = "MULLIGAN";
    room.round = 0;
    this.touchRoom(room);
    for (const player of room.players) {
      player.destinySide = "FATE";
      this.drawMajor(room, player, 4);
      player.mulliganDone = false;
    }
    this.note(room, "Match started. Choose Keep Hand or Mulligan.", "system");
    return room;
  }

  act(playerId: string, action: GameAction): InternalRoom {
    const room = this.roomOf(playerId);
    if (!room || room.status !== "playing") throw new Error("You are not in an active match.");
    const player = this.player(room, playerId);
    switch (action.type) {
      case "mulligan":
        this.requirePhase(room, "MULLIGAN");
        if (player.mulliganDone) throw new Error("Your mulligan choice is already locked.");
        if (!action.keep) {
          room.majorDeck.push(...player.hand);
          player.hand = [];
          shuffle(room.majorDeck);
          this.drawMajor(room, player, 4);
          this.note(room, `${player.nickname} took a mulligan.`, "action", playerId);
        } else this.note(room, `${player.nickname} kept their hand.`, "action", playerId);
        player.mulliganDone = true;
        if (room.players.every((p) => p.mulliganDone)) this.beginRound(room);
        break;
      case "doom":
        this.requirePhase(room, "PREPARATION_PHASE");
        this.requirePrepStep(player, "doom");
        if (action.resolve) {
          if (this.hasPantheonPassive(room, player, "The Trickster")) throw new Error("The Trickster prevents resolving Doom.");
          player.destinySide = "FATE";
          player.resolvedDoom = true;
          player.prepStep = "commander";
          this.note(room, `${player.nickname} resolved Doom and skipped deployment.`, "action", playerId);
          this.completePreparationIfReady(room);
        } else {
          player.prepStep = "deploy";
          this.startDeployment(room, player);
        }
        break;
      case "prompt-response":
        this.answerPrompt(room, player, action.promptId, action.value);
        break;
      case "choose-commander":
        this.requirePhase(room, "PREPARATION_PHASE");
        if (room.preparationStage !== "commander") throw new Error("Wait for every player to finish Minor Arcana deployment.");
        this.requirePrepStep(player, "commander");
        if (player.commander) throw new Error("Commander already selected.");
        if (action.cardInstanceId !== null) {
          const card = this.removeFrom(player.hand, action.cardInstanceId);
          player.commander = card;
          player.commanderFaceUp = false;
        } else if (player.hand.length > 0) throw new Error("Choose a card from your hand.");
        player.prepStep = "done";
        this.note(room, `${player.nickname} locked in a Commander.`, "action", playerId);
        if (room.players.every((p) => p.prepStep === "done" && p.commander !== null || p.prepStep === "done" && p.hand.length === 0)) this.beginBattle(room);
        break;
      case "play-column":
        this.requireTurn(room, player);
        this.playColumn(room, player, action.suit);
        break;
      case "resolve-minor":
        this.requireTurn(room, player);
        this.resolveMinor(room, player, action);
        break;
      case "resolve-instant":
        this.requireTurn(room, player);
        this.resolveInstant(room, player, action);
        break;
      case "resolve-pantheon":
        this.requireTurn(room, player);
        this.resolvePantheon(room, player, action);
        break;
      case "activate-fate":
        this.requireTurn(room, player);
        this.activateFate(room, player, action.cardInstanceId);
        break;
      case "passive":
        this.requireTurn(room, player);
        this.resolvePassive(room, player, action);
        break;
      case "end-turn":
        this.requireTurn(room, player);
        if (!action.force && this.hasUnresolvedEffects(room, player)) throw new Error("You still have unresolved card effects available. Confirm ending your turn anyway.");
        player.turnEnded = true;
        this.note(room, `${player.nickname} ended their turn.`, "system");
        this.advanceTurn(room);
        break;
      default: {
        const unreachable: never = action;
        throw new Error(`Unsupported action: ${JSON.stringify(unreachable)}`);
      }
    }
    this.touchRoom(room);
    return room;
  }

  addChat(playerId: string, text: string): { room: InternalRoom; message: ChatMessage } {
    const room = this.roomOf(playerId);
    if (!room) throw new Error("Join a room before chatting.");
    const normalized = text.trim();
    if (!normalized || normalized.length > 500) throw new Error("Chat messages must contain 1-500 characters.");
    const player = this.player(room, playerId);
    const message: ChatMessage = { id: makeId(), playerId, nickname: player.nickname, text: normalized, at: Date.now() };
    room.chat.push(message);
    room.chat = room.chat.slice(-100);
    this.touchRoom(room);
    return { room, message };
  }

  getRoomFor(playerId: string): InternalRoom | undefined { return this.roomOf(playerId); }

  getRoomPlayerIds(code: string): string[] {
    return this.rooms.get(code)?.players.map((player) => player.id) ?? [];
  }

  getStats(): { activeRooms: number; waitingRooms: number; playingRooms: number; finishedRooms: number; sessions: number } {
    let waitingRooms = 0;
    let playingRooms = 0;
    let finishedRooms = 0;
    for (const room of this.rooms.values()) {
      if (room.status === "waiting") waitingRooms += 1;
      else if (room.status === "playing") playingRooms += 1;
      else finishedRooms += 1;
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
    for (const room of [...this.rooms.values()]) {
      const allDisconnected = room.players.length === 0 || room.players.every((player) => !player.connected);
      const shouldEvict =
        (room.status === "finished" && now - (room.finishedAt ?? room.lastActivityAt) >= this.options.finishedRoomTtlMs) ||
        (room.status === "waiting" && allDisconnected && now - room.lastActivityAt >= this.options.emptyWaitingRoomTtlMs) ||
        (room.status === "waiting" && now - room.lastActivityAt >= this.options.idleWaitingRoomTtlMs) ||
        (room.status === "playing" && allDisconnected && now - room.lastActivityAt >= this.options.abandonedMatchTtlMs);
      if (!shouldEvict) continue;
      for (const player of room.players) {
        this.clearDisconnectTimer(player.id);
        const token = this.playerSessions.get(player.id);
        if (token) {
          const session = this.tokens.get(token);
          if (session) session.roomCode = null;
        }
      }
      this.deleteRoom(room);
      removedRooms.push(room.code);
    }
    let removedSessions = 0;
    for (const [token, session] of [...this.tokens.entries()]) {
      if (session.roomCode && this.rooms.has(session.roomCode)) continue;
      if (now - session.lastSeenAt < this.options.sessionTtlMs) continue;
      this.clearDisconnectTimer(session.playerId);
      this.tokens.delete(token);
      this.playerSessions.delete(session.playerId);
      this.sessionNicknames.delete(session.playerId);
      removedSessions += 1;
    }
    return { removedRooms, removedSessions };
  }

  shutdown(): void {
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.disconnectTimers.clear();
    for (const room of this.rooms.values()) this.clearRoundTransitionTimer(room);
  }

  listPublicRooms(): RoomSummary[] {
    return [...this.rooms.values()].filter((room) => room.isPublic && room.status === "waiting").map((room) => ({
      code: room.code,
      hostNickname: room.players.find((player) => player.id === room.hostId)?.nickname ?? "Host",
      targetPlayers: room.targetPlayers,
      playerCount: room.players.length,
      isPublic: room.isPublic,
    }));
  }

  stateFor(room: InternalRoom, viewerId: string): GameState {
    const me = this.player(room, viewerId);
    const players: PublicPlayerState[] = room.players.map((player) => {
      const { hand: _hand, token: _token, prepStep: _prep, prepDeployRemaining: _remaining, strengthResolved: _strength,
        catalystResolved: _catalyst, playedThisRound: _played, resolvedInstants: _instants, passiveUntilRoundEnd: _temporary,
        hopeDistortion: _hopeDistortion,
        queuedDeployments: _queued, ...publicPlayer } = player;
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
    const cardWithTemplate = (card: CardInstance) => ({ ...card, template: this.catalogue.templateFor(card) });
    const { connected: _connected, ready: _ready, token: _token, prepStep: _prep, prepDeployRemaining: _remaining, strengthResolved: _strength,
      catalystResolved: _catalyst, playedThisRound: _played, resolvedInstants: _instants, queuedDeployments: _queued,
      hopeDistortion: _hopeDistortion, ...localPlayer } = me;
    const distortingEffects: string[] = [];
    for (const player of room.players) {
      if (!player.commander || (!player.commanderFaceUp && player.id !== viewerId)) continue;
      const commander = this.catalogue.templateFor(player.commander);
      if (commander.distortionEffect) distortingEffects.push(commander.distortionEffect);
      if (commander.name === "Hope" && player.hopeDistortion) {
        distortingEffects.push(player.hopeDistortion);
      }
    }
    return {
      roomCode: room.code,
      hostId: room.hostId,
      status: room.status,
      targetPlayers: room.targetPlayers,
      isPublic: room.isPublic,
      phase: room.phase,
      preparationStage: room.preparationStage,
      round: room.round,
      winnerId: room.winnerId,
      roundWinnerId: room.roundWinnerId,
      players,
      localPlayer: { ...localPlayer, hand: me.hand, prepStep: me.prepStep, prepDeployRemaining: me.prepDeployRemaining, roundScore: this.currentScore(room, me) },
      majorDeckCount: room.majorDeck.length,
      minorDeckCount: room.minorDeck.length,
      majorDiscard: room.majorDiscard,
      minorDiscard: room.minorDiscard,
      purgedPile: room.purgedPile,
      majorDiscardCards: room.majorDiscard.map(cardWithTemplate),
      minorDiscardCards: room.minorDiscard.map(cardWithTemplate),
      purgedCards: room.purgedPile.map(cardWithTemplate),
      turnOrder: room.turnOrder,
      activePlayerId: room.activePlayerId,
      pendingPrompt: room.prompts.get(viewerId) ?? null,
      actionLog: room.log.slice(-100),
      chat: room.chat,
      pantheonTarget: PANTHEON_TARGET[room.targetPlayers],
      distortingEffects,
    };
  }

  private beginRound(room: InternalRoom): void {
    room.round += 1;
    room.phase = "PREPARATION_PHASE";
    room.preparationStage = "deploy";
    room.activePlayerId = null;
    room.roundWinnerId = null;
    room.forcedRoundWinnerId = null;
    room.turnOrder = [];
    room.turnIndex = -1;
    room.prompts.clear();
    for (const player of room.players) {
      player.commander = null;
      player.commanderFaceUp = false;
      player.commanderInstantResolved = false;
      player.commanderInstantLocked = false;
      player.resolvedKingsCount = 0;
      player.roundBonusPoints = 0;
      player.columnsPlayed = [];
      player.resolvedDoom = false;
      player.turnEnded = false;
      player.turnOrderIndex = null;
      player.prepStep = player.destinySide === "DOOM" && !this.hasPantheonPassive(room, player, "The Trickster") ? "doom" : "deploy";
      player.prepDeployRemaining = 0;
      player.strengthResolved = false;
      player.catalystResolved = false;
      player.playedThisRound = false;
      player.resolvedInstants = [];
      player.passiveUntilRoundEnd = [];
      player.hopeDistortion = null;
    }
    this.note(room, `Round ${room.round}: Preparation Phase begins.`, "system");
    for (const player of room.players) if (player.prepStep === "deploy") this.startDeployment(room, player);
  }

  private beginBattle(room: InternalRoom): void {
    room.phase = "BATTLE_PHASE";
    for (const player of room.players) player.commanderFaceUp = player.commander !== null;
    const timeOwner = room.players.find((player) => player.commander && this.isCard(room, player.commander, "Time") && !this.catalogue.templateFor(player.commander).isClassic);
    if (timeOwner) {
      room.timeOrderPending = true;
      room.prompts.set(timeOwner.id, {
        id: makeId(), playerId: timeOwner.id, type: "turn-order", title: "Set this round's turn order",
        options: room.players.map((player) => ({ id: player.id, label: player.nickname })),
        data: { remaining: room.players.map((player) => player.id) },
      });
      this.note(room, `${timeOwner.nickname}'s Time distortion is setting the turn order.`, "system", timeOwner.id);
    } else this.setTurnOrder(room, this.orderedPlayers(room).map((player) => player.id));
    this.note(room, "Battle Phase begins. Commanders revealed.", "system");
  }

  private beginDeployment(room: InternalRoom, player: InternalPlayer): void {
    player.prepStep = "deploy";
    player.prepDeployRemaining = this.hasPantheonPassive(room, player, "The Lovers") || this.hasPantheonPassive(room, player, "The Sun") ? 3 : 2;
    this.note(room, `${player.nickname} deploys ${player.prepDeployRemaining} Minor Arcana.`, "system", player.id);
    this.deployNext(room, player);
  }

  private startDeployment(room: InternalRoom, player: InternalPlayer): void {
    if (player.prepDeployRemaining === 0 && player.prepStep !== "commander") this.beginDeployment(room, player);
  }

  private deployNext(room: InternalRoom, player: InternalPlayer): void {
    if (player.prepDeployRemaining <= 0) {
      player.prepStep = "commander";
      this.completePreparationIfReady(room);
      return;
    }
    const card = this.drawMinor(room);
    if (!card) {
      player.prepDeployRemaining = 0;
      player.prepStep = "commander";
      this.completePreparationIfReady(room);
      return;
    }

    const suit = this.catalogue.templateFor(card).suit!;
    if (this.canIgnoreColumnRestriction(room, player, suit)) {
      const id = makeId();
      room.prompts.set(player.id, {
        id, playerId: player.id, type: "column", title: `Place ${this.display(room, card)} in a column`,
        options: SUITS.map((column) => ({ id: column, label: column })),
        data: { cardInstanceId: card.instanceId, cardTemplateId: card.templateId, source: "deploy" },
      });
      player.prepDeployRemaining -= 1;
      return;
    }
    player.field[suit].push(card);
    player.prepDeployRemaining -= 1;
    this.note(room, `${player.nickname} deployed ${this.display(room, card)} to ${suit}.`, "action", player.id);
    this.deployNext(room, player);
  }

  private completePreparationIfReady(room: InternalRoom): void {
    if (room.players.every((player) => player.prepStep === "commander" || player.prepStep === "done")) {
      room.preparationStage = "commander";
      this.note(room, "All players have deployed. Choose Commanders simultaneously.", "system");
    }
  }

  private answerPrompt(room: InternalRoom, player: InternalPlayer, promptId: string, value: string | string[]): void {
    const prompt = room.prompts.get(player.id);
    if (!prompt || prompt.id !== promptId) throw new Error("That prompt is no longer active.");
    if (prompt.type === "column") {
      if (typeof value !== "string" || !SUITS.includes(value as Suit)) throw new Error("Choose one of the four columns.");
      const cardId = String(prompt.data?.cardInstanceId ?? "");
      const templateId = String(prompt.data?.cardTemplateId ?? "");
      const card: CardInstance = { instanceId: cardId, templateId };
      if (!this.catalogue.templates[templateId]) throw new Error("The prompted card is no longer available.");
      const source = prompt.data?.source;
      if (source === "effect") {
        if (player.queuedDeployments[0]?.instanceId !== cardId) throw new Error("That deployment is no longer available.");
        player.queuedDeployments.shift();
      }
      player.field[value as Suit].push(card);
      room.prompts.delete(player.id);
      this.note(room, `${player.nickname} placed ${this.display(room, card)} in ${value}.`, "action", player.id);
      if (source === "deploy") this.deployNext(room, player);
      else if (source === "effect") this.offerQueuedDeployment(room, player);
      return;
    }
    if (prompt.type === "turn-order") {
      const remaining = (prompt.data?.remaining as string[] | undefined) ?? [];
      if (typeof value !== "string" || !remaining.includes(value)) throw new Error("Choose a player who has not yet been ordered.");
      const ordered = ((prompt.data?.ordered as string[] | undefined) ?? []).concat(value);
      const next = remaining.filter((id) => id !== value);
      if (next.length) room.prompts.set(player.id, {
        ...prompt,
        options: prompt.options?.filter((option) => next.includes(option.id)),
        data: { remaining: next, ordered },
      });
      else {
        room.prompts.delete(player.id);
        room.timeOrderPending = false;
        this.setTurnOrder(room, ordered);
      }
      return;
    }
    if (prompt.type === "scry") {
      const selected = Array.isArray(value) ? value : [value];
      const count = Number(prompt.data?.choiceCount ?? 1);
      const expectedCount = Math.min(count, prompt.options?.length ?? 0);
      if (selected.length !== expectedCount || new Set(selected).size !== selected.length ||
        selected.some((id) => typeof id !== "string" || !room.minorDeck.some((card) => card.instanceId === id))) {
        throw new Error(`Choose ${expectedCount} Minor Arcana from the scry options.`);
      }
      const chosen = selected.map((id) => this.removeFrom(room.minorDeck, id as string));
      room.prompts.delete(player.id);
      for (const card of chosen) this.deployEffectCard(room, player, card);
      shuffle(room.minorDeck);
      return;
    }
    if (prompt.type === "choice" && prompt.data?.source === "discard-after-draw") {
      if (typeof value !== "string" || !prompt.options?.some((option) => option.id === value)) {
        throw new Error("Choose a Major Arcana from your hand to destroy.");
      }
      const effect = prompt.data.effect;
      const sourceCardInstanceId = String(prompt.data.sourceCardInstanceId ?? "");
      if (effect === "instant" && player.commander?.instanceId !== sourceCardInstanceId) {
        throw new Error("That Commander is no longer available.");
      }
      const card = player.hand.find((item) => item.instanceId === value);
      if (!card) throw new Error("That Major Arcana is no longer in your hand.");
      if (effect === "pantheon") {
        const source = player.pantheon.find((entry) => entry.card.instanceId === sourceCardInstanceId);
        if (!source) throw new Error("That Pantheon effect is no longer available.");
      }
      this.destroyCard(room, player, card, "major");
      if (effect === "pantheon") {
        const source = player.pantheon.find((entry) => entry.card.instanceId === sourceCardInstanceId);
        if (source) source.faceUp = false;
      }
      room.prompts.delete(player.id);
      this.note(room, `${player.nickname} resolved ${String(prompt.data.cardName)}'s ${effect === "pantheon" ? "Pantheon" : "Instant"} effect.`, "effect", player.id);
      return;
    }
    if (prompt.type === "choice" && prompt.data?.source === "wheel-of-fortune-instant") {
      if (typeof value !== "string" || !SUITS.includes(value as Suit)) throw new Error("Choose one of the four suits.");
      const commanderId = String(prompt.data.commanderId ?? "");
      if (!player.commander || player.commander.instanceId !== commanderId) throw new Error("Wheel of Fortune is no longer your Commander.");
      const template = this.catalogue.templateFor(player.commander);
      this.applyMajorEffect(room, player, template, "instant", { type: "resolve-instant", targetSuit: value as Suit });
      player.resolvedInstants.push(commanderId);
      player.commanderInstantResolved = true;
      room.prompts.delete(player.id);
      this.note(room, `${player.nickname} resolved ${template.name}'s Instant effect.`, "effect", player.id);
      return;
    }
    if (prompt.type === "commander") {
      if (typeof value !== "string") throw new Error("Choose a card from your hand.");
      if (value !== "none") {
        player.commander = this.removeFrom(player.hand, value);
      }
      player.commanderFaceUp = false;
      player.commanderInstantResolved = false;
      player.commanderInstantLocked = false;
      room.prompts.delete(player.id);
      this.note(room, `${player.nickname} summoned a new Commander.`, "action", player.id);
      if (![...room.prompts.values()].some((pending) => pending.type === "commander")) {
        if (prompt.data?.source === "betrayal") {
          for (const owner of room.players) owner.commanderFaceUp = owner.commander !== null;
          this.note(room, "Betrayal Commanders revealed simultaneously.", "system");
        } else {
          player.commanderFaceUp = player.commander !== null;
          this.note(room, `${player.nickname}'s new Commander was revealed.`, "system", player.id);
        }
      }
      return;
    }
    throw new Error("This prompt cannot be answered with that action.");
  }

  private setTurnOrder(room: InternalRoom, order: string[]): void {
    if (order.length !== room.players.length || new Set(order).size !== order.length || order.some((id) => !room.players.some((p) => p.id === id))) {
      throw new Error("Turn order must contain each player exactly once.");
    }
    room.turnOrder = order;
    order.forEach((id, index) => { this.player(room, id).turnOrderIndex = index + 1; });
    room.turnIndex = 0;
    room.activePlayerId = room.turnOrder[0] ?? null;
    this.note(room, `Turn order: ${order.map((id) => this.player(room, id).nickname).join(" → ")}.`, "system");
  }

  private orderedPlayers(room: InternalRoom): InternalPlayer[] {
    return [...room.players].sort((a, b) => {
      const ca = a.commander ? this.catalogue.templateFor(a.commander) : null;
      const cb = b.commander ? this.catalogue.templateFor(b.commander) : null;
      if (!ca || !cb) return ca ? -1 : cb ? 1 : 0;
      return cb.number - ca.number || Number(cb.isClassic) - Number(ca.isClassic);
    });
  }

  private playColumn(room: InternalRoom, player: InternalPlayer, suit: Suit): void {
    if (player.columnsPlayed.length >= (this.maxColumns(room, player))) throw new Error("You have already played your allowed number of columns.");
    if (room.players.some((p) => p.commander && this.isCard(room, p.commander, "The Devil")) && this.hasPlayedColumn(room) && !this.devilColumnAllows(room, suit, player)) {
      throw new Error("The Devil's distortion restricts this play to the first column played.");
    }
    const cards = player.field[suit];
    if (!cards.length) throw new Error("That column is empty.");
    player.field[suit] = [];
    player.playedMinor.push(...cards.map((card) => ({ card, effectResolved: false })));
    player.columnsPlayed.push(suit);
    player.playedThisRound = true;
    this.note(room, `${player.nickname} played the ${suit} column (${cards.length} card${cards.length === 1 ? "" : "s"}).`, "action", player.id);
  }

  private resolveMinor(room: InternalRoom, player: InternalPlayer, action: Extract<GameAction, { type: "resolve-minor" }>): void {
    const played = player.playedMinor.find((entry) => entry.card.instanceId === action.cardInstanceId);
    if (!played || played.effectResolved) throw new Error("That Minor Arcana effect is unavailable.");
    const template = this.catalogue.templateFor(played.card);
    if (!template.passiveEffect) {
      played.effectResolved = true;
      this.note(room, `${player.nickname} resolved ${this.display(room, played.card)}; it has no effect.`, "effect", player.id);
      return;
    }
    if (!this.canResolveMinorEffect(room, player, played.card)) throw new Error("That Minor Arcana effect is unavailable.");
    switch (template.rank) {
      case "King":
        player.resolvedKingsCount += 1;
        this.note(room, `${player.nickname} resolved a King. Minor Arcana score is now ×${2 ** player.resolvedKingsCount}.`, "effect", player.id);
        break;
      case "Queen":
        if (!(action.selectedCardIds ?? []).length) {
          throw new Error("Select Minor Arcana from an opponent's Field.");
        }
        this.destroySelectedMinor(room, player, action.selectedCardIds ?? [], 2);
        break;
      case "Page":
        if (player.destinySide === "FATE") {
          throw new Error("The Page effect requires your Destiny card to be Doom.");
        }
        player.destinySide = "FATE";
        this.note(room, `${player.nickname} turned Destiny to Fate.`, "effect", player.id);
        break;
      case "Sigil":
        if (template.suit === "Pentacles") {
          const card = this.drawMinor(room);
          if (card) this.deployEffectCard(room, player, card);
        } else if (template.suit === "Cups") {
          const card = this.findFieldCard(player, action.targetCardId);
          if (!card || !action.targetColumn || !SUITS.includes(action.targetColumn)) throw new Error("Choose a Field card and destination column.");
          this.removeFromField(player, card.instanceId);
          player.field[action.targetColumn].push(card);
        } else if (template.suit === "Wands") {
          const card = this.findFieldCard(player, action.targetCardId);
          if (!card) throw new Error("Choose a Minor Arcana in your Field.");
          this.removeFromField(player, card.instanceId);
          player.playedMinor.push({ card, effectResolved: false });
          player.playedThisRound = true;
        }
        break;
    }
    played.effectResolved = true;
    this.note(room, `${player.nickname} resolved ${this.display(room, played.card)}.`, "effect", player.id);
  }

  private resolveInstant(room: InternalRoom, player: InternalPlayer, action: Extract<GameAction, { type: "resolve-instant" }>): void {
    const commander = player.commander;
    if (!commander) throw new Error("You do not have a Commander.");
    if (player.commanderInstantResolved || player.commanderInstantLocked) throw new Error("This Commander's Instant effect is unavailable.");
    const template = this.catalogue.templateFor(commander);
    if (!template.instantEffect) throw new Error("This Commander has no Instant effect.");
    if (normalizeName(template.name) === "wheeloffortune") {
      room.prompts.set(player.id, {
        id: makeId(),
        playerId: player.id,
        type: "choice",
        title: "Wheel of Fortune: choose a suit",
        options: SUITS.map((suit) => ({ id: suit, label: suit })),
        data: { source: "wheel-of-fortune-instant", commanderId: commander.instanceId },
      });
      return;
    }
    if (["space", "thesun"].includes(normalizeName(template.name))) {
      this.drawMajor(room, player, 1);
      player.resolvedInstants.push(commander.instanceId);
      player.commanderInstantResolved = true;
      if (player.hand.length) this.promptHandMajorDiscard(room, player, template.name, "instant", commander.instanceId);
      else this.note(room, `${player.nickname} resolved ${template.name}'s Instant effect.`, "effect", player.id);
      return;
    }
    const resolvedCommanderId = commander.instanceId;
    this.applyMajorEffect(room, player, template, "instant", action);
    player.resolvedInstants.push(resolvedCommanderId);
    if (player.commander?.instanceId === resolvedCommanderId) player.commanderInstantResolved = true;
    this.note(room, `${player.nickname} resolved ${template.name}'s Instant effect.`, "effect", player.id);
  }

  private resolvePantheon(room: InternalRoom, player: InternalPlayer, action: Extract<GameAction, { type: "resolve-pantheon" }>): void {
    const entry = player.pantheon.find((item) => item.card.instanceId === action.cardInstanceId);
    if (!entry?.faceUp) throw new Error("Choose a face-up card in your Pantheon.");
    const template = this.catalogue.templateFor(entry.card);
    if (!template.pantheonEffect) throw new Error("That card has no Pantheon effect.");
    if (this.obeliskActive(room)) throw new Error("The Obelisk blocks Pantheon effects.");
    if (normalizeName(template.name) === "themoon") {
      this.drawMajor(room, player, 3);
      if (!player.hand.length) throw new Error("No Major Arcana is available to discard.");
      entry.faceUp = false;
      this.promptHandMajorDiscard(room, player, template.name, "pantheon", entry.card.instanceId);
      return;
    }
    this.applyMajorEffect(room, player, template, "pantheon", action);
    if (entry.card.instanceId === action.cardInstanceId) entry.faceUp = false;
    this.note(room, `${player.nickname} resolved ${template.name}'s Pantheon effect.`, "effect", player.id);
  }

  private applyMajorEffect(
    room: InternalRoom,
    player: InternalPlayer,
    template: CardTemplate,
    effect: "instant" | "pantheon",
    action: Extract<GameAction, { type: "resolve-instant" | "resolve-pantheon" | "resolve-minor" | "passive" }>,
    copiedFrom?: "mind" | "hope",
  ): void {
    const name = normalizeName(template.name);
    const choosePlayer = () => {
      const target = room.players.find((p) => p.id === action.targetPlayerId && p.id !== player.id);
      if (!target) throw new Error("Choose a target opponent.");
      return target;
    };
    const destroy = (
      card: CardInstance,
      destination: "major" | "minor" = this.catalogue.templateFor(card).cardType === "Major Arcana" ? "major" : "minor",
    ) => this.destroyCard(room, player, card, destination);
    if (name === "thefool" && effect === "instant") {
      const opponents = room.players.filter((other) => other.id !== player.id);
      if (opponents.some((other) => player.pantheon.length < other.pantheon.length)) {
        room.forcedRoundWinnerId = player.id;
        room.roundWinnerId = player.id;
        room.phase = "END_PHASE";
        room.activePlayerId = null;
        this.note(room, `${player.nickname} wins the Round immediately with The Fool.`, "round", player.id);
        this.finishRound(room, player.id);
      }
    } else if (name === "mind" && effect === "instant") {
      const card = room.majorDiscard.find((item) => item.instanceId === action.targetCardId);
      if (!card) throw new Error("Choose a Major Arcana in the discard pile.");
      if (this.destroyBlocked(room)) throw new Error("The Shield prevents purging cards.");
      room.majorDiscard.splice(room.majorDiscard.indexOf(card), 1);
      room.purgedPile.push(card);
      const chosen = this.catalogue.templateFor(card);
      const chosenEffect = action.choice === "pantheon" ? "pantheon" : "instant";
      if (chosenEffect === "pantheon" && chosen.pantheonEffect && !this.obeliskActive(room)) this.applyMajorEffect(room, player, chosen, "pantheon", action, "mind");
      else if (chosenEffect === "instant" && chosen.instantEffect) this.applyMajorEffect(room, player, chosen, "instant", action, "mind");
      this.note(room, `${player.nickname} purged ${chosen.name} with Mind.`, "effect", player.id);
    } else if (name === "themerchant" && effect === "instant") {
      let count = 0;
      for (const victim of room.players) {
        for (const card of [...victim.field.Pentacles]) {
          this.destroyCard(room, player, card, "minor");
          count += 1;
        }
      }
      player.roundBonusPoints += count * 4;
    } else if (name === "themagician" && effect === "instant") {
      for (let i = 0; i < 4; i += 1) {
        const card = this.drawMinor(room);
        if (card) this.deployEffectCard(room, player, card);
      }
    } else if (name === "themerchant" && effect === "pantheon") {
      const pentacles = player.playedMinor.filter((entry) => this.catalogue.templateFor(entry.card).suit === "Pentacles");
      player.playedMinor = player.playedMinor.filter((entry) => !pentacles.includes(entry));
      for (const entry of pentacles) this.deployEffectCard(room, player, entry.card);
    } else if (name === "theassassin" && effect === "instant") {
      const target = choosePlayer();
      const cards = [...target.hand];
      if (!cards.length) return;
      for (const card of cards) destroy(card, "major");
      const destroyedNumbers = cards.filter((card) => !target.hand.some((item) => item.instanceId === card.instanceId)).map((card) => this.catalogue.templateFor(card).number);
      if (destroyedNumbers.length) player.roundBonusPoints += Math.min(...destroyedNumbers);
    } else if (name === "thehighpriestess" && effect === "instant") {
      const target = choosePlayer();
      player.hand.push(...target.hand.splice(0));
    } else if (name === "thewitch" && effect === "instant") {
      this.drawMajor(room, player, 3);
    } else if (name === "theempress" && effect === "instant") {
      for (const id of action.selectedCardIds ?? []) {
        const card = player.hand.find((item) => item.instanceId === id);
        if (card) destroy(card, "major");
      }
      this.drawMajor(room, player, Math.max(0, 5 - player.hand.length));
    } else if (name === "time" && effect === "instant") {
      if (this.destroyBlocked(room)) throw new Error("The Shield prevents purging Time.");
      if (player.commander && this.isCard(room, player.commander, template.name)) {
        this.purgeCommanderAndSummon(room, player, template.name, action.cardInstanceId);
      } else if (copiedFrom === "hope") {
        const time = action.cardInstanceId ? player.hand.find((card) => card.instanceId === action.cardInstanceId) : undefined;
        if (!time) throw new Error("The revealed Time card is no longer in your hand.");
        room.purgedPile.push(this.removeFrom(player.hand, time.instanceId));
        const replacementId = "replacementCardInstanceId" in action ? action.replacementCardInstanceId : undefined;
        player.commander = this.summonAfterCopiedEffect(room, player, replacementId);
      } else if (copiedFrom === "mind") {
        player.commander = this.summonAfterCopiedEffect(room, player, action.cardInstanceId);
      } else {
        throw new Error("Time must be your Commander to resolve its Instant effect.");
      }
    } else if (name === "theemperor" && effect === "pantheon") {
      for (const owner of room.players) {
        for (const card of [...owner.hand]) destroy(card, "major");
      }
    } else if (name === "hope" && effect === "instant") {
      const card = player.hand.find((item) => item.instanceId === action.cardInstanceId);
      if (!card) throw new Error("Reveal a Major Arcana from your hand.");
      const revealed = this.catalogue.templateFor(card);
      const kind = action.choice as "instant" | "pantheon" | "distortion" | "passive";
      if (kind === "instant" && revealed.instantEffect) this.applyMajorEffect(room, player, revealed, "instant", action, "hope");
      else if (kind === "pantheon" && revealed.pantheonEffect && !this.obeliskActive(room)) this.applyMajorEffect(room, player, revealed, "pantheon", action, "hope");
      else if (kind === "distortion" && revealed.distortionEffect) player.hopeDistortion = `${revealed.name}: ${revealed.distortionEffect}`;
      else if (kind === "passive" && revealed.passiveEffect) player.passiveUntilRoundEnd.push(`${revealed.name}: ${revealed.passiveEffect}`);
      else throw new Error("That effect cannot be resolved from this revealed card.");
    } else if (name === "thehierophant" && effect === "instant") {
      const target = choosePlayer();
      const column = action.targetColumn;
      if (!column || !SUITS.includes(column)) throw new Error("Choose an opponent's column.");
      const cards = target.field[column].splice(0);
      player.field[column].push(...cards);
      for (const card of cards) {
        this.note(room, `${player.nickname} took ${this.display(room, card)} into their ${column} column.`, "effect", player.id);
      }
    } else if (name === "betrayal" && effect === "instant") {
      if (this.destroyBlocked(room)) throw new Error("The Shield prevents destroying Commanders.");
      for (const owner of room.players) {
        if (owner.commander && this.isProtectedFool(room, owner.commander)) continue;
        if (owner.commander) {
          room.majorDiscard.push(owner.commander);
          owner.commander = null;
          owner.commanderFaceUp = false;
        }
        owner.commander = null;
        owner.commanderInstantResolved = false;
        owner.commanderInstantLocked = false;
        if (owner.hand.length) {
          room.prompts.set(owner.id, {
            id: makeId(),
            playerId: owner.id,
            type: "commander",
            title: "Betrayal: summon a new Commander",
            options: owner.hand.map((card) => ({ id: card.instanceId, label: this.display(room, card) })),
            data: { source: "betrayal" },
          });
        }
      }
      if (![...room.prompts.values()].some((pending) => pending.type === "commander")) {
        for (const owner of room.players) owner.commanderFaceUp = owner.commander !== null;
      }
    } else if (name === "thelovers" && effect === "instant") {
      const target = choosePlayer();
      const entry = target.pantheon.find((item) => item.card.instanceId === action.targetCardId && item.faceUp);
      if (!entry) throw new Error("Choose a face-up Major Arcana in an opponent's Pantheon.");
      if (!player.commander) throw new Error("The Lovers is no longer your Commander.");
      if (this.isProtectedFool(room, entry.card) || this.isProtectedFool(room, player.commander)) throw new Error("The Fool cannot be swapped.");
      const commander = player.commander;
      player.commander = entry.card;
      player.commanderFaceUp = true;
      player.commanderInstantResolved = false;
      entry.card = commander;
      entry.faceUp = true;
    } else if (name === "themagician" && effect === "pantheon") {
      const entry = player.pantheon.find((item) => item.card.instanceId === action.cardInstanceId && item.faceUp);
      if (!entry) throw new Error("The Magician must be face-up in your Pantheon.");
      const handCard = player.hand.find((card) => card.instanceId === action.choice);
      if (!handCard) throw new Error("Choose a Major Arcana from your hand.");
      if (this.isProtectedFool(room, entry.card)) throw new Error("The Fool cannot be swapped.");
      const pantheonCard = entry.card;
      entry.card = this.removeFrom(player.hand, handCard.instanceId);
      player.hand.push(pantheonCard);
      entry.faceUp = true;
    } else if (name === "wrath" && effect === "instant") {
      if (action.choice === "destroy") {
        const cards = [...player.hand];
        for (const card of cards) destroy(card, "major");
        if (cards.length) player.roundBonusPoints += Math.min(...cards.map((card) => this.catalogue.templateFor(card).number));
      }
    } else if (name === "wrath" && effect === "pantheon") {
      for (const target of room.players.filter((p) => p.id !== player.id)) for (const cards of Object.values(target.field)) {
        for (const card of [...cards]) destroy(card, "minor");
      }
    } else if (name === "thechariot" && effect === "instant") {
      for (const target of room.players.filter((p) => p.id !== player.id)) for (const cards of Object.values(target.field)) {
        for (const card of [...cards]) destroy(card, "minor");
      }
    } else if (name === "thewounded" && effect === "instant") {
      if (this.destroyBlocked(room)) throw new Error("The Shield prevents purging The Wounded.");
      if (player.commander && this.isCard(room, player.commander, template.name)) {
        this.purgeCommanderAndSummon(room, player, template.name, action.cardInstanceId);
      } else if (copiedFrom === "hope") {
        const wounded = action.cardInstanceId ? player.hand.find((card) => card.instanceId === action.cardInstanceId) : undefined;
        if (!wounded) throw new Error("The revealed Wounded card is no longer in your hand.");
        room.purgedPile.push(this.removeFrom(player.hand, wounded.instanceId));
        const replacementId = "replacementCardInstanceId" in action ? action.replacementCardInstanceId : undefined;
        player.commander = this.summonAfterCopiedEffect(room, player, replacementId);
      } else if (copiedFrom === "mind") {
        player.commander = this.summonAfterCopiedEffect(room, player, action.cardInstanceId);
      } else {
        throw new Error("The Wounded must be your Commander to resolve its Instant effect.");
      }
      player.roundBonusPoints += 4;
    } else if (name === "catalyst" && effect === "instant") {
      player.catalystResolved = true;
    } else if (name === "strength" && effect === "instant") {
      player.strengthResolved = true;
    } else if (name === "thehermit" && effect === "pantheon") {
      for (const target of room.players.filter((p) => p.id !== player.id)) {
        for (const card of target.field.Wands.splice(0)) this.deployEffectCard(room, player, card);
      }
    } else if (name === "thehermit" && effect === "instant") {
      for (const target of room.players.filter((p) => p.id !== player.id)) {
        for (const card of target.field.Wands.splice(0)) this.deployEffectCard(room, player, card);
      }
    } else if (name === "wheeloffortune" && (effect === "instant" || effect === "pantheon")) {
      const card = this.drawMinor(room);
      if (!card) return;
      const suit = this.catalogue.templateFor(card).suit;
      if (suit === action.targetSuit) {
        player.pantheon.push({ card, faceUp: false });
        this.checkPantheonWin(room, player);
      } else if (!this.destroyBlocked(room)) room.minorDiscard.push(card);
      else {
        room.minorDeck.push(card);
        shuffle(room.minorDeck);
      }
    } else if (name === "theshield" && effect === "pantheon") {
      for (const card of [...room.minorDiscard]) if (this.catalogue.templateFor(card).rank === "King") {
        room.minorDiscard.splice(room.minorDiscard.indexOf(card), 1);
        this.deployEffectCard(room, player, card);
      }
    } else if (name === "justice" && effect === "instant") {
      const target = choosePlayer();
      if (playerFieldCount(player) < playerFieldCount(target)) {
        const entry = target.pantheon.find((item) => item.card.instanceId === action.targetCardId);
        if (!entry) throw new Error("Choose a card in that opponent's Pantheon.");
        entry.faceUp = false;
      }
    } else if (name === "justice" && effect === "pantheon") {
      this.deployDiscardRank(room, player, "Queen");
    } else if (name === "envy" && effect === "instant") {
      const opponentHasMorePantheon = room.players.some(
        (target) => target.id !== player.id && player.pantheon.length < target.pantheon.length,
      );
      if (opponentHasMorePantheon) this.scry(room, player, 1);
    } else if (name === "envy" && effect === "pantheon") {
      const target = choosePlayer();
      if (!target.commander) throw new Error("That player has no Commander to swap.");
      if (target.turnEnded || !room.turnOrder.includes(target.id)) throw new Error("Choose an opponent who still needs to take their Battle turn.");
      if ((player.commander && this.isProtectedFool(room, player.commander)) || this.isProtectedFool(room, target.commander)) throw new Error("The Fool cannot be swapped.");
      const old = player.commander;
      player.commander = target.commander;
      target.commander = old;
      player.commanderInstantResolved = true;
      player.commanderInstantLocked = true;
    } else if (name === "thehangedman" && effect === "instant") {
      const card = this.findFieldCard(player, action.targetCardId);
      if (!card) throw new Error("Choose a Minor Arcana in your Field.");
      if (this.destroyBlocked(room)) throw new Error("The Shield prevents destroying cards.");
      this.destroyCard(room, player, card, "minor");
      this.scry(room, player, 1);
    } else if (name === "conquest" && effect === "instant") {
      let count = 0;
      for (const owner of room.players) for (const cards of Object.values(owner.field)) {
        for (const card of [...cards]) if (this.catalogue.templateFor(card).rank === "King") {
          this.destroyCard(room, player, card, "minor"); count += 1;
        }
      }
      player.roundBonusPoints += count * 5;
    } else if (name === "death" && effect === "instant") {
      for (const owner of room.players.filter((p) => p.destinySide === "DOOM")) {
        for (let i = 0; i < 2; i += 1) { const card = this.drawMinor(room); if (card) this.deployEffectCard(room, owner, card); }
      }
    } else if (name === "gluttony" && effect === "instant") {
      if (player.playedThisRound) throw new Error("Gluttony only works before you have played a Minor Arcana.");
      for (const owner of room.players) for (const cards of Object.values(owner.field)) {
        for (const card of cards.splice(0)) player.playedMinor.push({ card, effectResolved: true });
      }
      player.playedThisRound = true;
    } else if (name === "temperance" && effect === "instant") {
      const card = room.majorDiscard.find((item) => item.instanceId === action.targetCardId);
      if (!card) throw new Error("Choose a Major Arcana in the discard pile.");
      room.majorDiscard.splice(room.majorDiscard.indexOf(card), 1);
      player.hand.push(card);
    } else if (name === "temperance" && effect === "pantheon") {
      const own = player.pantheon.find((item) => item.card.instanceId === action.targetCardId && item.faceUp);
      const target = choosePlayer();
      const opposing = target.pantheon.find((item) => item.card.instanceId === action.choice);
      if (!own || !opposing) throw new Error("Choose a face-up Major Arcana in your Pantheon and an opponent's Pantheon card.");
      if (this.catalogue.templateFor(opposing.card).cardType !== "Major Arcana") throw new Error("Choose a Major Arcana in the opponent's Pantheon.");
      if (this.isProtectedFool(room, own.card) || this.isProtectedFool(room, opposing.card)) throw new Error("The Fool cannot be swapped.");
      [own.card, opposing.card] = [opposing.card, own.card];
    } else if (name === "theprophet" && effect === "instant") {
      for (const target of room.players.filter((p) => p.id !== player.id)) {
        if (target.destinySide === "FATE") target.destinySide = "DOOM";
      }
    } else if (name === "thedevil" && effect === "pantheon") {
      const ids = action.selectedCardIds ?? [];
      if (ids.length < 3) throw new Error("Choose three Minor Arcana in your Field.");
      for (const id of ids.slice(0, 3)) {
        const card = this.findFieldCard(player, id);
        if (!card) throw new Error("One of those Field cards is unavailable.");
        destroy(card, "minor");
      }
      player.destinySide = "FATE";
    } else if (name === "thewild" && effect === "instant") {
      player.passiveUntilRoundEnd.push("May play two Minor Arcana columns.");
    } else if (name === "thetower" && effect === "instant") {
      for (const target of room.players) target.destinySide = target.destinySide === "FATE" ? "DOOM" : "FATE";
    } else if (name === "thetower" && effect === "pantheon") {
      for (const target of room.players) target.destinySide = target.destinySide === "FATE" ? "DOOM" : "FATE";
    } else if (name === "darkness" && effect === "instant") {
      choosePlayer().roundBonusPoints -= 5;
    } else if (name === "darkness" && effect === "pantheon") {
      const doomCount = room.players.filter((p) => p.destinySide === "DOOM").length;
      for (let i = 0; i < doomCount * 2; i += 1) { const card = this.drawMinor(room); if (card) this.deployEffectCard(room, player, card); }
    } else if (name === "thestar" && effect === "instant") {
      player.destinySide = "FATE";
    } else if (name === "thestar" && effect === "pantheon") {
      this.scry(room, player, 2);
    } else if (name === "theabyss" && effect === "pantheon") {
      const target = choosePlayer();
      if (!target.commander) throw new Error("That player has no Commander.");
      if (this.destroyBlocked(room)) throw new Error("The Shield prevents purging Commanders.");
      if (this.isProtectedFool(room, target.commander)) throw new Error("The Fool cannot be purged.");
      room.purgedPile.push(target.commander);
      target.commander = null;
      target.commanderFaceUp = false;
      if (target.hand.length) {
        room.prompts.set(target.id, {
          id: makeId(),
          playerId: target.id,
          type: "commander",
          title: "The Abyss: summon a new Commander",
          options: target.hand.map((card) => ({ id: card.instanceId, label: this.display(room, card) })),
          data: { source: "abyss" },
        });
      }
    } else if (name === "themoon" && effect === "pantheon") {
      if (player.hand.length && (!action.targetCardId || !player.hand.some((card) => card.instanceId === action.targetCardId))) {
        throw new Error("Choose a Major Arcana from your hand to discard.");
      }
      this.drawMajor(room, player, 3);
      const discardCard = player.hand.find((card) => card.instanceId === action.targetCardId) ?? player.hand[0];
      if (!discardCard) throw new Error("No Major Arcana is available to discard.");
      destroy(discardCard, "major");
    } else if (name === "space" && effect === "instant") {
      if (player.hand.length && (!action.targetCardId || !player.hand.some((card) => card.instanceId === action.targetCardId))) {
        throw new Error("Choose a Major Arcana from your hand to discard.");
      }
      this.drawMajor(room, player, 1);
      if (player.hand.length) {
        const discardCard = player.hand.find((card) => card.instanceId === action.targetCardId) ?? player.hand[0];
        if (!discardCard) throw new Error("No Major Arcana is available to discard.");
        destroy(discardCard, "major");
      }
    } else if (name === "space" && effect === "pantheon") {
      const time = room.purgedPile.find((card) => this.isCard(room, card, "Time"));
      if (time) player.hand.push(this.removeFrom(room.purgedPile, time.instanceId));
    } else if (name === "thesun" && effect === "instant") {
      if (player.hand.length && (!action.targetCardId || !player.hand.some((card) => card.instanceId === action.targetCardId))) {
        throw new Error("Choose a Major Arcana from your hand to discard.");
      }
      this.drawMajor(room, player, 1);
      if (player.hand.length) {
        const discardCard = player.hand.find((card) => card.instanceId === action.targetCardId) ?? player.hand[0];
        if (!discardCard) throw new Error("No Major Arcana is available to discard.");
        destroy(discardCard, "major");
      }
    } else if (name === "leviathan" && effect === "pantheon") {
      player.destinySide = player.destinySide === "FATE" ? "DOOM" : "FATE";
    } else if (name === "judgement" && effect === "pantheon") {
      const card = room.majorDiscard.find((item) => item.instanceId === action.targetCardId);
      if (!card) throw new Error("Choose a Major Arcana in the discard pile.");
      if (this.isProtectedFool(room, card) || (player.commander && this.isProtectedFool(room, player.commander))) throw new Error("The Fool cannot be swapped.");
      room.majorDiscard.splice(room.majorDiscard.indexOf(card), 1);
      if (player.commander) room.majorDiscard.push(player.commander);
      player.commander = card;
      player.commanderFaceUp = true;
      player.commanderInstantResolved = false;
    } else if (name === "theworld" && effect === "pantheon") {
      const entry = player.pantheon.find((item) => item.card.instanceId === action.targetCardId);
      if (!entry) throw new Error("Choose a card in your Pantheon.");
      if (entry.card.instanceId === action.cardInstanceId) throw new Error("Choose another Major Arcana in your Pantheon.");
      if (this.catalogue.templateFor(entry.card).cardType !== "Major Arcana") throw new Error("Choose a Major Arcana in your Pantheon.");
      entry.faceUp = true;
    } else {
      throw new Error(`${template.name}'s ${effect} effect does not have a game rule handler.`);
    }
  }

  private activateFate(
    room: InternalRoom,
    player: InternalPlayer,
    cardInstanceId: string,
  ): void {
    if (player.destinySide !== "FATE") throw new Error("Destiny must be on the Fate side.");
    if (this.destroyBlocked(room)) throw new Error("The Shield prevents destroying cards.");
    if (player.commander && this.isCard(room, player.commander, "The Fool")) throw new Error("The Fool cannot be destroyed or swapped.");
    if (player.hand.length === 0) throw new Error("You have no Major Arcana in your hand to summon.");
    const commander = this.removeFrom(player.hand, cardInstanceId);
    if (player.commander) room.majorDiscard.push(player.commander);
    player.commander = commander;
    player.commanderFaceUp = true;
    player.commanderInstantResolved = false;
    player.commanderInstantLocked = false;
    if (!player.catalystResolved) player.destinySide = "DOOM";
    this.note(
      room,
      `${player.nickname} resolved Fate and summoned ${this.display(room, commander)}.`,
      "effect",
      player.id,
    );
  }

  private resolvePassive(room: InternalRoom, player: InternalPlayer, action: Extract<GameAction, { type: "passive" }>): void {
    const name = action.ability;
    if (this.obeliskActive(room)) throw new Error("The Obelisk blocks Passive effects.");
    if (name === "hanged-man") {
      if (!this.hasPantheonPassive(room, player, "The Hanged Man")) throw new Error("The Hanged Man's Passive is not active.");
      const ids = (action.selectedCardIds ?? []).filter((id) => this.findFieldCard(player, id));
      if (!ids.length) throw new Error("Choose Minor Arcana in your Field to destroy.");
      for (const id of ids) {
        const card = this.findFieldCard(player, id);
        if (card) this.destroyCard(room, player, card, "minor");
      }
      const destroyedCount = ids.filter((id) => !this.findFieldCard(player, id)).length;
      player.roundBonusPoints += destroyedCount * 2;
    } else throw new Error("That Passive ability is unavailable.");
    this.note(room, `${player.nickname} used a Pantheon Passive ability.`, "effect", player.id);
  }

  private finishRound(room: InternalRoom, forcedWinnerId: string | null = null): void {
    if (room.status !== "playing") return;
    room.phase = "END_PHASE";
    let winner: InternalPlayer | undefined;
    if (forcedWinnerId) winner = this.player(room, forcedWinnerId);
    else {
      const tricksterActive = room.players.some((player) => player.commander && !this.catalogue.templateFor(player.commander).isClassic && this.isCard(room, player.commander, "The Trickster"));
      const deathActive = room.players.some((player) => player.commander && this.isCard(room, player.commander, "Death"));
      const candidates = room.players.filter((player) => player.commander && !(deathActive && player.destinySide === "DOOM"));
      const scored = candidates.map((player) => {
        const score = this.currentScore(room, player);
        return { player, score };
      }).sort((a, b) => (tricksterActive ? a.score - b.score : b.score - a.score) ||
        this.catalogue.templateFor(a.player.commander!).number - this.catalogue.templateFor(b.player.commander!).number ||
        Number(this.catalogue.templateFor(a.player.commander!).isClassic) - Number(this.catalogue.templateFor(b.player.commander!).isClassic));
      winner = scored[0]?.player;
    }
    if (!winner) {
      this.note(room, "No eligible Commander; the round has no winner.", "round");
    } else {
      room.roundWinnerId = winner.id;
      if (winner.commander) {
        winner.pantheon.push({ card: winner.commander, faceUp: true });
        winner.commander = null;
        this.note(room, `${winner.nickname} wins Round ${room.round} and adds a card to their Pantheon.`, "round", winner.id);
      }
      if (this.checkPantheonWin(room, winner)) return;
    }
    for (const player of room.players) {
      room.minorDiscard.push(...player.playedMinor.map((entry) => entry.card));
      player.playedMinor = [];
      player.columnsPlayed = [];
      player.resolvedKingsCount = 0;
      if (player.commander) room.majorDiscard.push(player.commander);
      player.commander = null;
      player.commanderFaceUp = false;
      player.commanderInstantResolved = false;
      player.commanderInstantLocked = false;
      player.roundBonusPoints = 0;
      player.passiveUntilRoundEnd = [];
      const handLimit = this.hasPantheonPassive(room, player, "The Hermit") ? 5 : 4;
      this.drawMajor(room, player, Math.max(0, handLimit - player.hand.length));
    }
    room.activePlayerId = null;
    room.prompts.clear();
    for (const player of room.players) player.mulliganDone = true;
    this.clearRoundTransitionTimer(room);
    room.roundTransitionTimer = setTimeout(() => {
      room.roundTransitionTimer = null;
      if (room.status !== "playing" || !this.rooms.has(room.code)) return;
      this.beginRound(room);
      this.touchRoom(room);
      this.stateChangeHandler?.(room.code);
    }, 1200);
    room.roundTransitionTimer.unref?.();
  }

  private checkPantheonWin(room: InternalRoom, player: InternalPlayer): boolean {
    if (player.pantheon.length < PANTHEON_TARGET[room.targetPlayers]) return false;
    this.clearRoundTransitionTimer(room);
    room.status = "finished";
    room.phase = "GAME_OVER";
    room.winnerId = player.id;
    room.activePlayerId = null;
    room.finishedAt = Date.now();
    this.note(room, `${player.nickname} wins the match with ${player.pantheon.length} Pantheon cards!`, "round", player.id);
    return true;
  }

  private currentScore(room: InternalRoom, player: InternalPlayer): number {
    const minor = player.playedMinor.reduce((sum, entry) => sum + this.catalogue.templateFor(entry.card).number, 0) * 2 ** player.resolvedKingsCount;
    let score = minor + (player.commander ? this.catalogue.templateFor(player.commander).number : 0) + player.roundBonusPoints;
    if (player.strengthResolved && player.destinySide === "DOOM") score *= 2;
    if (room.players.some((owner) => owner.commander && this.isCard(room, owner.commander, "The Emperor"))) score = Math.abs(score) % 10;
    return score;
  }

  private advanceTurn(room: InternalRoom): void {
    if (room.forcedRoundWinnerId) {
      this.finishRound(room, room.forcedRoundWinnerId);
      return;
    }
    const next = room.turnOrder.slice(room.turnIndex + 1).find((id) => !this.player(room, id).turnEnded);
    if (next) {
      room.turnIndex = room.turnOrder.indexOf(next);
      room.activePlayerId = next;
      return;
    }
    this.finishRound(room);
  }

  private hasUnresolvedEffects(room: InternalRoom, player: InternalPlayer): boolean {
    return (!!player.commander && !!this.catalogue.templateFor(player.commander).instantEffect &&
      !player.commanderInstantResolved && !player.commanderInstantLocked) || player.playedMinor.some((entry) => !entry.effectResolved &&
      this.canResolveMinorEffect(room, player, entry.card));
  }

  private canResolveMinorEffect(room: InternalRoom, player: InternalPlayer, card: CardInstance): boolean {
    const template = this.catalogue.templateFor(card);
    if (!template.passiveEffect) return false;
    if (template.rank === "Queen") return !this.destroyBlocked(room) &&
      room.players.some((other) => other.id !== player.id && this.allFieldCards(other).length > 0);
    if (template.rank === "Sigil" && template.suit === "Pentacles") return room.minorDeck.length > 0 || room.minorDiscard.length > 0;
    if (template.rank === "Sigil" && template.suit === "Cups") return this.allFieldCards(player).length > 0;
    if (template.rank === "Sigil" && template.suit === "Wands") return this.allFieldCards(player).length > 0;
    return true;
  }

  private drawMajor(room: InternalRoom, player: InternalPlayer, count: number): void {
    for (let i = 0; i < count; i += 1) {
      if (!room.majorDeck.length && room.majorDiscard.length) {
        room.majorDeck = shuffle(room.majorDiscard.splice(0));
        this.note(room, "Major Discard was shuffled into a new Major Deck.", "system");
      }
      const card = room.majorDeck.pop();
      if (card) player.hand.push(card);
    }
  }

  private promptHandMajorDiscard(
    room: InternalRoom,
    player: InternalPlayer,
    cardName: string,
    effect: "instant" | "pantheon",
    sourceCardInstanceId: string,
  ): void {
    room.prompts.set(player.id, {
      id: makeId(),
      playerId: player.id,
      type: "choice",
      title: `${cardName}: choose a Major Arcana to destroy`,
      options: player.hand.map((card) => ({ id: card.instanceId, label: this.display(room, card) })),
      data: { source: "discard-after-draw", cardName, effect, sourceCardInstanceId },
    });
  }

  private drawMinor(room: InternalRoom): CardInstance | undefined {
    if (!room.minorDeck.length && room.minorDiscard.length) {
      room.minorDeck = shuffle(room.minorDiscard.splice(0));
      this.note(room, "Minor Discard was shuffled into a new Minor Deck.", "system");
    }
    return room.minorDeck.pop();
  }

  private scry(room: InternalRoom, player: InternalPlayer, count: number): void {
    if (!room.minorDeck.length && room.minorDiscard.length) room.minorDeck = shuffle(room.minorDiscard.splice(0));
    if (!room.minorDeck.length) return;
    const choiceCount = Math.min(count, room.minorDeck.length);
    room.prompts.set(player.id, {
      id: makeId(),
      playerId: player.id,
      type: "scry",
      title: `Scry: choose ${choiceCount === 1 ? "a Minor Arcana" : `${choiceCount} Minor Arcana`}`,
      options: room.minorDeck.map((card) => ({ id: card.instanceId, label: this.display(room, card), detail: this.catalogue.templateFor(card).passiveEffect ?? undefined })),
      data: { choiceCount },
    });
  }

  private deployEffectCard(room: InternalRoom, player: InternalPlayer, card: CardInstance): void {
    const suit = this.catalogue.templateFor(card).suit;
    if (!suit) return;
    if (this.canIgnoreColumnRestriction(room, player, suit)) {
      player.queuedDeployments.push(card);
      this.offerQueuedDeployment(room, player);
      return;
    }
    player.field[suit].push(card);
    this.note(room, `${player.nickname} deployed ${this.display(room, card)} to ${suit}.`, "action", player.id);
  }

  private offerQueuedDeployment(room: InternalRoom, player: InternalPlayer): void {
    if (room.prompts.has(player.id) || !player.queuedDeployments.length) return;
    const card = player.queuedDeployments[0]!;
    room.prompts.set(player.id, {
      id: makeId(),
      playerId: player.id,
      type: "column",
      title: `Choose a column for ${this.display(room, card)}`,
      options: SUITS.map((suit) => ({ id: suit, label: suit })),
      data: { source: "effect", cardInstanceId: card.instanceId, cardTemplateId: card.templateId },
    });
  }

  private canIgnoreColumnRestriction(room: InternalRoom, player: InternalPlayer, suit: Suit): boolean {
    if (this.obeliskActive(room)) return false;
    const passiveToSuit: Partial<Record<Suit, string>> = {
      Pentacles: "The Wild", Cups: "The Abyss", Swords: "The Moon", Wands: "Conquest",
    };
    const temporaryPattern: Record<Suit, RegExp> = {
      Pentacles: /wild|pentacles.{0,45}ignore column/i,
      Cups: /abyss|cups.{0,45}ignore column/i,
      Swords: /moon|swords.{0,45}ignore column/i,
      Wands: /conquest|wands.{0,45}ignore column/i,
    };
    return this.hasPantheonPassive(room, player, passiveToSuit[suit] ?? "") ||
      player.passiveUntilRoundEnd.some((effect) => temporaryPattern[suit].test(effect));
  }

  private maxColumns(room: InternalRoom, player: InternalPlayer): number {
    const wildUsed = player.passiveUntilRoundEnd.some((effect) => /two minor arcana columns|play 2 minor arcana columns/i.test(effect));
    return this.hasPantheonPassive(room, player, "The Hierophant") || wildUsed ? 2 : 1;
  }

  private devilColumnAllows(room: InternalRoom, suit: Suit, player: InternalPlayer): boolean {
    const devil = room.players.find((other) => other.commander && this.isCard(room, other.commander, "The Devil"));
    if (!devil || devil.id === player.id) return true;
    const firstColumn = devil.columnsPlayed[0];
    return !firstColumn || firstColumn === suit;
  }

  private hasPlayedColumn(room: InternalRoom): boolean { return room.players.some((player) => player.columnsPlayed.length > 0); }

  private destroyCard(room: InternalRoom, source: InternalPlayer, card: CardInstance, pile: "major" | "minor"): void {
    if (this.destroyBlocked(room)) throw new Error("The Shield prevents destroying or purging cards.");
    const owner = room.players.find((player) => this.ownsCard(player, card.instanceId));
    if (this.isProtectedFool(room, card) && owner) throw new Error("The Fool cannot be destroyed, purged, or swapped.");
    const template = this.catalogue.templateFor(card);
    if (owner) this.removeCardFromPlayer(owner, card.instanceId);
    if (pile === "major") room.majorDiscard.push(card);
    else {
      const chariotOwner = room.players.find((player) => player.pantheon.some((entry) => entry.faceUp && this.isCard(room, entry.card, "The Chariot")));
      if (chariotOwner && owner && owner.id !== chariotOwner.id && source.id === chariotOwner.id) {
        this.deployEffectCard(room, chariotOwner, card);
        this.note(room, `${this.player(room, chariotOwner.id).nickname}'s Chariot redeployed ${template.name}.`, "effect", chariotOwner.id);
      } else room.minorDiscard.push(card);
    }
    this.note(room, `${template.name} was destroyed.`, "effect", source.id);
  }

  private destroyBlocked(room: InternalRoom): boolean {
    return room.phase === "BATTLE_PHASE" && room.players.some((player) => player.commander && this.isCard(room, player.commander, "The Shield"));
  }

  private obeliskActive(room: InternalRoom): boolean {
    return room.phase === "BATTLE_PHASE" && room.players.some((player) => player.commander && this.isCard(room, player.commander, "The Obelisk"));
  }

  private hasPantheonPassive(room: InternalRoom, player: InternalPlayer, name: string): boolean {
    if (this.obeliskActive(room)) return false;
    return player.pantheon.some((entry) => entry.faceUp && this.isCard(room, entry.card, name)) ||
      player.passiveUntilRoundEnd.some((effect) => normalizeName(effect.split(":")[0] ?? "") === normalizeName(name));
  }

  private isCard(room: InternalRoom, card: CardInstance, name: string): boolean {
    return normalizeName(this.catalogue.templateFor(card).name) === normalizeName(name);
  }

  private isProtectedFool(room: InternalRoom, card: CardInstance): boolean {
    if (!this.isCard(room, card, "The Fool")) return false;
    return room.players.some((player) => player.commander?.instanceId === card.instanceId ||
      player.pantheon.some((entry) => entry.card.instanceId === card.instanceId));
  }

  private purgeCommanderAndSummon(room: InternalRoom, player: InternalPlayer, cardName: string, replacementId?: string): void {
    const commander = player.commander;
    if (!commander || !this.isCard(room, commander, cardName)) throw new Error(`${cardName} is no longer your Commander.`);
    room.purgedPile.push(commander);
    player.commander = null;
    player.commanderFaceUp = false;
    player.commanderInstantResolved = false;
    const replacement = replacementId ? player.hand.find((card) => card.instanceId === replacementId) : undefined;
    if (replacement) {
      player.commander = this.removeFrom(player.hand, replacement.instanceId);
      player.commanderFaceUp = true;
      return;
    }
    if (player.hand.length) {
      room.prompts.set(player.id, {
        id: makeId(),
        playerId: player.id,
        type: "commander",
        title: `${cardName}: choose a new Commander`,
        options: player.hand.map((card) => ({ id: card.instanceId, label: this.display(room, card) })),
        data: { source: "commander-replacement" },
      });
    }
  }

  private summonAfterCopiedEffect(room: InternalRoom, player: InternalPlayer, replacementId?: string): CardInstance | null {
    if (player.commander) room.majorDiscard.push(player.commander);
    const replacement = replacementId ? player.hand.find((card) => card.instanceId === replacementId) : player.hand[0];
    const commander = replacement ? this.removeFrom(player.hand, replacement.instanceId) : null;
    player.commanderFaceUp = commander !== null;
    player.commanderInstantResolved = false;
    player.commanderInstantLocked = false;
    return commander;
  }

  private deployDiscardRank(room: InternalRoom, player: InternalPlayer, rank: string): void {
    for (const card of [...room.minorDiscard]) {
      if (this.catalogue.templateFor(card).rank === rank) {
        room.minorDiscard.splice(room.minorDiscard.indexOf(card), 1);
        this.deployEffectCard(room, player, card);
      }
    }
  }

  private destroySelectedMinor(room: InternalRoom, source: InternalPlayer, selectedIds: string[], limit: number): void {
    let count = 0;
    for (const target of room.players.filter((player) => player.id !== source.id)) {
      for (const card of this.allFieldCards(target)) {
        if (selectedIds.includes(card.instanceId) && count < limit) {
          this.destroyCard(room, source, card, "minor");
          count += 1;
        }
      }
    }
  }

  private findFieldCard(player: InternalPlayer, id?: string): CardInstance | undefined {
    return id ? Object.values(player.field).flat().find((card) => card.instanceId === id) : undefined;
  }

  private removeFromField(player: InternalPlayer, id: string): CardInstance {
    for (const suit of SUITS) {
      const index = player.field[suit].findIndex((card) => card.instanceId === id);
      if (index >= 0) return player.field[suit].splice(index, 1)[0]!;
    }
    throw new Error("Field card not found.");
  }

  private allFieldCards(player: InternalPlayer): CardInstance[] { return SUITS.flatMap((suit) => player.field[suit]); }
  private ownsCard(player: InternalPlayer, id: string): boolean {
    return player.hand.some((card) => card.instanceId === id) || player.commander?.instanceId === id ||
      player.playedMinor.some((entry) => entry.card.instanceId === id) || player.pantheon.some((entry) => entry.card.instanceId === id) ||
      this.allFieldCards(player).some((card) => card.instanceId === id);
  }

  private removeCardFromPlayer(player: InternalPlayer, id: string): void {
    player.hand = player.hand.filter((card) => card.instanceId !== id);
    if (player.commander?.instanceId === id) player.commander = null;
    player.playedMinor = player.playedMinor.filter((entry) => entry.card.instanceId !== id);
    player.pantheon = player.pantheon.filter((entry) => entry.card.instanceId !== id);
    for (const suit of SUITS) player.field[suit] = player.field[suit].filter((card) => card.instanceId !== id);
  }

  private removeFrom(items: CardInstance[], id: string): CardInstance {
    const index = items.findIndex((card) => card.instanceId === id);
    if (index < 0) throw new Error("That card is no longer available.");
    return items.splice(index, 1)[0]!;
  }

  private display(room: InternalRoom, card: CardInstance): string {
    const template = this.catalogue.templateFor(card);
    return template.cardType === "Major Arcana" ? `${template.number}${template.isClassic ? "" : "'"} ${template.name}` : `${template.name} of ${template.suit}`;
  }

  private requireTurn(room: InternalRoom, player: InternalPlayer): void {
    this.requirePhase(room, "BATTLE_PHASE");
    if (room.activePlayerId !== player.id) throw new Error("It is not your Battle Phase turn.");
    if (room.prompts.has(player.id)) throw new Error("Answer your pending card prompt before taking another action.");
    if ([...room.prompts.values()].some((prompt) => prompt.type === "commander")) throw new Error("Wait for every player to choose a Commander.");
  }

  private requirePhase(room: InternalRoom, phase: InternalRoom["phase"]): void {
    if (room.phase !== phase) throw new Error(`This action is not available during ${room.phase}.`);
  }

  private requirePrepStep(player: InternalPlayer, step: InternalPlayer["prepStep"]): void {
    if (player.prepStep !== step) throw new Error(`Your current Preparation step is ${player.prepStep}.`);
  }

  private requireWaitingRoom(playerId: string): InternalRoom {
    const room = this.roomOf(playerId);
    if (!room || room.status !== "waiting") throw new Error("You are not in a waiting room.");
    return room;
  }

  private player(room: InternalRoom, id: string): InternalPlayer {
    const player = room.players.find((item) => item.id === id);
    if (!player) throw new Error("Player is not in this room.");
    return player;
  }

  private roomOf(playerId: string): InternalRoom | undefined {
    return [...this.rooms.values()].find((room) => room.players.some((player) => player.id === playerId));
  }

  private note(room: InternalRoom, message: string, kind: ActionLogEntry["kind"], playerId?: string): void {
    room.log.push({ id: makeId(), at: Date.now(), message, kind, playerId });
    room.log = room.log.slice(-200);
  }

  private touchRoom(room: InternalRoom, now = Date.now()): void {
    room.lastActivityAt = now;
  }

  private clearDisconnectTimer(playerId: string): void {
    const timer = this.disconnectTimers.get(playerId);
    if (!timer) return;
    clearTimeout(timer);
    this.disconnectTimers.delete(playerId);
  }

  private clearRoundTransitionTimer(room: InternalRoom): void {
    if (!room.roundTransitionTimer) return;
    clearTimeout(room.roundTransitionTimer);
    room.roundTransitionTimer = null;
  }

  private deleteRoom(room: InternalRoom): void {
    this.clearRoundTransitionTimer(room);
    for (const player of room.players) this.clearDisconnectTimer(player.id);
    this.rooms.delete(room.code);
  }
}

function playerFieldCount(player: InternalPlayer): number {
  return SUITS.reduce((sum, suit) => sum + player.field[suit].length, 0);
}
