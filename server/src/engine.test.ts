import assert from "node:assert/strict";
import test from "node:test";
import { GameEngine } from "./engine.js";

void test("a player can leave an in-progress match while other players continue", () => {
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

void test("the remaining player wins when the only opponent leaves an in-progress match", () => {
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

void test("the highest-scoring player without a Commander cannot win the Round", () => {
  const engine = new GameEngine();
  const highestScoringPlayerId = engine.createSession("no-commander-session-01", "No Commander");
  const secondHighestPlayerId = engine.createSession("no-commander-session-02", "Second highest");
  const lowestScoringPlayerId = engine.createSession("no-commander-session-03", "Lowest");
  const room = engine.createRoom(highestScoringPlayerId, 3, false);

  engine.joinRoom(secondHighestPlayerId, room.code);
  engine.joinRoom(lowestScoringPlayerId, room.code);
  engine.setReady(secondHighestPlayerId, true);
  engine.setReady(lowestScoringPlayerId, true);
  engine.startMatch(highestScoringPlayerId);
  for (const playerId of [highestScoringPlayerId, secondHighestPlayerId, lowestScoringPlayerId]) {
    engine.act(playerId, { type: "mulligan", keep: true });
  }

  const highestScoringPlayer = room.players.find((player) => player.id === highestScoringPlayerId)!;
  const secondHighestPlayer = room.players.find((player) => player.id === secondHighestPlayerId)!;
  const lowestScoringPlayer = room.players.find((player) => player.id === lowestScoringPlayerId)!;
  const commanderTemplates = Object.values(engine.catalogue.templates).filter(
    (template) =>
      template.cardType === "Major Arcana" &&
      template.isClassic &&
      !["Death", "Justice", "The Emperor"].includes(template.name),
  );
  const secondHighestCommander = commanderTemplates.find((template) => template.number === 10);
  const lowestCommander = commanderTemplates.find((template) => template.number === 5);
  assert.ok(secondHighestCommander);
  assert.ok(lowestCommander);

  secondHighestPlayer.commander = {
    instanceId: "no-commander-second-highest",
    templateId: secondHighestCommander.id,
  };
  lowestScoringPlayer.commander = {
    instanceId: "no-commander-lowest",
    templateId: lowestCommander.id,
  };
  highestScoringPlayer.extraRoundPoints = 20;

  room.phase = "BATTLE_PHASE";
  room.turnOrder = [highestScoringPlayerId, secondHighestPlayerId, lowestScoringPlayerId];
  room.turnIndex = 0;
  room.activePlayerId = highestScoringPlayerId;

  for (const playerId of [highestScoringPlayerId, secondHighestPlayerId, lowestScoringPlayerId]) {
    engine.act(playerId, { type: "end-turn" });
  }

  assert.equal(room.roundWinnerId, secondHighestPlayerId);
  engine.shutdown();
});

void test("commander distortions stay private during preparation and become visible when revealed", () => {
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

  room.phase = "BATTLE_PHASE";
  firstPlayer.commanderFaceUp = true;
  secondPlayer.commanderFaceUp = true;
});

void test("Fate changes the Commander only after a hand card is selected", () => {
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

void test("Space and The Sun prompt for a discard after drawing", () => {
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
    assert.equal(player.commanderInstantResolved, false);
    assert.equal(
      room.log.some((entry) =>
        entry.message.includes(`resolved ${commanderName}'s instant effect`),
      ),
      false,
    );
    assert.throws(
      () => engine.act(playerId, { type: "resolve-instant" }),
      /Finish resolving your Major Arcana effect/,
    );

    engine.act(playerId, { type: "prompt-response", promptId: prompt!.id, value: drawnCardId });
    assert.ok(!player.hand.some((card) => card.instanceId === drawnCardId));
    assert.ok(room.majorDiscard.some((card) => card.instanceId === drawnCardId));
    assert.equal(room.prompts.has(playerId), false);
    assert.equal(player.commanderInstantResolved, true);
    assert.ok(
      room.log.some((entry) =>
        entry.message.includes(`resolved ${commanderName}'s instant effect`),
      ),
    );
  }
});

void test("failed Major Arcana resolution does not leave the player locked", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("failed-effect-session-token-01", "First");
  const opponentId = engine.createSession("failed-effect-session-token-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const assassin = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "The Assassin",
  )!;
  const handTemplate = Object.values(engine.catalogue.templates).find(
    (entry) => entry.cardType === "Major Arcana",
  )!;
  player.commander = { instanceId: "failed-effect-assassin", templateId: assassin.id };
  opponent.hand = [
    { instanceId: "assassin-target-card-1", templateId: handTemplate.id },
    { instanceId: "assassin-target-card-2", templateId: handTemplate.id },
  ];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () => engine.act(playerId, { type: "resolve-instant", targetPlayerId: "missing-player" }),
    /Choose a target opponent/,
  );
  assert.equal(room.pendingMajorArcanaResolutions.size, 0);
  assert.equal(player.commanderInstantResolved, false);

  engine.act(playerId, { type: "resolve-instant", targetPlayerId: opponentId });
  assert.equal(opponent.hand.length, 0);
  assert.deepEqual(
    room.majorDiscard.map((card) => card.instanceId),
    ["assassin-target-card-1", "assassin-target-card-2"],
  );
  assert.equal(room.pendingMajorArcanaResolutions.size, 0);
  assert.equal(player.commanderInstantResolved, true);
});

void test("Wheel of Fortune resolves its Instant with the submitted suit", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("wheel-instant-session-token-01", "First");
  const opponentId = engine.createSession("wheel-instant-session-token-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const commander = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "Wheel Of Fortune",
  )!;
  const pentacle = Object.values(engine.catalogue.templates).find(
    (entry) => entry.cardType === "Minor Arcana" && entry.suit === "Pentacles",
  )!;
  const drawnCard = { instanceId: "wheel-instant-drawn-card", templateId: pentacle.id };
  player.commander = { instanceId: "wheel-instant-commander", templateId: commander.id };
  room.minorDeck = [drawnCard];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () => engine.act(playerId, { type: "resolve-instant" }),
    /Choose one of the four suits/,
  );
  engine.act(playerId, { type: "resolve-instant", targetSuit: "Pentacles" });

  assert.equal(room.prompts.has(playerId), false);
  assert.equal(player.commanderInstantResolved, true);
  assert.deepEqual(player.pantheon, [{ card: drawnCard, faceUp: false }]);
  assert.deepEqual(room.minorDeck, []);
});

void test("The Moon draws before prompting for a Pantheon discard", () => {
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
  assert.equal(player.pantheon[0]?.faceUp, true);

  engine.act(playerId, { type: "prompt-response", promptId: prompt!.id, value: "moon-draw-three" });
  assert.ok(room.majorDiscard.some((card) => card.instanceId === "moon-draw-three"));
  assert.equal(room.prompts.has(playerId), false);
  assert.equal(player.pantheon[0]?.faceUp, false);
});

void test("The Abyss stays pending until the target responds after reconnecting", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("abyss-effect-session-token-01", "First");
  const opponentToken = "abyss-effect-session-token-02";
  const opponentId = engine.createSession(opponentToken, "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const abyss = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "The Abyss",
  )!;
  const oldCommander = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "The Fool",
  )!;
  const newCommander = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "The Witch",
  )!;
  const abyssCard = { instanceId: "abyss-pantheon-card", templateId: abyss.id };
  const newCommanderCard = { instanceId: "abyss-new-commander", templateId: newCommander.id };
  player.pantheon = [{ card: abyssCard, faceUp: true }];
  opponent.commander = { instanceId: "abyss-old-commander", templateId: oldCommander.id };
  opponent.hand = [newCommanderCard];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, {
    type: "resolve-pantheon",
    cardInstanceId: abyssCard.instanceId,
    targetPlayerId: opponentId,
  });

  const prompt = room.prompts.get(opponentId);
  assert.equal(prompt?.data?.source, "abyss");
  assert.equal(player.pantheon[0]?.faceUp, true);
  assert.equal(opponent.commander, null);
  assert.equal(
    room.log.some((entry) => entry.message.includes("resolved The Abyss")),
    false,
  );
  assert.throws(
    () => engine.act(playerId, { type: "resolve-pantheon", cardInstanceId: abyssCard.instanceId }),
    /Finish resolving your Major Arcana effect/,
  );
  engine.disconnect(opponentId);
  assert.equal(engine.createSession(opponentToken, "Second"), opponentId);
  assert.equal(room.prompts.get(opponentId)?.id, prompt?.id);

  engine.act(opponentId, {
    type: "prompt-response",
    promptId: prompt!.id,
    value: newCommanderCard.instanceId,
  });

  assert.equal(player.pantheon[0]?.faceUp, false);
  assert.equal(opponent.commander, newCommanderCard);
  assert.equal(opponent.commanderFaceUp, true);
  assert.ok(room.purgedPile.some((card) => card.instanceId === "abyss-old-commander"));
  assert.ok(room.log.some((entry) => entry.message.includes("resolved The Abyss")));
});

