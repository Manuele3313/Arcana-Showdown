import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "csv-parse/sync";
import { type CardInstance, type CardTemplate, type Suit, SUITS } from "@arcana-showdown/shared";

interface CsvRow {
  Name?: string;
  Number?: string;
  Instant_Effect?: string;
  Distortion_Effect?: string;
  Pantheon_effect?: string;
  Passive_effect?: string;
  Minor_Arcana_effect?: string;
  Destiny_Card_Effect?: string;
  Card_Type?: string;
  Minor_Arcana_Suit?: string;
}
// TODO: Name of CardCatalogue needs to be changed. Same as "Templates"
export interface CardCatalogue {
  templates: Record<string, CardTemplate>;
  majorTemplates: CardTemplate[];
  minorTemplates: CardTemplate[];
  destinyTemplates: CardTemplate[];
  templateFor(instance: CardInstance): CardTemplate;
}

const clean = (value: string | undefined): string | null => {
  const result = value?.trim();
  return result ? result : null;
};

export function loadCardsfromCSV(
  filePath = fileURLToPath(new URL("./ArcanaShowdownCards.csv", import.meta.url)),
): CardCatalogue {
  const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const rows = parse(text, { columns: true, skip_empty_lines: true, trim: false }) as CsvRow[];
  const templates: Record<string, CardTemplate> = {};
  const majorTemplates: CardTemplate[] = [];
  const minorTemplates: CardTemplate[] = [];
  const destinyTemplates: CardTemplate[] = [];

  rows.forEach((row, index) => {
    const cardType = clean(row.Card_Type);
    if (!cardType) {
      return;
    }
    const name = clean(row.Name);
    const number = Number(clean(row.Number) ?? 0);
    if (cardType === "Major Arcana") {
      if (!name || index >= 44) {
        throw new Error(`Invalid Major Arcana CSV row ${index + 2}`);
      }
      const isClassic = index % 2 === 1;
      const template: CardTemplate = {
        id: `major-${index}`,
        name,
        number,
        cardType,
        isClassic,
        instantEffect: clean(row.Instant_Effect),
        distortionEffect: clean(row.Distortion_Effect),
        pantheonEffect: clean(row.Pantheon_effect),
        passiveEffect: clean(row.Passive_effect),
        destinyEffect: null,
      };
      majorTemplates.push(template);
      templates[template.id] = template;
    } else if (cardType === "Minor Arcana") {
      const suitValue = clean(row.Minor_Arcana_Suit);
      if (!name || !SUITS.includes(suitValue as Suit)) {
        throw new Error(`Invalid Minor Arcana CSV row ${index + 2}`);
      }
      const suit = suitValue as Suit;
      const template: CardTemplate = {
        id: `minor-${suit.toLowerCase()}-${name.toLowerCase()}`,
        name,
        number,
        cardType,
        suit,
        rank: name as CardTemplate["rank"],
        instantEffect: null,
        distortionEffect: null,
        pantheonEffect: null,
        passiveEffect: clean(row.Minor_Arcana_effect),
        destinyEffect: null,
      };
      minorTemplates.push(template);
      templates[template.id] = template;
    } else if (cardType === "Destiny") {
      const side = destinyTemplates.length === 0 ? "FATE" : "DOOM";
      const template: CardTemplate = {
        id: `destiny-${side.toLowerCase()}`,
        name: side,
        number: 0,
        cardType,
        // TODO: can we remove the "InstantEffect" or is it necessary?
        instantEffect: clean(row.Destiny_Card_Effect),
        distortionEffect: null,
        pantheonEffect: null,
        passiveEffect: null,
        destinyEffect: clean(row.Destiny_Card_Effect),
      };
      destinyTemplates.push(template);
      templates[template.id] = template;
    }
  });

  if (
    majorTemplates.length !== 44 ||
    minorTemplates.length !== 20 ||
    destinyTemplates.length !== 2
  ) {
    throw new Error(
      `Unexpected CSV card rows: ${majorTemplates.length} major, ${minorTemplates.length} minor types, ${destinyTemplates.length} destiny`,
    );
  }
  return {
    templates,
    majorTemplates,
    minorTemplates,
    destinyTemplates,
    templateFor(instance) {
      const template = templates[instance.templateId];
      if (!template) {
        throw new Error(`Unknown card template: ${instance.templateId}`);
      }
      return template;
    },
  };
}

export function createDecks(catalogue: CardCatalogue): {
  major: CardInstance[];
  minor: CardInstance[];
} {
  const major = catalogue.majorTemplates.map((template, index) => ({
    instanceId: `major-copy-${index + 1}`,
    templateId: template.id,
  }));
  const minor: CardInstance[] = [];
  for (const template of catalogue.minorTemplates) {
    const copies = template.rank === "Sigil" ? 10 : 1;
    for (let copy = 0; copy < copies; copy += 1) {
      minor.push({ instanceId: `${template.id}-${copy + 1}`, templateId: template.id });
    }
  }
  if (major.length !== 44 || minor.length !== 56) {
    throw new Error(`Decks construction failed: ${major.length} major, ${minor.length} minor`);
  }
  return { major, minor };
}

export function shuffle<T>(items: T[]): T[] {
  // https://en.wikipedia.org/wiki/Fisher%E2%80%93Yates_shuffle
  for (let i = items.length - 1; i > 0; i -= 1) {
    const swapIndex = Math.floor(Math.random() * (i + 1));
    [items[i], items[swapIndex]] = [items[swapIndex]!, items[i]!];
  }
  return items;
}
