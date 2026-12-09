import assert from "node:assert/strict";
import test from "node:test";
import { GameEngine } from "./engine.js";

test("a player can leave an in-progress match while other players continue", () => {
  const engine = new GameEngine();
  const hostId = engine.createSession("host-session-token-0001", "Host");
  const leavingPlayerId = engine.createSession("leaving-session-token-01", "Leaving player");
  const thirdPlayerId = engine.createSession("third-session-token-00001", "Third player");
  const room = engine.createRoom(hostId, 3, false);

  engine.joinRoom(leavingPlayerId, room.code);
  engine.joinRoom(thirdPlayerId, room.code);
  engine.setReady(leavingPlayerId, true);
  engine.setReady(thirdPlayerId, true);
  engine.startMatch(hostId);
  engine.act(hostId, { type: "mulligan", keep: true });
  engine.act(thirdPlayerId, { type: "mulligan", keep: true });

  assert.equal(engine.leaveRoom(leavingPlayerId), room.code);

  const remainingState = engine.stateFor(room, hostId);
  assert.equal(remainingState.phase, "PREPARATION_PHASE");
  assert.deepEqual(
    remainingState.players.map((player) => player.id),
    [hostId, thirdPlayerId],
  );
});

test("the remaining player wins when the only opponent leaves an in-progress match", () => {
  const engine = new GameEngine();
  const hostId = engine.createSession("host-session-token-0002", "Host");
  const leavingPlayerId = engine.createSession("leaving-session-token-02", "Leaving player");
  const room = engine.createRoom(hostId, 2, false);

  engine.joinRoom(leavingPlayerId, room.code);
  engine.setReady(leavingPlayerId, true);
  engine.startMatch(hostId);

  assert.equal(engine.leaveRoom(leavingPlayerId), room.code);

  const remainingState = engine.stateFor(room, hostId);
  assert.equal(remainingState.status, "finished");
  assert.equal(remainingState.phase, "GAME_OVER");
  assert.equal(remainingState.winnerId, hostId);
});

test("commander distortions stay private during preparation and become visible when revealed", () => {
  const engine = new GameEngine();
  const firstPlayerId = engine.createSession("distortion-session-token-01", "First");
  const secondPlayerId = engine.createSession("distortion-session-token-02", "Second");
  const room = engine.createRoom(firstPlayerId, 2, false);

  engine.joinRoom(secondPlayerId, room.code);
  engine.setReady(secondPlayerId, true);
  engine.startMatch(firstPlayerId);
  engine.act(firstPlayerId, { type: "mulligan", keep: true });
  engine.act(secondPlayerId, { type: "mulligan", keep: true });

  const distortionTemplates = Object.values(engine.catalogue.templates)
    .filter((template) => template.distortionEffect)
    .slice(0, 2);
  assert.equal(distortionTemplates.length, 2);
  const firstDistortion = distortionTemplates[0]!;
  const secondDistortion = distortionTemplates[1]!;
  const firstPlayer = room.players.find((player) => player.id === firstPlayerId)!;
  const secondPlayer = room.players.find((player) => player.id === secondPlayerId)!;
  firstPlayer.commander = { instanceId: "first-distortion", templateId: firstDistortion.id };
  secondPlayer.commander = { instanceId: "second-distortion", templateId: secondDistortion.id };

  assert.deepEqual(engine.stateFor(room, firstPlayerId).distortingEffects, [
    firstDistortion.distortionEffect,
  ]);
  assert.deepEqual(engine.stateFor(room, secondPlayerId).distortingEffects, [
    secondDistortion.distortionEffect,
  ]);

  room.phase = "BATTLE_PHASE";
  firstPlayer.commanderFaceUp = true;
  secondPlayer.commanderFaceUp = true;
  const bothDistortions = [firstDistortion.distortionEffect!, secondDistortion.distortionEffect!];
  assert.deepEqual(engine.stateFor(room, firstPlayerId).distortingEffects, bothDistortions);
  assert.deepEqual(engine.stateFor(room, secondPlayerId).distortingEffects, bothDistortions);
});