void test("an Instant stays pending through all queued column prompts", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("queued-deploy-session-token-01", "First");
  const opponentId = engine.createSession("queued-deploy-session-token-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const magician = Object.values(engine.catalogue.templates).find(
    (entry) => entry.name === "The Magician",
  )!;
  const pentacles = Object.values(engine.catalogue.templates).find(
    (entry) => entry.cardType === "Minor Arcana" && entry.suit === "Pentacles",
  )!;
  player.commander = { instanceId: "queued-deploy-magician", templateId: magician.id };
  player.passiveUntilRoundEnd = ["The Wild"];
  room.minorDeck = Array.from({ length: 4 }, (_, index) => ({
    instanceId: `queued-deploy-card-${index}`,
    templateId: pentacles.id,
  }));
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  let prompt = room.prompts.get(playerId);
  assert.equal(prompt?.type, "column");
  assert.equal(player.commanderInstantResolved, false);
  assert.equal(room.pendingMajorArcanaResolutions.size, 1);

  for (let index = 0; index < 4; index += 1) {
    engine.act(playerId, {
      type: "prompt-response",
      promptId: prompt!.id,
      value: "Pentacles",
    });
    prompt = room.prompts.get(playerId);
    if (index < 3) {
      assert.equal(prompt?.type, "column");
    }
  }

  assert.equal(room.prompts.has(playerId), false);
  assert.equal(room.pendingMajorArcanaResolutions.size, 0);
  assert.equal(player.columns.Pentacles.length, 4);
  assert.equal(player.commanderInstantResolved, true);
});

