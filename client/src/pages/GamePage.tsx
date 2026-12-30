import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { LogOut, Play, Sparkles, RefreshCw } from "lucide-react";
import {
  type CardInstance,
  type CardTemplate,
  type GameAction,
  type GameState,
  type MindCopySelection,
  // TODO: One of these types is superflous
  type Suit,
  SUITS,
} from "@arcana-showdown/shared";
import { CardSprite } from "../components/CardSprite";
import { FieldCardPreviewButton } from "../components/FieldCardPreviewButton";
import { PlayerBoard } from "../components/PlayerBoard";
import { spriteFor } from "../config/spritesheetConfig";
import type { CardData, PlayerBoardState, PlayerBoardZone } from "../types/board";

import type { ConnectionStatus } from "../App";
import type { GameSocket } from "../types/socket";

import { GameDialogs } from "../components/modals/GameDialogs";

import { WaitingRoom } from "../components/lobby/WaitingRoom";

import { GameSidebar } from "../components/GameSidebar";
import { GameTable } from "../components/GameTable";
import { GameControls } from "../components/GameControls";
import type {
  EffectSource,
  EffectTargetMode,
  PendingPantheonActivation,
  PendingTargetSelection,
  TargetResolution,
} from "../types/effects";

function effectTargetMode(
  cardName: string,
  effect: "instant" | "pantheon",
): EffectTargetMode | null {
  if (effect === "instant") {
    if (cardName === "Wheel Of Fortune") {
      return "suit";
    }
    if (cardName === "Time") {
      return "hand";
    }
    if (cardName === "The Wounded") {
      return "wounded";
    }
    if (cardName === "The Hierophant") {
      return "columns";
    }
    if (cardName === "The Lovers") {
      //TODO: Change this to pantheon
      return "lovers";
    }
    if (["The Assassin", "The High Priestess", "The Hermit"].includes(cardName)) {
      return "opponent";
    }
    if (cardName === "Envy") {
      return "own-pantheon";
    }
    if (cardName === "The Empress") {
      return "hand-multi";
    }
    if (cardName === "The Hanged Man") {
      return "own-field-multi";
    }
    if (cardName === "Mind" || cardName === "Temperance") {
      return "discard";
    }
  } else {
    if (cardName === "The World") {
      return "world";
    }
    if (cardName === "The Abyss" || cardName === "Envy") {
      return "opponent";
    }
    if (cardName === "Temperance") {
      return "pantheon-2-card-switch";
    }
    if (cardName === "Judgement") {
      return "discard";
    }
    if (cardName === "Wheel Of Fortune") {
      return "suit";
    }
  }
  return null;
}

interface GamePageProps {
  socket: GameSocket | null;
  playerId: string;
  nickname: string;
  connectionStatus: ConnectionStatus;
  error: string;
  state: GameState | null;
  templates: Record<string, CardTemplate>;
  onAction: (action: GameAction) => void;
  onError: (message: string) => void;
  onLeave: () => void;
  onRequestJoin: (roomCode: string) => void;
}

