import assert from "node:assert/strict";
import test from "node:test";
import { createDecks, loadCardsfromCSV } from "./cards.js";

void test("CSV loader parses canonical Major, Minor, and Destiny templates", () => {
  const catalogue = loadCardsfromCSV();
  assert.equal(catalogue.majorTemplates.length, 44);
  assert.equal(catalogue.minorTemplates.length, 16);
  assert.equal(catalogue.destinyTemplates.length, 2);
  assert.equal(catalogue.majorTemplates[0]?.isClassic, false);
  assert.equal(catalogue.majorTemplates[1]?.isClassic, true);
  assert.equal(catalogue.majorTemplates[0]?.number, 0);
  assert.equal(catalogue.majorTemplates[43]?.number, 21);
  assert.equal(catalogue.destinyTemplates[0]?.name, "FATE");
  assert.equal(catalogue.destinyTemplates[1]?.name, "DOOM");
  assert.equal(catalogue.templates["major-8"]?.name, "Time");
  assert.equal(
    catalogue.templates["minor-cups-sigil"]?.passiveEffect,
    "Move 1 Minor Arcana in your Field in another one of your Columns",
  );
});

void test("deck construction expands the 16 Minor templates into 52 unique instances", () => {
  const { major, minor } = createDecks(loadCardsfromCSV());
  assert.equal(major.length, 44);
  assert.equal(minor.length, 52);
  assert.equal(new Set(major.map((card) => card.instanceId)).size, 44);
  assert.equal(new Set(minor.map((card) => card.instanceId)).size, 52);
  for (const suit of ["Pentacles", "Cups", "Swords", "Wands"]) {
    assert.equal(
      minor.filter((card) => card.templateId === `minor-${suit.toLowerCase()}-sigil`).length,
      10,
    );
  }
});