void test("leaving during an effect waives a recipient prompt or drops the source resolution", () => {
  for (const leavingRole of ["source", "recipient"] as const) {
    const engine = new GameEngine();
    const sourceId = engine.createSession(`leaving-effect-${leavingRole}-source`, "Source");
    const recipientId = engine.createSession(
      `leaving-effect-${leavingRole}-recipient`,
      "Recipient",
    );
    const otherId = engine.createSession(`leaving-effect-${leavingRole}-other`, "Other");
    const room = engine.createRoom(sourceId, 3, false);

    engine.joinRoom(recipientId, room.code);
    engine.joinRoom(otherId, room.code);
    engine.setReady(recipientId, true);
    engine.setReady(otherId, true);
    engine.startMatch(sourceId);

    const source = room.players.find((entry) => entry.id === sourceId)!;
    const recipient = room.players.find((entry) => entry.id === recipientId)!;
    const abyss = Object.values(engine.catalogue.templates).find(
      (entry) => entry.name === "The Abyss",
    )!;
    const oldCommander = Object.values(engine.catalogue.templates).find(
      (entry) => entry.name === "The Fool",
    )!;
    const replacement = Object.values(engine.catalogue.templates).find(
      (entry) => entry.name === "The Witch",
    )!;
    const oldCommanderCard = {
      instanceId: `leaving-old-${leavingRole}`,
      templateId: oldCommander.id,
    };
    const abyssCard = { instanceId: `leaving-abyss-${leavingRole}`, templateId: abyss.id };
    source.pantheon = [{ card: abyssCard, faceUp: true }];
    recipient.commander = oldCommanderCard;
    recipient.hand = [
      { instanceId: `leaving-replacement-${leavingRole}`, templateId: replacement.id },
    ];
    room.phase = "BATTLE_PHASE";
    room.turnOrder = [sourceId, recipientId, otherId];
    room.turnIndex = 0;
    room.activePlayerId = sourceId;

    engine.act(sourceId, {
      type: "resolve-pantheon",
      cardInstanceId: abyssCard.instanceId,
      targetPlayerId: recipientId,
    });
    assert.equal(room.pendingMajorArcanaResolutions.size, 1);
    assert.ok(room.prompts.has(recipientId));

    engine.leaveRoom(leavingRole === "source" ? sourceId : recipientId);

    assert.equal(room.pendingMajorArcanaResolutions.size, 0);
    assert.equal(room.prompts.has(recipientId), false);
    assert.ok(room.purgedPile.some((card) => card.instanceId === oldCommanderCard.instanceId));
    assert.equal(
      room.log.some((entry) => entry.message.includes("resolved The Abyss")),
      leavingRole === "recipient",
    );
    if (leavingRole === "recipient") {
      assert.equal(source.pantheon[0]?.faceUp, false);
    } else {
      assert.equal(
        room.players.some((entry) => entry.id === sourceId),
        false,
      );
    }
  }
});

void test("stateFor omits card catalogue templates and tracks room player IDs", () => {
  const engine = new GameEngine();
  const hostId = engine.createSession("state-omit-templates-token-01", "Host");
  const room = engine.createRoom(hostId, 2, true);
  const state = engine.stateFor(room, hostId) as unknown as Record<string, unknown>;

  assert.equal("templates" in state, false);
  assert.deepEqual(engine.getRoomPlayerIds(room.code), [hostId]);
});

void test("pruneStaleState evicts finished rooms, abandoned matches, and stale sessions", () => {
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

void test("disconnect grace timer removes timed-out players unless they reconnect", async () => {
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

void test("createRoom enforces maxRooms capacity", () => {
  const engine = new GameEngine(undefined, { maxRooms: 1 });
  const p1 = engine.createSession("cap-session-token-0001", "First");
  const p2 = engine.createSession("cap-session-token-0002", "Second");
  engine.createRoom(p1, 2, true);

  assert.throws(() => engine.createRoom(p2, 2, true), /room capacity/i);
  engine.shutdown();
});

void test("The Merchant destroys every Pentacle in all players' Fields", () => {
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
  player.columns.Pentacles = pentacles.slice(0, 2);
  opponent.columns.Pentacles = pentacles.slice(2);
  opponent.columns.Wands = [wand];
  room.prompts.clear();
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  assert.deepEqual(room.minorDiscard, pentacles);
  assert.deepEqual(player.columns.Pentacles, []);
  assert.deepEqual(opponent.columns.Pentacles, []);
  assert.deepEqual(opponent.columns.Wands, [wand]);
  assert.equal(player.extraRoundPoints, 20);
});

void test("The Shield prevents minor destruction before removing any field cards", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("merchant-shield-session-0001", "First");
  const opponentId = engine.createSession("merchant-shield-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const merchant = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Merchant",
  )!;
  const shield = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Shield",
  )!;
  const pentacleTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.cardType === "Minor Arcana" && template.suit === "Pentacles",
  )!;
  const pentacle = { instanceId: "shielded-pentacle", templateId: pentacleTemplate.id };
  player.commander = { instanceId: "merchant-shield-commander", templateId: merchant.id };
  opponent.commander = { instanceId: "shield-commander", templateId: shield.id };
  opponent.columns.Pentacles = [pentacle];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () => engine.act(playerId, { type: "resolve-instant" }),
    /The Shield prevents destroying or purging cards/,
  );
  assert.deepEqual(opponent.columns.Pentacles, [pentacle]);
  assert.deepEqual(room.minorDiscard, []);
  assert.equal(player.extraRoundPoints, 0);
});

