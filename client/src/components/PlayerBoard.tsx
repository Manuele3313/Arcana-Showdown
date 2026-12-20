import type { ReactNode } from "react";
import type { Suit } from "@arcana-showdown/shared";
import type { CardData, PlayerBoardProps, PlayerBoardZone } from "../types/board";

interface SingleCardSlotProps {
  card: CardData | null;
  zone: "destiny" | "commander";
  renderCard: PlayerBoardProps["renderCard"];
  renderAction?: PlayerBoardProps["renderZoneAction"];
}

export function SingleCardSlot({ card, zone, renderCard, renderAction }: SingleCardSlotProps) {
  return (
    <div className={`single-card-slot single-card-slot-${zone}`}>
      {card ? renderCard(card, zone, 0) : <span className="board-empty-card">No card</span>}
      {card && renderAction?.(zone, card, 0)}
    </div>
  );
}

interface CardStackProps {
  cards: CardData[];
  zone: PlayerBoardZone;
  renderCard: PlayerBoardProps["renderCard"];
  renderAction?: PlayerBoardProps["renderZoneAction"];
}

export function VerticalCardStack({ cards, zone, renderCard, renderAction }: CardStackProps) {
  return (
    <div className="vertical-card-stack">
      {cards.length ? (
        cards.map((card, index) => (
          <div
            className="vertical-card-stack-item"
            key={`${card.id}-${index}`}
            style={{
              zIndex: index + 1,
              marginTop: index === 0 ? 0 : `${cards.length <= 4 ? -50 : -55}%`,
            }}
          >
            {renderCard(card, zone, index)}
            {renderAction?.(zone, card, index)}
          </div>
        ))
      ) : (
        <span className="board-empty-card">No cards</span>
      )}
    </div>
  );
}

export function HorizontalCardStack({ cards, zone, renderCard, renderAction }: CardStackProps) {
  return (
    <div className="horizontal-card-stack">
      {cards.map((card, index) => (
        <div
          className="horizontal-card-stack-item"
          key={`${card.id}-${index}`}
          style={{
            zIndex: index + 1,
            marginRight: `${cards.length <= 6 ? -6 : cards.length <= 9 ? -9 : cards.length >= 9 ? -12 : -10}%`,
          }}
        >
          {renderCard(card, zone, index)}
          {renderAction?.(zone, card, index)}
        </div>
      ))}
    </div>
  );
}

const suitZones = [
  { suit: "Pentacles", zone: "pentacles" },
  { suit: "Cups", zone: "cups" },
  { suit: "Swords", zone: "swords" },
  { suit: "Wands", zone: "wands" },
] as const satisfies ReadonlyArray<{ suit: Suit; zone: PlayerBoardZone }>;

export function PlayerBoard({
  playerName,
  identityLabel,
  state,
  isLocal,
  isActive,
  playerColor,
  commanderDistortionActive = false,
  style,
  renderCard,
  renderZoneAction,
  renderFieldAction,
  onInspectPantheon,
  pantheonTarget,
}: PlayerBoardProps) {
  const suitCards = {
    Pentacles: state.pentacles,
    Cups: state.cups,
    Swords: state.swords,
    Wands: state.wands,
  };

  const zoneLabel = (zone: PlayerBoardZone) => {
    if (zone === "pantheon") {
      const count = state.pantheon.length;
      return pantheonTarget ? `Pantheon · ${count}/${pantheonTarget}` : `Pantheon · ${count}`;
    }
    if (zone === "playedMinorArcana") {
      return "Played Minor Arcana";
    }
    return zone;
  };

  const renderStack = (zone: PlayerBoardZone, cards: CardData[], stack: ReactNode) => (
    <section className={`player-board-zone player-board-zone-${zone}`} aria-label={zoneLabel(zone)}>
      {zone === "pantheon" && onInspectPantheon ? (
        <button
          type="button"
          className="player-board-zone-title pantheon-zone-title"
          onClick={onInspectPantheon}
        >
          {zoneLabel(zone)}
        </button>
      ) : (
        <h3 className="player-board-zone-title">{zoneLabel(zone)}</h3>
      )}
      {stack}
    </section>
  );

  return (
    <section
      className={`player-board player-color-${playerColor} ${isLocal ? "local-board" : "opponent-board"} ${isActive ? "player-board-active" : ""}`}
      style={style}
      aria-label={`${playerName}'s board`}
    >
      <header className="player-board-identity">
        <span className="player-board-avatar" aria-hidden="true">
          {playerName.slice(0, 1).toUpperCase()}
        </span>
        <span className="player-board-name">{playerName}</span>
        <span className="player-board-status">{identityLabel}</span>
      </header>

      <section className="player-board-zone player-board-zone-destiny" aria-label="Destiny">
        <SingleCardSlot
          card={state.destinyCard}
          zone="destiny"
          renderCard={renderCard}
          renderAction={renderZoneAction}
        />
      </section>

      <section className="player-board-score" aria-label={`Round score ${state.score}`}>
        <span>ROUND SCORE</span>
        <strong>{state.score}</strong>
      </section>

      {renderStack(
        "playedMinorArcana",
        state.playedMinorArcana,
        <HorizontalCardStack
          cards={state.playedMinorArcana}
          zone="playedMinorArcana"
          renderCard={renderCard}
          renderAction={renderZoneAction}
        />,
      )}

      {suitZones.map(({ suit, zone }) => (
        <section
          className={`player-board-zone player-board-zone-${zone}`}
          aria-label={`${suit} column`}
          key={suit}
        >
          <h3 className="player-board-zone-title suit-zone-title">
            <span>{suit}</span>
            <b>{state.fieldScores[suit]}</b>
          </h3>
          <VerticalCardStack
            cards={suitCards[suit]}
            zone={zone}
            renderCard={renderCard}
            renderAction={renderZoneAction}
          />
          {renderFieldAction?.(suit)}
        </section>
      ))}

      <section
        className={`player-board-zone player-board-zone-commander ${commanderDistortionActive ? "commander-distortion-active" : ""}`}
        aria-label="Commander"
      >
        <SingleCardSlot
          card={state.commander}
          zone="commander"
          renderCard={renderCard}
          renderAction={renderZoneAction}
        />
      </section>

      {renderStack(
        "pantheon",
        state.pantheon,
        <VerticalCardStack
          cards={state.pantheon}
          zone="pantheon"
          renderCard={renderCard}
          renderAction={renderZoneAction}
        />,
      )}
    </section>
  );
}