export function GamePage({
  socket,
  playerId,
  nickname,
  connectionStatus,
  error,
  state,
  templates,
  onAction,
  onError,
  onLeave,
  onRequestJoin,
}: GamePageProps) {
  const { code } = useParams();
  const navigate = useNavigate();
  const [selectedCommander, setSelectedCommander] = useState<string | null>(null);
  const [selectedTarget, setSelectedTarget] = useState("");
  const [selectedCard, setSelectedCard] = useState("");
  const [selectedOwnPantheon, setSelectedOwnPantheon] = useState<string | null>(null);
  const [selectedOpponentPantheon, setSelectedOpponentPantheon] = useState<string | null>(null);
  const [inspectOpponentPantheon, setInspectOpponentPantheon] = useState<string | null>(null);
  const [pendingPantheonActivation, setPendingPantheonActivation] =
    useState<PendingPantheonActivation | null>(null);
  const [pendingTargetSelection, setPendingTargetSelection] =
    useState<PendingTargetSelection | null>(null);
  const [selectionCardIds, setSelectionCardIds] = useState<string[]>([]);
  const [selectedSuit, setSelectedSuit] = useState<Suit>("Pentacles");
  const [selectedColumn] = useState<Suit>("Pentacles");
  const [selectedEffectChoice] = useState("instant");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [promptChoices, setPromptChoices] = useState<string[]>([]);
  const [fateSelectionOpen, setFateSelectionOpen] = useState(false);
  const [inspectPile, setInspectPile] = useState<"major" | "minor" | "purged" | null>(null);
  const [unresolvedModal, setUnresolvedModal] = useState(false);
  const [chatText, setChatText] = useState("");
  const [activeTab, setActiveTab] = useState<"log" | "chat">("log");
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const local = state?.localPlayer;
  const opponents = state?.players.filter((player) => player.id !== playerId) ?? [];
  const active = state?.activePlayerId === playerId;
  useEffect(() => {
    setSelectedCommander(null);
    setSelectedTarget("");
    setSelectedCard("");
    setSelectedOwnPantheon(null);
    setSelectedOpponentPantheon(null);
    setInspectOpponentPantheon(null);
    setPendingPantheonActivation(null);
    setPendingTargetSelection(null);
    setSelectionCardIds([]);
    setSelectedIds([]);
    setPromptChoices([]);
    setFateSelectionOpen(false);
  }, [state?.phase, state?.round, local?.preparationPhaseStep]);
  useEffect(() => {
    if (!active || local?.destinySide !== "FATE" || !local.hand.length) {
      setFateSelectionOpen(false);
    }
  }, [active, local?.destinySide, local?.hand.length]);
  useEffect(() => {
    if (activeTab !== "chat" || !chatMessagesRef.current) {
      return;
    }
    chatMessagesRef.current.scrollTop = chatMessagesRef.current.scrollHeight;
  }, [state?.chat.length, activeTab]);

  const normalizedCode = code?.toUpperCase() ?? "";
  if (!state || state.roomCode !== normalizedCode) {
    if (!nickname) {
      return (
        <main className="loading-page">
          <h2>Enter a nickname to join {normalizedCode || "this table"}</h2>
          <p className="error-boundary-copy">
            Choose a nickname in the lobby and you will be connected to the room automatically.
          </p>
          <div className="error-boundary-actions">
            <button type="button" className="button button-primary" onClick={() => navigate("/")}>
              Go to Lobby
            </button>
          </div>
        </main>
      );
    }
    if (error || connectionStatus === "disconnected") {
      return (
        <main className="loading-page">
          <h2>Unable to join {normalizedCode || "the table"}</h2>
          <p className="error-boundary-copy">{error || "Disconnected from the game server."}</p>
          <div className="error-boundary-actions">
            {normalizedCode && connectionStatus !== "disconnected" && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => onRequestJoin(normalizedCode)}
              >
                Retry
              </button>
            )}
            <button type="button" className="button button-secondary" onClick={onLeave}>
              Back to Lobby
            </button>
          </div>
        </main>
      );
    }
    return (
      <main className="loading-page">
        <progress aria-label="Rejoining the table" className="loading-spinner" />
        <h2>Rejoining the table…</h2>
        <button type="button" className="button button-secondary" onClick={onLeave}>
          Back to Lobby
        </button>
      </main>
    );
  }
  if (state.status === "waiting") {
    return (
      <main className="lobby-page">
        <WaitingRoom socket={socket} playerId={playerId} state={state} />
        <button className="text-button" onClick={onLeave}>
          <LogOut size={15} /> Leave room
        </button>
      </main>
    );
  }

  const canAct = state.phase === "BATTLE_PHASE" && active;
  const template = (card: CardInstance | null | undefined) =>
    card ? templates[card.templateId] : undefined;
  const emit = (action: GameAction) => onAction(action);
  const beginTargetSelection = (
    source: EffectSource,
    cardInstanceId: string,
    name: string,
    effect: string,
    modeOverride?: EffectTargetMode,
  ) => {
    const mode =
      modeOverride ??
      (source === "minor"
        ? null
        : source === "resolve-passive"
          ? "own-field-multi"
          : effectTargetMode(name, source));
    if (!mode) {
      return false;
    }
    setPendingTargetSelection({ source, mode, cardInstanceId, name, effect });
    setSelectionCardIds([]);
    setSelectedIds([]);
    return true;
  };
  const resolveTargetSelection = (selection: PendingTargetSelection, target: TargetResolution) => {
    const common = {
      ...target,
      targetPlayerId: target.targetPlayerId,
      targetCardId: target.targetCardId,
      targetColumn: target.targetColumn,
      targetSuit: target.targetSuit,
      choice: target.choice,
      commanderChoiceId: target.commanderChoiceId,
      selectedCardIds: target.selectedCardIds,
    };
    if (selection.mindCopy) {
      emit({
        type: "resolve-instant",
        ...common,
        cardInstanceId: selection.cardInstanceId,
        mindCopy: selection.mindCopy,
      });
    } else if (selection.source === "instant") {
      emit({
        type: "resolve-instant",
        cardInstanceId: target.cardInstanceId ?? selection.cardInstanceId,
        ...common,
      });
    } else if (selection.source === "pantheon") {
      emit({
        type: "resolve-pantheon",
        cardInstanceId: selection.cardInstanceId,
        ...common,
      });
    } else if (selection.source === "minor") {
      emit({
        type: "resolve-minor-arcana",
        cardInstanceId: selection.cardInstanceId,
        ...common,
      });
    } else {
      emit({ type: "resolve-passive", ability: "hanged-man", ...common });
    }
    setPendingTargetSelection(null);
    setSelectionCardIds([]);
    setSelectedIds([]);
  };
  const beginMindCopySelection = (mindCopy: MindCopySelection) => {
    if (!pendingTargetSelection || pendingTargetSelection.name !== "Mind") {
      return;
    }
    const copiedCard = state.majorDiscard.find((card) => card.instanceId === mindCopy.targetCardId);
    const copiedTemplate = template(copiedCard);
    const effect =
      mindCopy.choice === "instant"
        ? copiedTemplate?.instantEffect
        : copiedTemplate?.pantheonEffect;
    if (!copiedTemplate || !effect) {
      onError("That copied effect is no longer available.");
      return;
    }

    const selection = {
      ...pendingTargetSelection,
      name: copiedTemplate.name,
      effect,
      mindCopy,
    };
    const mode = effectTargetMode(copiedTemplate.name, mindCopy.choice);
    if (!mode) {
      // The effect is "automatic".
      // It does not require the player to choose.
      resolveTargetSelection(selection, {});
      return;
    }

    setPendingTargetSelection({ ...selection, mode });
    setSelectionCardIds([]);
    setSelectedIds([]);
  };
  const beginInstantResolution = () => {
    if (!local?.commander) {
      return;
    }
    const currentTemplate = template(local.commander);
    if (!currentTemplate) {
      return;
    }
    if (
      beginTargetSelection(
        "instant",
        local.commander.instanceId,
        currentTemplate.name,
        currentTemplate.instantEffect ?? "",
      )
    ) {
      return;
    }
    emit({
      type: "resolve-instant",
      targetPlayerId: selectedTarget || undefined,
      targetCardId: selectedCard || selectedCommander || undefined,
      targetSuit: selectedSuit,
      targetColumn: selectedColumn,
      choice: selectedEffectChoice,
      cardInstanceId: selectedCommander ?? undefined,
      selectedCardIds: selectedIds,
    });
  };
  const beginPantheonResolution = (cardInstanceId: string, name: string, effect: string) => {
    if (beginTargetSelection("pantheon", cardInstanceId, name, effect)) {
      return;
    }
    setPendingPantheonActivation({ cardInstanceId, name, effect });
  };
  const beginMinorArcanaResolution = (
    cardInstanceId: string,
    name: string,
    effect: string,
    mode?: EffectTargetMode,
  ) => {
    if (beginTargetSelection("minor", cardInstanceId, name, effect, mode)) {
      console.log(
        `Resolving Minor Arcana ${name} with id ${cardInstanceId} and effect ${effect} and rank 
${state.localPlayer.playedMinorArcana} and mode ${mode}`,
      );
      return;
    }
    emit({
      type: "resolve-minor-arcana",
      cardInstanceId,
      targetCardId: selectedCard || undefined,
      targetPlayerId: selectedTarget || undefined,
      targetColumn: selectedColumn,
      selectedCardIds: selectedIds,
    });
  };

  const getPileCards = (
    pile: "major" | "minor" | "purged" | null,
  ): Array<CardInstance & { template: CardTemplate }> => {
    if (!state) {
      return [];
    }
    if (pile === "major") {
      if (state.majorDiscardCards?.length) {
        return state.majorDiscardCards;
      }
      return (state.majorDiscard ?? [])
        .map((c) => ({ ...c, template: templates[c.templateId]! }))
        .filter((c) => Boolean(c.template));
    }
    if (pile === "minor") {
      if (state.minorDiscardCards?.length) {
        return state.minorDiscardCards;
      }
      return (state.minorDiscard ?? [])
        .map((c) => ({ ...c, template: templates[c.templateId]! }))
        .filter((c) => Boolean(c.template));
    }
    if (pile === "purged") {
      if (state.purgedCards?.length) {
        return state.purgedCards;
      }
      return (state.purgedPile ?? [])
        .map((c) => ({ ...c, template: templates[c.templateId]! }))
        .filter((c) => Boolean(c.template));
    }
    return [];
  };
  const selectedDiscard = getPileCards(inspectPile);

  const prompt = state.pendingPrompt;
  const fatePrompt =
    fateSelectionOpen && active && local?.destinySide === "FATE"
      ? { title: "Fate: choose a Commander" }
      : null;
  const replacementPrompt =
    prompt?.type === "commander" && prompt.data?.source === "commander-replacement" ? prompt : null;
  const screenSelectionMode =
    pendingTargetSelection?.mode === "wands-field" ||
    pendingTargetSelection?.mode === "move-field-card" ||
    pendingTargetSelection?.mode === "opponents-field-multi" ||
    pendingTargetSelection?.mode === "columns";
  const submitPrompt = (value: string | string[]) =>
    prompt && emit({ type: "prompt-response", promptId: prompt.id, value });
  const toggleSelected = (id: string) =>
    setSelectedIds((current) => (current.includes(id) ? [] : [id]));
  const unresolvedEffects =
    (!!local?.commander &&
      !!templates[local.commander.templateId]?.instantEffect &&
      !local.commanderInstantResolved) ||
    //TODO: Why passive for Minor Arcana?
    !!local?.playedMinorArcana.some(
      (entry) => !entry.effectResolved && !!templates[entry.card.templateId]?.passiveEffect,
    );
  const obeliskBlocksPassives =
    state?.players.some((player) => {
      const commanderTemplateId = player.commander?.templateId;
      return (
        commanderTemplateId !== undefined && templates[commanderTemplateId]?.name === "The Obelisk"
      );
    }) ?? false;
  const playerHasCardPassive = (cardName: string): boolean => {
    const pantheonCard = local?.pantheon.find(
      (pantheonCard) => templates[pantheonCard.card.templateId]?.name === cardName,
    );
    if (!pantheonCard) {
      return false;
    }
    return pantheonCard && pantheonCard.faceUp === true && !obeliskBlocksPassives;
  };
  const temporaryTwoColumns =
    local?.passiveUntilRoundEnd.some((effect) =>
      /two Minor Arcana columns|play 2 Minor Arcana columns/i.test(effect),
    ) ?? false;
  const theHierophantAllowsTwoColumns =
    !!local?.pantheon.some(
      (entry) => entry.faceUp && templates[entry.card.templateId]?.name === "The Hierophant",
    ) && !obeliskBlocksPassives;
  const maxColumns = temporaryTwoColumns || theHierophantAllowsTwoColumns ? 2 : 1;
  const playerCount = Math.min(4, Math.max(2, state.players.length));
  const opponentGridAreas =
    playerCount === 4
      ? ["1 / 1", "1 / 2", "3 / 2"]
      : playerCount === 3
        ? ["1 / 1", "1 / 2"]
        : ["1 / 1"];
  const localGridArea = playerCount === 4 ? "3 / 1" : playerCount === 3 ? "3 / 1 / 4 / 3" : "3 / 1";
  const cardInstances = new Map<string, CardInstance>();
  const hiddenCardIds = new Set<string>();
  const pantheonFaceUp = new Map<string, boolean>();
  const unresolvedMinorEffectIds = new Set<string>();
  const unresolvedCommanderEffectIds = new Set<string>();
  const toBoardCard = (card: CardInstance, id = card.instanceId): CardData => {
    cardInstances.set(id, card);
    const cardTemplate = templates[card.templateId];
    return {
      id,
      name: cardTemplate?.name ?? "Unknown Arcana",
      imageUrl: cardTemplate ? (spriteFor(cardTemplate)?.url ?? "") : "",
      suit: cardTemplate?.suit ?? "",
    };
  };
  // TODO: change the name of "player"
  const boardStateFor = (
    player: GameState["players"][number] | GameState["localPlayer"],
  ): PlayerBoardState => {
    const fieldScore = (suit: Suit) => {
      const cards = player.columns[suit];
      const baseScore = cards.reduce(
        (sum, card) => sum + (templates[card.templateId]?.number ?? 0),
        0,
      );
      const kingCount = cards.filter((card) => templates[card.templateId]?.rank === "King").length;
      return baseScore * 2 ** kingCount;
    };
    const pantheon = player.pantheon.map((entry, index) => {
      const card = entry.card
        ? toBoardCard(entry.card)
        : {
            id: `hidden-pantheon-${player.id}-${index}`,
            name: "Hidden Arcana",
            imageUrl: "",
            suit: "",
          };
      if (!entry.faceUp) {
        hiddenCardIds.add(card.id);
      }
      pantheonFaceUp.set(card.id, entry.faceUp);
      return card;
    });
    const hasHiddenCommander = "hasCommander" in player && player.hasCommander && !player.commander;
    const commander = player.commander
      ? toBoardCard(player.commander)
      : hasHiddenCommander
        ? {
            id: `hidden-commander-${player.id}`,
            name: "Hidden Arcana",
            imageUrl: "",
            suit: "",
          }
        : null;
    if (commander?.id.startsWith("hidden-")) {
      hiddenCardIds.add(commander.id);
    }
    if (
      player.commander &&
      templates[player.commander.templateId]?.instantEffect &&
      !player.commanderInstantResolved
    ) {
      unresolvedCommanderEffectIds.add(commander!.id);
    }

    const destinyId = `destiny-${player.destinySide.toLowerCase()}`;
    const destinyTemplate = templates[destinyId];
    return {
      score: player.roundScore,
      destinyCard: {
        id: destinyId,
        name: destinyTemplate?.name ?? player.destinySide,
        imageUrl: destinyTemplate ? (spriteFor(destinyTemplate)?.url ?? "") : "",
        suit: "",
      },
      commander,
      playedMinorArcana: player.playedMinorArcana.map((entry) => {
        const card = toBoardCard(entry.card);
        if (!entry.effectResolved && templates[entry.card.templateId]?.passiveEffect) {
          unresolvedMinorEffectIds.add(card.id);
        }
        return card;
      }),
      pentacles: player.columns.Pentacles.map((card) => toBoardCard(card)),
      cups: player.columns.Cups.map((card) => toBoardCard(card)),
      swords: player.columns.Swords.map((card) => toBoardCard(card)),
      wands: player.columns.Wands.map((card) => toBoardCard(card)),
      pantheon,
      fieldScores: {
        Pentacles: fieldScore("Pentacles"),
        Cups: fieldScore("Cups"),
        Swords: fieldScore("Swords"),
        Wands: fieldScore("Wands"),
      },
    };
  };
  const localBoard = local ? boardStateFor(local) : null;
  const fieldSuitForCard = (
    player: GameState["players"][number] | GameState["localPlayer"],
    cardId: string,
  ) => SUITS.find((suit) => player.columns[suit].some((card) => card.instanceId === cardId));
  const renderBoardCard = (
    card: CardData,
    zone: PlayerBoardZone,
    _index: number,
    boardPlayerId: string,
    isLocal: boolean,
  ) => {
    const instance = cardInstances.get(card.id);
    const cardTemplate = card.id.startsWith("destiny-")
      ? templates[card.id]
      : instance
        ? templates[instance.templateId]
        : undefined;
    const faceDown = hiddenCardIds.has(card.id);
    if (zone === "destiny") {
      return <CardSprite template={cardTemplate} faceDown={faceDown} compact />;
    }
    if (zone === "commander") {
      return (
        <CardSprite
          template={cardTemplate}
          faceDown={faceDown}
          className={unresolvedCommanderEffectIds.has(card.id) ? "commander-effect-unresolved" : ""}
        />
      );
    }
    if (zone === "playedMinorArcana") {
      return (
        <CardSprite
          template={cardTemplate}
          compact
          label={card.name}
          className={unresolvedMinorEffectIds.has(card.id) ? "minor-effect-unresolved" : ""}
        />
      );
    }
    if (zone === "pantheon") {
      const pantheonCard = isLocal ? local?.pantheon[_index] : undefined;
      const hasReadyPantheonEffect = !faceDown && !!cardTemplate?.pantheonEffect;
      const hasReadyPassiveEffect = !faceDown && !!cardTemplate?.passiveEffect;
      // If it's face down, no effects can be ready
      if (pantheonCard?.faceUp === false) {
        return <CardSprite faceDown />;
      }
      if (hasReadyPantheonEffect) {
        const onClick = faceDown
          ? undefined
          : () => {
              if (isLocal && instance) {
                setSelectedCard(instance.instanceId);
                setSelectedOwnPantheon(instance.instanceId);
                if (
                  pantheonCard?.faceUp &&
                  cardTemplate?.pantheonEffect &&
                  canAct &&
                  !obeliskBlocksPassives
                ) {
                  beginPantheonResolution(
                    instance.instanceId,
                    cardTemplate.name,
                    cardTemplate.pantheonEffect,
                  );
                }
              } else if (instance) {
                setSelectedCard(instance.instanceId);
                setSelectedOpponentPantheon(instance.instanceId);
                toggleSelected(instance.instanceId);
              }
            };
        return (
          <CardSprite
            template={cardTemplate}
            faceDown={faceDown}
            onClick={onClick}
            className={
              hasReadyPantheonEffect && !obeliskBlocksPassives ? "pantheon-effect-ready" : ""
            }
          />
        );
      } else if (hasReadyPassiveEffect) {
        return (
          <CardSprite
            template={cardTemplate}
            faceDown={faceDown}
            className={
              hasReadyPassiveEffect && !obeliskBlocksPassives ? "passive-effect-ready" : ""
            }
          />
        );
      }
    }
    if (!instance) {
      return <CardSprite faceDown />;
    }

    const suitByZone = {
      pentacles: "Pentacles",
      cups: "Cups",
      swords: "Swords",
      wands: "Wands",
    } as const;
    return (
      <FieldCardPreviewButton
        card={instance}
        template={cardTemplate}
        selectedForEffect={selectedIds.includes(instance.instanceId)}
        onClick={() => {
          if (pendingTargetSelection?.mode === "wands-field" && isLocal) {
            setSelectedIds([instance.instanceId]);
            resolveTargetSelection(pendingTargetSelection, {
              targetCardId: instance.instanceId,
            });
            return;
          }
          if (pendingTargetSelection?.mode === "move-field-card" && isLocal) {
            setSelectedIds([instance.instanceId]);
            setPendingTargetSelection({
              ...pendingTargetSelection,
              selectedCardId: instance.instanceId,
            });
            return;
          }
          if (pendingTargetSelection?.mode === "opponents-field-multi") {
            if (isLocal) {
              onError("Select Minor Arcana from the Field of the opponents.");
              return;
            }
            setSelectedIds((current) =>
              current.includes(instance.instanceId)
                ? current.filter((id) => id !== instance.instanceId)
                : current.length < 2
                  ? [...current, instance.instanceId]
                  : current,
            );
            return;
          }
          if (isLocal) {
            toggleSelected(instance.instanceId);
          } else {
            setSelectedTarget(boardPlayerId);
          }
          if (zone in suitByZone) {
            setSelectedSuit(suitByZone[zone as keyof typeof suitByZone]);
          }
        }}
      />
    );
  };
  const localRenderCard = (card: CardData, zone: PlayerBoardZone, index: number) =>
    renderBoardCard(card, zone, index, playerId, true);
  const localRenderZoneAction = (zone: PlayerBoardZone, _card: CardData, _index: number) => {
    if (!local || !canAct) {
      return null;
    }
    if (zone === "destiny" && local.destinySide === "FATE" && local.hand.length > 0) {
      return (
        <button
          className="button button-small button-outline"
          onClick={() => {
            setPromptChoices([]);
            setFateSelectionOpen(true);
          }}
        >
          <RefreshCw size={12} />
          Resolve Fate
        </button>
      );
    }
    if (
      zone === "commander" &&
      local.commander &&
      templates[local.commander.templateId]?.instantEffect &&
      !local.commanderInstantResolved
    ) {
      return (
        <button
          className="button button-small button-outline resolve-instant-button"
          onClick={beginInstantResolution}
        >
          <Sparkles size={13} /> Resolve Instant
        </button>
      );
    }
    return null;
  };
  const localRenderFieldAction = (suit: Suit) => {
    if (pendingTargetSelection) {
      if (pendingTargetSelection.mode !== "move-field-card") {
        return null;
      }
      const selectedId = pendingTargetSelection.selectedCardId;
      const sourceSuit = selectedId && local ? fieldSuitForCard(local, selectedId) : undefined;
      if (!selectedId || sourceSuit === suit) {
        return null;
      }
      return (
        <button
          type="button"
          className="effect-column-target"
          onClick={() =>
            resolveTargetSelection(pendingTargetSelection, {
              targetCardId: selectedId,
              targetColumn: suit,
            })
          }
        >
          Move here
        </button>
      );
    }
    // The Emperor prevents the Wands Column from being played
    // The Wounded prevents the Swords and Pentacles Column from being played
    const blocked =
      (playerHasCardPassive("The Emperor") && suit === "Wands") ||
      (playerHasCardPassive("The Wounded") && (suit === "Swords" || suit === "Pentacles")) ||
      (state.devilChosenColumn !== null && state.devilChosenColumn !== suit);

    const cards = local?.columns[suit] ?? [];

    return canAct && cards.length > 0 ? (
      <button
        className={`play-column-button ${blocked ? "blocked" : ""}`}
        disabled={(local?.columnsPlayed.length ?? 0) >= maxColumns}
        onClick={() => emit({ type: "play-column", suit })}
      >
        <Play size={12} /> Play Column
      </button>
    ) : null;
  };
  const effectFieldAction = (boardPlayerId: string, suit: Suit) => {
    const selection = pendingTargetSelection;
    if (!selection || selection.mode !== "columns") {
      return null;
    }
    if (selection.source !== "instant" || boardPlayerId === playerId) {
      return null;
    }
    return (
      <button
        type="button"
        className="effect-column-target"
        onClick={() =>
          resolveTargetSelection(selection, {
            targetPlayerId: boardPlayerId,
            targetColumn: suit,
          })
        }
      >
        Choose Column
      </button>
    );
  };
  const commanderHasDistortion = (commander: CardInstance | null, visible: boolean) =>
    !!commander && visible && !!templates[commander.templateId]?.distortionEffect;
  const playerColorIndex = (id: string): 1 | 2 | 3 | 4 => {
    const index = state.players.findIndex((player) => player.id === id);
    if (index <= 0) {
      return 1;
    }
    if (index === 1) {
      return 2;
    }
    if (index === 2) {
      return 3;
    }
    return 4;
  };
  const opponentBoard = (opponent: GameState["players"][number], index: number) => {
    const boardState = boardStateFor(opponent);
    const renderCard = (card: CardData, zone: PlayerBoardZone, index: number) =>
      renderBoardCard(card, zone, index, opponent.id, false);
    return (
      <div
        className="player-board-container"
        key={opponent.id}
        style={{ gridArea: opponentGridAreas[index] }}
      >
        <PlayerBoard
          playerName={opponent.nickname}
          identityLabel="Opponent"
          state={boardState}
          isLocal={false}
          isActive={opponent.id === state.activePlayerId}
          playerColor={playerColorIndex(opponent.id)}
          commanderDistortionActive={commanderHasDistortion(
            opponent.commander,
            opponent.commanderFaceUp,
          )}
          renderCard={renderCard}
          renderFieldAction={(suit) => effectFieldAction(opponent.id, suit)}
          onInspectPantheon={() => setInspectOpponentPantheon(opponent.id)}
          pantheonTarget={state.pantheonTarget}
        />
      </div>
    );
  };

  const hudStats = (
    <div className="hud-stats">
      <div className="hud-stat-pill" title="Major Arcana Deck">
        <span className="deck-stack major-stack">✦</span>
        <small>Major deck</small>
        <b>{state.majorDeckCount}</b>
      </div>
      <button
        type="button"
        className="hud-stat-pill hud-clickable discard-major-stat"
        onClick={() => setInspectPile("major")}
        title="Click to view all cards in Major Arcana Discard Pile"
      >
        <span className="pile-icon">▤</span>
        <small>Major discard</small>
        <b>{state.majorDiscard.length}</b>
      </button>
      <div className="hud-stat-pill" title="Minor Arcana Deck">
        <span className="deck-stack minor-stack">✧</span>
        <small>Minor deck</small>
        <b>{state.minorDeckCount}</b>
      </div>
      <button
        type="button"
        className="hud-stat-pill hud-clickable discard-minor-stat"
        onClick={() => setInspectPile("minor")}
        title="Click to view all cards in Minor Arcana Discard Pile"
      >
        <span className="pile-icon">▤</span>
        <small>Minor discard</small>
        <b>{state.minorDiscard.length}</b>
      </button>
      <button
        type="button"
        className="hud-stat-pill hud-clickable purged-stat"
        onClick={() => setInspectPile("purged")}
        title="Click to view all Purged cards"
      >
        <span className="pile-icon">⌑</span>
        <small>Purged</small>
        <b>{state.purgedPile.length}</b>
      </button>
    </div>
  );

  return (
    <main className="game-layout">
      <GameTable
        state={state}
        screenSelectionMode={screenSelectionMode}
        pendingTargetSelection={pendingTargetSelection}
        selectedIds={selectedIds}
        resolveTargetSelection={resolveTargetSelection}
        playerCount={playerCount}
        opponentBoards={opponents.map(opponentBoard)}
        localBoard={localBoard}
        local={local}
        active={active}
        playerColorIndex={playerColorIndex}
        commanderHasDistortion={commanderHasDistortion}
        localGridArea={localGridArea}
        localRenderCard={localRenderCard}
        localRenderZoneAction={localRenderZoneAction}
        localRenderFieldAction={localRenderFieldAction}
        onInspectPantheon={() => setInspectOpponentPantheon(playerId)}
      />

      <GameSidebar
        state={state}
        playerId={playerId}
        socket={socket}
        playerColorIndex={playerColorIndex}
        activeTab={activeTab}
        onActiveTabChange={setActiveTab}
        chatMessagesRef={chatMessagesRef}
        chatText={chatText}
        onChatTextChange={setChatText}
      />

      <GameControls
        state={state}
        local={local}
        templates={templates}
        canAct={canAct}
        unresolvedEffects={unresolvedEffects}
        onLeave={onLeave}
        template={template}
        fatePrompt={fatePrompt}
        replacementPrompt={replacementPrompt}
        promptChoices={promptChoices}
        setPromptChoices={setPromptChoices}
        selectedCommander={selectedCommander}
        setSelectedCommander={setSelectedCommander}
        setFateSelectionOpen={setFateSelectionOpen}
        toggleSelected={toggleSelected}
        beginMinorArcanaResolution={beginMinorArcanaResolution}
        beginTargetSelection={beginTargetSelection}
        obeliskBlocksPassives={obeliskBlocksPassives}
        emit={emit}
        submitPrompt={submitPrompt}
        onUnresolvedEffects={() => setUnresolvedModal(true)}
        hudStats={hudStats}
      />

      <GameDialogs
        state={state}
        local={local}
        templates={templates}
        prompt={prompt}
        fatePrompt={fatePrompt}
        replacementPrompt={replacementPrompt}
        template={template}
        promptChoices={promptChoices}
        setPromptChoices={setPromptChoices}
        submitPrompt={submitPrompt}
        inspectPile={inspectPile}
        setInspectPile={setInspectPile}
        selectedDiscard={selectedDiscard}
        selectedCard={selectedCard}
        setSelectedCard={setSelectedCard}
        toggleSelected={toggleSelected}
        inspectOpponentPantheon={inspectOpponentPantheon}
        setInspectOpponentPantheon={setInspectOpponentPantheon}
        opponents={opponents}
        playerColorIndex={playerColorIndex}
        resolveTargetSelection={resolveTargetSelection}
        beginMindCopySelection={beginMindCopySelection}
        pendingTargetSelection={pendingTargetSelection}
        screenSelectionMode={screenSelectionMode}
        setPendingTargetSelection={setPendingTargetSelection}
        selectionCardIds={selectionCardIds}
        setSelectionCardIds={setSelectionCardIds}
        pendingPantheonActivation={pendingPantheonActivation}
        setPendingPantheonActivation={setPendingPantheonActivation}
        emit={emit}
        selectedTarget={selectedTarget}
        selectedOwnPantheon={selectedOwnPantheon}
        selectedOpponentPantheon={selectedOpponentPantheon}
        selectedCommander={selectedCommander}
        selectedEffectChoice={selectedEffectChoice}
        selectedSuit={selectedSuit}
        selectedColumn={selectedColumn}
        selectedIds={selectedIds}
        unresolvedModal={unresolvedModal}
        setUnresolvedModal={setUnresolvedModal}
        onLeave={onLeave}
      />
      {state.pendingPrompt?.type === "column" && (
        <div className="sr-only">Choose the destination Column above.</div>
      )}
    </main>
  );
}