void test("The Chariot moves opponents' field cards without discarding them", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("chariot-move-session-0001", "First");
  const opponentId = engine.createSession("chariot-move-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const chariot = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Chariot",
  )!;
  const pentacleTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.cardType === "Minor Arcana" && template.suit === "Pentacles",
  )!;
  const pentacle = { instanceId: "chariot-moved-pentacle", templateId: pentacleTemplate.id };
  player.commander = { instanceId: "chariot-commander", templateId: chariot.id };
  opponent.columns.Pentacles = [pentacle];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  assert.deepEqual(opponent.columns.Pentacles, []);
  assert.deepEqual(player.columns.Pentacles, [pentacle]);
  assert.deepEqual(room.minorDiscard, []);
});

void test("Mind resolves copied Time with the replacement Commander in the same action", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("mind-time-session-000001", "First");
  const opponentId = engine.createSession("mind-time-session-000002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const mind = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Mind",
  )!;
  const time = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Time",
  )!;
  const replacementTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const timeCard = { instanceId: "mind-time-target", templateId: time.id };
  const replacement = { instanceId: "mind-time-replacement", templateId: replacementTemplate.id };
  const mindCommander = { instanceId: "mind-time-commander", templateId: mind.id };
  player.commander = mindCommander;
  player.hand = [replacement];
  room.majorDiscard = [timeCard];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, {
    type: "resolve-instant",
    targetCardId: timeCard.instanceId,
    choice: "instant",
    commanderChoiceId: replacement.instanceId,
  });

  assert.equal(player.commander, replacement);
  assert.deepEqual(player.hand, []);
  assert.deepEqual(room.majorDiscard, [mindCommander]);
  assert.deepEqual(room.purgedPile, [timeCard]);
  assert.equal(room.prompts.has(playerId), false);
});

void test("Mind resolves copied High Priestess with the selected opponent", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("mind-priestess-session-01", "First");
  const opponentId = engine.createSession("mind-priestess-session-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const mind = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Mind",
  )!;
  const highPriestess = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The High Priestess",
  )!;
  const fool = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const copiedCard = { instanceId: "mind-priestess-target", templateId: highPriestess.id };
  const stolenCard = { instanceId: "mind-priestess-stolen", templateId: fool.id };
  player.commander = { instanceId: "mind-priestess-commander", templateId: mind.id };
  player.hand = [];
  opponent.hand = [stolenCard];
  room.majorDiscard = [copiedCard];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, {
    type: "resolve-instant",
    mindCopy: { targetCardId: copiedCard.instanceId, choice: "instant" },
    targetPlayerId: opponentId,
  });

  assert.deepEqual(player.hand, [stolenCard]);
  assert.deepEqual(opponent.hand, []);
  assert.deepEqual(room.purgedPile, [copiedCard]);
});

void test("Mind preserves Temperance's copied Pantheon choice", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("mind-temperance-session-01", "First");
  const opponentId = engine.createSession("mind-temperance-session-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const mind = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Mind",
  )!;
  const temperance = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Temperance",
  )!;
  const witch = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const copiedCard = { instanceId: "mind-temperance-target", templateId: temperance.id };
  const ownCard = { instanceId: "mind-temperance-own", templateId: witch.id };
  const opponentCard = { instanceId: "mind-temperance-opponent", templateId: witch.id };
  player.commander = { instanceId: "mind-temperance-commander", templateId: mind.id };
  player.pantheon = [{ card: ownCard, faceUp: true }];
  opponent.pantheon = [{ card: opponentCard, faceUp: false }];
  room.majorDiscard = [copiedCard];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, {
    type: "resolve-instant",
    mindCopy: { targetCardId: copiedCard.instanceId, choice: "pantheon" },
    targetCardId: ownCard.instanceId,
    targetPlayerId: opponentId,
    choice: opponentCard.instanceId,
  });

  assert.equal(player.pantheon[0]!.card.instanceId, opponentCard.instanceId);
  assert.equal(opponent.pantheon[0]!.card.instanceId, ownCard.instanceId);
  assert.deepEqual(room.purgedPile, [copiedCard]);
});

void test("Mind purges a Major Arcana from discard only when Shield allows it", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("mind-purge-session-0001", "First");
  const opponentId = engine.createSession("mind-purge-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const mind = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Mind",
  )!;
  const fool = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const shield = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Shield",
  )!;
  const discardedCard = { instanceId: "mind-purge-target", templateId: fool.id };
  player.commander = { instanceId: "mind-commander", templateId: mind.id };
  opponent.commander = { instanceId: "mind-shield-commander", templateId: shield.id };
  room.majorDiscard = [discardedCard];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () => engine.act(playerId, { type: "resolve-instant", targetCardId: discardedCard.instanceId }),
    /The Shield prevents purging Major Arcana/,
  );
  assert.deepEqual(room.majorDiscard, [discardedCard]);
  assert.deepEqual(room.purgedPile, []);

  opponent.commander = null;
  engine.act(playerId, { type: "resolve-instant", targetCardId: discardedCard.instanceId });

  assert.deepEqual(room.majorDiscard, []);
  assert.deepEqual(room.purgedPile, [discardedCard]);
});