test("Fate changes the Commander only after a hand card is selected", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("fate-selection-session-token-01", "First");
  const opponentId = engine.createSession("fate-selection-session-token-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const [oldCommanderTemplate, selectedCommanderTemplate] = Object.values(
    engine.catalogue.templates,
  );
  assert.ok(oldCommanderTemplate);
  assert.ok(selectedCommanderTemplate);
  const oldCommander = {
    instanceId: "fate-old-commander",
    templateId: oldCommanderTemplate.id,
  };
  const selectedCommander = {
    instanceId: "fate-selected-commander",
    templateId: selectedCommanderTemplate.id,
  };
  player.commander = oldCommander;
  player.hand = [selectedCommander];
  player.destinySide = "FATE";
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () => engine.act(playerId, { type: "resolve-fate", cardInstanceId: "not-in-hand" }),
    /no longer available/,
  );
  assert.equal(player.commander, oldCommander);
  assert.deepEqual(player.hand, [selectedCommander]);
  assert.deepEqual(room.majorDiscard, []);

  engine.act(playerId, {
    type: "resolve-fate",
    cardInstanceId: selectedCommander.instanceId,
  });

  assert.equal(player.commander, selectedCommander);
  assert.deepEqual(player.hand, []);
  assert.deepEqual(room.majorDiscard, [oldCommander]);
  assert.equal(player.commanderFaceUp, true);
  assert.equal(player.destinySide, "DOOM");
  assert.equal(room.prompts.has(playerId), false);
});

test("Space and The Sun prompt for a discard after drawing", () => {
  for (const [index, commanderName] of ["Space", "The Sun"].entries()) {
    const engine = new GameEngine();
    const playerId = engine.createSession(`draw-discard-session-token-${index}-1`, "First");
    const opponentId = engine.createSession(`draw-discard-session-token-${index}-2`, "Second");
    const room = engine.createRoom(playerId, 2, false);

    engine.joinRoom(opponentId, room.code);
    engine.setReady(opponentId, true);
    engine.startMatch(playerId);

    const player = room.players.find((entry) => entry.id === playerId)!;
    const commander = Object.values(engine.catalogue.templates).find(
      (entry) => entry.name === commanderName,
    )!;
    const handCard = Object.values(engine.catalogue.templates).find(
      (entry) => entry.name === "The Witch",
    )!;
    const drawnCardId = `drawn-major-card-${index}`;
    player.commander = { instanceId: `discard-commander-${index}`, templateId: commander.id };
    player.hand = [{ instanceId: `existing-hand-card-${index}`, templateId: handCard.id }];
    room.majorDeck = [{ instanceId: drawnCardId, templateId: handCard.id }];
    room.phase = "BATTLE_PHASE";
    room.turnOrder = [playerId, opponentId];
    room.turnIndex = 0;
    room.activePlayerId = playerId;

    engine.act(playerId, { type: "resolve-instant" });

    const prompt = room.prompts.get(playerId);
    assert.equal(prompt?.type, "choice");
    assert.equal(prompt?.data?.source, "discard-after-draw");
    assert.ok(prompt?.options?.some((option) => option.id === drawnCardId));
    assert.equal(player.commanderInstantResolved, true);

    engine.act(playerId, { type: "prompt-response", promptId: prompt!.id, value: drawnCardId });
    assert.ok(!player.hand.some((card) => card.instanceId === drawnCardId));
    assert.ok(room.majorDiscard.some((card) => card.instanceId === drawnCardId));
    assert.equal(room.prompts.has(playerId), false);
  }
});

test("The Moon draws before prompting for a Pantheon discard", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("moon-discard-session-token-01", "First");
  const opponentId = engine.createSession("moon-discard-session-token-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const moon = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "The Moon",
  )!;
  const handCard = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "The Witch",
  )!;
  player.hand = [{ instanceId: "existing-moon-hand-card", templateId: handCard.id }];
  player.pantheon = [
    { card: { instanceId: "moon-pantheon-card", templateId: moon.id }, faceUp: true },
  ];
  room.majorDeck = [
    { instanceId: "moon-draw-one", templateId: handCard.id },
    { instanceId: "moon-draw-two", templateId: handCard.id },
    { instanceId: "moon-draw-three", templateId: handCard.id },
  ];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-pantheon", cardInstanceId: "moon-pantheon-card" });

  const prompt = room.prompts.get(playerId);
  assert.equal(prompt?.type, "choice");
  assert.equal(prompt?.data?.source, "discard-after-draw");
  assert.equal(prompt?.options?.length, 4);
  assert.equal(player.pantheon[0]?.faceUp, false);

  engine.act(playerId, { type: "prompt-response", promptId: prompt!.id, value: "moon-draw-three" });
  assert.ok(room.majorDiscard.some((card) => card.instanceId === "moon-draw-three"));
  assert.equal(room.prompts.has(playerId), false);
});

test("stateFor omits card catalogue templates and tracks room player IDs", () => {
  const engine = new GameEngine();
  const hostId = engine.createSession("state-omit-templates-token-01", "Host");
  const room = engine.createRoom(hostId, 2, true);
  const state = engine.stateFor(room, hostId) as unknown as Record<string, unknown>;

  assert.equal("templates" in state, false);
  assert.deepEqual(engine.getRoomPlayerIds(room.code), [hostId]);
});