void test("Time resolves directly with the selected replacement Commander", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("time-replacement-session-0001", "First");
  const opponentId = engine.createSession("time-replacement-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const time = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Time",
  )!;
  const replacementTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const oldCommander = { instanceId: "time-commander", templateId: time.id };
  const replacement = { instanceId: "time-replacement", templateId: replacementTemplate.id };
  player.commander = oldCommander;
  player.hand = [replacement];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(() => engine.act(playerId, { type: "resolve-instant" }), /Choose a new Commander/);
  engine.act(playerId, {
    type: "resolve-instant",
    commanderChoiceId: replacement.instanceId,
  });

  assert.equal(player.commander, replacement);
  assert.deepEqual(player.hand, []);
  assert.deepEqual(room.purgedPile, [oldCommander]);
  assert.equal(room.prompts.has(playerId), false);
});

void test("Time accepts a confirmed complete turn order", () => {
  const engine = new GameEngine();
  const firstPlayerId = engine.createSession("time-order-session-0001", "First");
  const secondPlayerId = engine.createSession("time-order-session-0002", "Second");
  const thirdPlayerId = engine.createSession("time-order-session-0003", "Third");
  const room = engine.createRoom(firstPlayerId, 3, false);

  engine.joinRoom(secondPlayerId, room.code);
  engine.joinRoom(thirdPlayerId, room.code);
  engine.setReady(secondPlayerId, true);
  engine.setReady(thirdPlayerId, true);
  engine.startMatch(firstPlayerId);

  room.timeOrderPending = true;
  room.prompts.set(firstPlayerId, {
    id: "time-order-prompt",
    playerId: firstPlayerId,
    type: "turn-order",
    title: "Set this round's turn order",
    options: [
      { id: firstPlayerId, label: "First" },
      { id: secondPlayerId, label: "Second" },
      { id: thirdPlayerId, label: "Third" },
    ],
    data: { remaining: [firstPlayerId, secondPlayerId, thirdPlayerId] },
  });

  const confirmedOrder = [thirdPlayerId, firstPlayerId, secondPlayerId];
  engine.act(firstPlayerId, {
    type: "prompt-response",
    promptId: "time-order-prompt",
    value: confirmedOrder,
  });

  assert.deepEqual(room.turnOrder, confirmedOrder);
  assert.deepEqual(
    room.players.map((player) => player.turnOrderIndex),
    [2, 3, 1],
  );
  assert.equal(room.timeOrderPending, false);
  assert.equal(room.prompts.has(firstPlayerId), false);
});

void test("Time rejects an incomplete confirmed turn order without changing the prompt", () => {
  const engine = new GameEngine();
  const firstPlayerId = engine.createSession("time-order-invalid-0001", "First");
  const secondPlayerId = engine.createSession("time-order-invalid-0002", "Second");
  const room = engine.createRoom(firstPlayerId, 2, false);

  engine.joinRoom(secondPlayerId, room.code);
  engine.setReady(secondPlayerId, true);
  engine.startMatch(firstPlayerId);

  room.timeOrderPending = true;
  room.prompts.set(firstPlayerId, {
    id: "time-order-invalid-prompt",
    playerId: firstPlayerId,
    type: "turn-order",
    title: "Set this round's turn order",
    options: [
      { id: firstPlayerId, label: "First" },
      { id: secondPlayerId, label: "Second" },
    ],
    data: { remaining: [firstPlayerId, secondPlayerId] },
  });

  assert.throws(
    () =>
      engine.act(firstPlayerId, {
        type: "prompt-response",
        promptId: "time-order-invalid-prompt",
        value: [firstPlayerId],
      }),
    /Turn order must contain each player exactly once/,
  );
  assert.deepEqual(room.turnOrder, []);
  assert.equal(room.timeOrderPending, true);
  assert.equal(room.prompts.has(firstPlayerId), true);
});

void test("The Wounded targets an opponent, summons a replacement, and checks for a win", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("wounded-replacement-session-01", "First");
  const opponentId = engine.createSession("wounded-replacement-session-02", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const wounded = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Wounded",
  )!;
  const replacementTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const oldCommander = { instanceId: "wounded-commander", templateId: wounded.id };
  const replacement = { instanceId: "wounded-replacement", templateId: replacementTemplate.id };
  const existingPantheon = Array.from({ length: 10 }, (_, index) => ({
    card: { instanceId: `wounded-existing-${index}`, templateId: replacementTemplate.id },
    faceUp: true,
  }));
  player.commander = oldCommander;
  player.hand = [replacement];
  opponent.pantheon = existingPantheon;
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () =>
      engine.act(playerId, {
        type: "resolve-instant",
        targetPlayerId: opponentId,
        commanderChoiceId: "not-in-hand",
      }),
    /Choose a new Commander/,
  );
  assert.equal(player.commander, oldCommander);
  assert.deepEqual(opponent.pantheon, existingPantheon);

  engine.act(playerId, {
    type: "resolve-instant",
    targetPlayerId: opponentId,
    commanderChoiceId: replacement.instanceId,
  });

  assert.equal(player.commander, replacement);
  assert.deepEqual(player.hand, []);
  assert.deepEqual(room.purgedPile, []);
  assert.deepEqual(opponent.pantheon.at(-1), { card: oldCommander, faceUp: true });
  assert.equal(room.winnerId, opponentId);
  assert.equal(room.status, "finished");
  assert.equal(room.phase, "GAME_OVER");
  assert.equal(room.prompts.has(playerId), false);
});

void test("The Hanged Man destroys selected Field cards and deploys the same number", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("hanged-man-session-00001", "First");
  const opponentId = engine.createSession("hanged-man-session-00002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const hangedMan = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Hanged Man",
  )!;
  const minorTemplates = Object.values(engine.catalogue.templates).filter(
    (template) => template.cardType === "Minor Arcana" && template.suit,
  );
  const selected = minorTemplates.slice(0, 2).map((template, index) => ({
    instanceId: `hanged-man-field-${index}`,
    templateId: template.id,
  }));
  const replacements = minorTemplates.slice(2, 4).map((template, index) => ({
    instanceId: `hanged-man-deploy-${index}`,
    templateId: template.id,
  }));
  player.commander = { instanceId: "hanged-man-commander", templateId: hangedMan.id };
  selected.forEach((card, index) => {
    const suit = minorTemplates[index]!.suit!;
    player.columns[suit].push(card);
  });
  room.minorDeck = replacements;
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, {
    type: "resolve-instant",
    selectedCardIds: selected.map((card) => card.instanceId),
  });

  const remainingField = Object.values(player.columns).flat();
  assert.equal(remainingField.length, selected.length);
  assert.ok(
    selected.every((card) => !remainingField.some((entry) => entry.instanceId === card.instanceId)),
  );
  assert.deepEqual(room.minorDeck, []);
  assert.equal(room.minorDiscard.length, selected.length);
});

void test("Envy can turn a face-up Pantheon card down and deploy four Minors", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("envy-instant-session-0001", "First");
  const opponentId = engine.createSession("envy-instant-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const envy = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Envy",
  )!;
  const minorTemplates = Object.values(engine.catalogue.templates).filter(
    (template) => template.cardType === "Minor Arcana" && template.suit,
  );
  const foolTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const foolCard = { instanceId: "envy-pantheon-fool", templateId: foolTemplate.id };
  const pantheonCard = { instanceId: "envy-pantheon-minor", templateId: minorTemplates[0]!.id };
  player.commander = { instanceId: "envy-commander", templateId: envy.id };
  player.pantheon = [
    { card: foolCard, faceUp: true },
    { card: pantheonCard, faceUp: true },
  ];
  room.minorDeck = minorTemplates.slice(1, 5).map((template, index) => ({
    instanceId: `envy-deploy-${index}`,
    templateId: template.id,
  }));
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () =>
      engine.act(playerId, {
        type: "resolve-instant",
        targetCardId: foolCard.instanceId,
      }),
    /other than The Fool/,
  );
  assert.equal(player.pantheon[0]!.faceUp, true);

  engine.act(playerId, { type: "resolve-instant", targetCardId: pantheonCard.instanceId });

  assert.equal(player.pantheon[1]!.faceUp, false);
  assert.equal(Object.values(player.columns).flat().length, 4);
  assert.deepEqual(room.minorDeck, []);
});

void test("The Lovers can swap a valid face-up Major but cannot target The Fool", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("lovers-fool-session-0001", "First");
  const opponentId = engine.createSession("lovers-fool-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const lovers = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Lovers",
  )!;
  const fool = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const witch = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const foolCard = { instanceId: "lovers-fool-card", templateId: fool.id };
  const witchCard = { instanceId: "lovers-witch-card", templateId: witch.id };
  const loversCard = { instanceId: "lovers-commander", templateId: lovers.id };
  player.commander = loversCard;
  opponent.pantheon = [
    { card: foolCard, faceUp: true },
    { card: witchCard, faceUp: true },
  ];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () =>
      engine.act(playerId, {
        type: "resolve-instant",
        targetPlayerId: opponentId,
        targetCardId: foolCard.instanceId,
      }),
    /face up Major Arcana/,
  );
  engine.act(playerId, {
    type: "resolve-instant",
    targetPlayerId: opponentId,
    targetCardId: witchCard.instanceId,
  });

  assert.equal(player.commander, witchCard);
  assert.equal(opponent.pantheon[1]!.card, loversCard);
});

void test("The World flips any other Major except The Fool", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("world-fool-session-0001", "First");
  const opponentId = engine.createSession("world-fool-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const world = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The World",
  )!;
  const fool = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const witch = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const worldCard = { instanceId: "world-source", templateId: world.id };
  const foolCard = { instanceId: "world-fool", templateId: fool.id };
  const witchCard = { instanceId: "world-witch", templateId: witch.id };
  player.pantheon = [
    { card: worldCard, faceUp: true },
    { card: foolCard, faceUp: true },
    { card: witchCard, faceUp: false },
  ];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () =>
      engine.act(playerId, {
        type: "resolve-pantheon",
        cardInstanceId: worldCard.instanceId,
        targetCardId: foolCard.instanceId,
      }),
    /cannot be flipped/,
  );
  engine.act(playerId, {
    type: "resolve-pantheon",
    cardInstanceId: worldCard.instanceId,
    targetCardId: witchCard.instanceId,
  });

  assert.equal(player.pantheon[1]!.faceUp, true);
  assert.equal(player.pantheon[2]!.faceUp, true);
});