test("pruneStaleState evicts finished rooms, abandoned matches, and stale sessions", () => {
  const engine = new GameEngine(undefined, {
    finishedRoomTtlMs: 1_000,
    emptyWaitingRoomTtlMs: 1_000,
    abandonedMatchTtlMs: 2_000,
    sessionTtlMs: 5_000,
  });

  const idleSessionId = engine.createSession("stale-session-token-0001", "Idle");
  assert.ok(idleSessionId);

  const p1 = engine.createSession("finished-room-token-0001", "P1");
  const p2 = engine.createSession("finished-room-token-0002", "P2");
  const finishedRoom = engine.createRoom(p1, 2, false);
  engine.joinRoom(p2, finishedRoom.code);
  engine.setReady(p2, true);
  engine.startMatch(p1);
  engine.leaveRoom(p2);
  assert.equal(finishedRoom.status, "finished");

  const p3 = engine.createSession("abandoned-match-token-0001", "P3");
  const p4 = engine.createSession("abandoned-match-token-0002", "P4");
  const abandonedRoom = engine.createRoom(p3, 2, false);
  engine.joinRoom(p4, abandonedRoom.code);
  engine.setReady(p4, true);
  engine.startMatch(p3);
  engine.disconnect(p3);
  engine.disconnect(p4);

  const future = Date.now() + 10_000;
  const pruned = engine.pruneStaleState(future);
  assert.ok(pruned.removedRooms.includes(finishedRoom.code));
  assert.ok(pruned.removedRooms.includes(abandonedRoom.code));
  assert.ok(pruned.removedSessions >= 1);
  assert.equal(engine.getStats().activeRooms, 0);
  engine.shutdown();
});

test("disconnect grace timer removes timed-out players unless they reconnect", async () => {
  const engine = new GameEngine(undefined, { disconnectGraceMs: 30 });
  const changes: string[] = [];
  engine.setStateChangeHandler((code) => changes.push(code));

  const p1 = engine.createSession("grace-session-token-0001", "First");
  const p2 = engine.createSession("grace-session-token-0002", "Second");
  const room = engine.createRoom(p1, 2, false);
  engine.joinRoom(p2, room.code);
  engine.setReady(p2, true);
  engine.startMatch(p1);

  // Reconnecting before grace expires cancels removal
  engine.disconnect(p2);
  engine.createSession("grace-session-token-0002", "Second");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(room.status, "playing");
  assert.equal(room.players.length, 2);

  // Staying disconnected past grace removes the player and finishes the 2P match
  engine.disconnect(p2);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(room.status, "finished");
  assert.equal(room.winnerId, p1);
  assert.ok(changes.includes(room.code));
  engine.shutdown();
});

test("createRoom enforces maxRooms capacity", () => {
  const engine = new GameEngine(undefined, { maxRooms: 1 });
  const p1 = engine.createSession("cap-session-token-0001", "First");
  const p2 = engine.createSession("cap-session-token-0002", "Second");
  engine.createRoom(p1, 2, true);

  assert.throws(() => engine.createRoom(p2, 2, true), /room capacity/i);
  engine.shutdown();
});

test("The Merchant destroys every Pentacle in all players' Fields", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("merchant-session-token-00001", "First");
  const opponentId = engine.createSession("merchant-session-token-00002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const merchant = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Merchant",
  )!;
  const pentacleTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.cardType === "Minor Arcana" && template.suit === "Pentacles",
  )!;
  const wandTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.cardType === "Minor Arcana" && template.suit === "Wands",
  )!;
  const pentacles = [
    { instanceId: "merchant-pentacle-1", templateId: pentacleTemplate.id },
    { instanceId: "merchant-pentacle-2", templateId: pentacleTemplate.id },
    { instanceId: "merchant-pentacle-3", templateId: pentacleTemplate.id },
    { instanceId: "merchant-pentacle-4", templateId: pentacleTemplate.id },
  ];
  const wand = { instanceId: "merchant-wand", templateId: wandTemplate.id };
  player.commander = { instanceId: "merchant-commander", templateId: merchant.id };
  player.fieldColumns.Pentacles = pentacles.slice(0, 2);
  opponent.fieldColumns.Pentacles = pentacles.slice(2);
  opponent.fieldColumns.Wands = [wand];
  room.prompts.clear();
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  assert.deepEqual(room.minorDiscard, pentacles);
  assert.deepEqual(player.fieldColumns.Pentacles, []);
  assert.deepEqual(opponent.fieldColumns.Pentacles, []);
  assert.deepEqual(opponent.fieldColumns.Wands, [wand]);
  assert.equal(player.extraRoundPoints, 20);
});