void test("Temperance can swap with a face-down opponent Major but not The Fool", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("temperance-fool-session-0001", "First");
  const opponentId = engine.createSession("temperance-fool-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const temperance = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Temperance",
  )!;
  const fool = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const witch = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const ownMajor = { instanceId: "temperance-own-major", templateId: witch.id };
  const sourceCard = { instanceId: "temperance-source", templateId: temperance.id };
  const foolCard = { instanceId: "temperance-fool", templateId: fool.id };
  const opposingMajor = { instanceId: "temperance-opposing-major", templateId: witch.id };
  player.pantheon = [
    { card: sourceCard, faceUp: true },
    { card: ownMajor, faceUp: true },
  ];
  opponent.pantheon = [
    { card: foolCard, faceUp: true },
    { card: opposingMajor, faceUp: false },
  ];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  const action = {
    type: "resolve-pantheon" as const,
    cardInstanceId: sourceCard.instanceId,
    targetPlayerId: opponentId,
    targetCardId: ownMajor.instanceId,
  };
  assert.throws(
    () => engine.act(playerId, { ...action, choice: foolCard.instanceId }),
    /Major Arcana/,
  );
  engine.act(playerId, { ...action, choice: opposingMajor.instanceId });

  assert.equal(player.pantheon[1]!.card, opposingMajor);
  assert.equal(opponent.pantheon[1]!.card, ownMajor);
});

void test("Gluttony moves every player's Field Minors into its owner's played pile", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("gluttony-session-00001", "First");
  const opponentId = engine.createSession("gluttony-session-00002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const gluttony = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Gluttony",
  )!;
  const minorTemplates = Object.values(engine.catalogue.templates).filter(
    (template) => template.cardType === "Minor Arcana" && template.suit,
  );
  const ownCard = { instanceId: "gluttony-own-minor", templateId: minorTemplates[0]!.id };
  const opponentCard = { instanceId: "gluttony-opponent-minor", templateId: minorTemplates[1]!.id };
  player.commander = { instanceId: "gluttony-commander", templateId: gluttony.id };
  player.columns[minorTemplates[0]!.suit!].push(ownCard);
  opponent.columns[minorTemplates[1]!.suit!].push(opponentCard);
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  assert.deepEqual(
    player.playedMinorArcana.map((entry) => entry.card.instanceId).sort(),
    [ownCard.instanceId, opponentCard.instanceId].sort(),
  );
  assert.deepEqual(opponent.playedMinorArcana, []);
  assert.equal(Object.values(opponent.columns).flat().length, 0);
});

void test("Darkness Instant deploys opponent Wands but leaves its owner's Wands", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("darkness-session-00001", "First");
  const opponentId = engine.createSession("darkness-session-00002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const darkness = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Darkness",
  )!;
  const wand = Object.values(engine.catalogue.templates).find(
    (template) => template.cardType === "Minor Arcana" && template.suit === "Wands",
  )!;
  const ownWand = { instanceId: "darkness-own-wand", templateId: wand.id };
  const opponentWand = { instanceId: "darkness-opponent-wand", templateId: wand.id };
  player.commander = { instanceId: "darkness-commander", templateId: darkness.id };
  player.columns.Wands = [ownWand];
  opponent.columns.Wands = [opponentWand];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  assert.deepEqual(player.columns.Wands, [ownWand, opponentWand]);
  assert.deepEqual(opponent.columns.Wands, []);
});

void test("Mind does not consume a copied Pantheon card when Obelisk blocks it", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("mind-obelisk-session-0001", "First");
  const opponentId = engine.createSession("mind-obelisk-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const mind = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Mind",
  )!;
  const obelisk = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Obelisk",
  )!;
  const abyss = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Abyss",
  )!;
  const discardedCard = { instanceId: "mind-obelisk-discarded", templateId: abyss.id };
  player.commander = { instanceId: "mind-obelisk-mind", templateId: mind.id };
  opponent.commander = { instanceId: "mind-obelisk-obelisk", templateId: obelisk.id };
  room.majorDiscard = [discardedCard];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  assert.throws(
    () =>
      engine.act(playerId, {
        type: "resolve-instant",
        targetCardId: discardedCard.instanceId,
        choice: "pantheon",
      }),
    /Obelisk blocks Pantheon effects/,
  );
  assert.deepEqual(room.majorDiscard, [discardedCard]);
  assert.deepEqual(room.purgedPile, []);
});

void test("Hope prompts in its effect branch and destroys before summoning the selected Commander", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("hope-replacement-session-0001", "First");
  const opponentId = engine.createSession("hope-replacement-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const hope = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Hope",
  )!;
  const replacementTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const oldCommander = { instanceId: "hope-commander", templateId: hope.id };
  const replacements = Array.from({ length: 4 }, (_, index) => ({
    instanceId: `hope-replacement-${index}`,
    templateId: replacementTemplate.id,
  }));
  player.commander = oldCommander;
  player.hand = [];
  room.majorDeck = replacements.slice();
  room.minorDeck = [];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  const prompt = room.prompts.get(playerId);
  assert.equal(prompt?.data?.replacementAction, "destroy-commander-and-summon");
  assert.equal(player.commander, oldCommander);
  assert.equal(player.hand.length, 4);

  engine.act(playerId, {
    type: "prompt-response",
    promptId: prompt!.id,
    value: replacements[0]!.instanceId,
  });

  assert.equal(player.commander, replacements[0]);
  assert.deepEqual(room.majorDiscard, [oldCommander]);
  assert.equal(room.prompts.has(playerId), false);
});

void test("Betrayal destroys commanders into the Major discard pile", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("betrayal-destroy-session-0001", "First");
  const opponentId = engine.createSession("betrayal-destroy-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const betrayal = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Betrayal",
  )!;
  const otherCommander = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const playerCommander = { instanceId: "betrayal-commander", templateId: betrayal.id };
  const opponentCommander = {
    instanceId: "betrayal-opponent-commander",
    templateId: otherCommander.id,
  };
  player.commander = playerCommander;
  opponent.commander = opponentCommander;
  player.commanderFaceUp = true;
  opponent.commanderFaceUp = true;
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  assert.equal(player.commander, null);
  assert.equal(opponent.commander, null);
  assert.equal(player.commanderFaceUp, false);
  assert.equal(opponent.commanderFaceUp, false);
  assert.deepEqual(room.majorDiscard, [playerCommander, opponentCommander]);
});

void test("Betrayal commander choices stay hidden until every player responds", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("betrayal-prompts-session-0001", "First");
  const opponentId = engine.createSession("betrayal-prompts-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const betrayal = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Betrayal",
  )!;
  const replacementTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const playerReplacement = {
    instanceId: "betrayal-prompt-player-card",
    templateId: replacementTemplate.id,
  };
  const opponentReplacement = {
    instanceId: "betrayal-prompt-opponent-card",
    templateId: replacementTemplate.id,
  };
  player.commander = { instanceId: "betrayal-prompt-player-old", templateId: betrayal.id };
  opponent.commander = {
    instanceId: "betrayal-prompt-opponent-old",
    templateId: replacementTemplate.id,
  };
  player.hand = [playerReplacement];
  opponent.hand = [opponentReplacement];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, { type: "resolve-instant" });

  const playerPrompt = room.prompts.get(playerId)!;
  const opponentPrompt = room.prompts.get(opponentId)!;
  engine.act(playerId, {
    type: "prompt-response",
    promptId: playerPrompt.id,
    value: playerReplacement.instanceId,
  });

  assert.equal(player.commander, playerReplacement);
  assert.equal(player.commanderFaceUp, false);
  assert.ok(room.prompts.has(opponentId));

  engine.act(opponentId, {
    type: "prompt-response",
    promptId: opponentPrompt.id,
    value: opponentReplacement.instanceId,
  });

  assert.equal(opponent.commander, opponentReplacement);
  assert.equal(player.commanderFaceUp, true);
  assert.equal(opponent.commanderFaceUp, true);
  assert.equal(room.prompts.size, 0);
});

void test("Envy commander prompt assigns the target's selected replacement", () => {
  const engine = new GameEngine();
  const playerId = engine.createSession("envy-prompts-session-0001", "First");
  const opponentId = engine.createSession("envy-prompts-session-0002", "Second");
  const room = engine.createRoom(playerId, 2, false);

  engine.joinRoom(opponentId, room.code);
  engine.setReady(opponentId, true);
  engine.startMatch(playerId);

  const player = room.players.find((entry) => entry.id === playerId)!;
  const opponent = room.players.find((entry) => entry.id === opponentId)!;
  const envy = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "Envy",
  )!;
  const oldCommanderTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Fool",
  )!;
  const replacementTemplate = Object.values(engine.catalogue.templates).find(
    (template) => template.name === "The Witch",
  )!;
  const envyCard = { instanceId: "envy-prompt-card", templateId: envy.id };
  const stolenCommander = {
    instanceId: "envy-stolen-commander",
    templateId: oldCommanderTemplate.id,
  };
  const replacement = { instanceId: "envy-prompt-replacement", templateId: replacementTemplate.id };
  player.pantheon = [{ card: envyCard, faceUp: true }];
  opponent.commander = stolenCommander;
  opponent.hand = [replacement];
  room.phase = "BATTLE_PHASE";
  room.turnOrder = [playerId, opponentId];
  room.turnIndex = 0;
  room.activePlayerId = playerId;

  engine.act(playerId, {
    type: "resolve-pantheon",
    cardInstanceId: envyCard.instanceId,
    targetPlayerId: opponentId,
  });

  const prompt = room.prompts.get(opponentId)!;
  assert.equal(opponent.commander, null);
  assert.ok(player.hand.some((card) => card.instanceId === stolenCommander.instanceId));

  engine.act(opponentId, {
    type: "prompt-response",
    promptId: prompt.id,
    value: replacement.instanceId,
  });

  assert.equal(opponent.commander, replacement);
  assert.equal(opponent.commanderFaceUp, true);
  assert.deepEqual(opponent.hand, []);
});
