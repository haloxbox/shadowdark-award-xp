import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAwardCommand, parseEnricherConfig } from "../awardxp-utils.mjs";

  /* -------------------------------------------- */
  /*  Mock Foundry State                          */
  /* -------------------------------------------- */

const initHooks = new Map();

globalThis.Hooks = {
  once: (name, callback) => initHooks.set(name, callback),
  on: () => undefined,
};
globalThis.FormApplication = class {
  static get defaultOptions() {
    return {};
  }

  constructor(parent, options = {}) {
    this.options = { destinations: [], ...options };
  }

  getData() {
    return {};
  }
};
globalThis.foundry = {
  utils: {
    mergeObject: (base, update) => ({ ...base, ...update }),
    expandObject: value => value,
  },
};
globalThis.CONFIG = { TextEditor: { enrichers: [] } };
globalThis.document = { body: { addEventListener: () => undefined } };
globalThis.game = {
  folders: [],
  settings: { register: () => undefined },
};
globalThis.ui = { notifications: { warn: () => undefined } };


  /* -------------------------------------------- */
  /*  Award XP Tests                              */
  /* -------------------------------------------- */

await import("../awardxp.js");
await initHooks.get("init")();

const Award = game.shadowdark_awardxp.Award;

describe("parseAwardCommand", () => {
  it("parses an XP amount and description", () => {
    assert.deepEqual(parseAwardCommand("/award 10 Dragon's treasure hoard"), {
      xp: "10",
      description: "Dragon's treasure hoard",
    });
  });

  it("parses an XP amount without a description", () => {
    assert.deepEqual(parseAwardCommand("/award 10"), {
      xp: "10",
      description: undefined,
    });
  });

  it("strips extra whitespace from command", () => {
    assert.deepEqual(parseAwardCommand("/award   10   Dragon's treasure hoard  "), {
      xp: "10",
      description: "Dragon's treasure hoard",
    });
  });

  it("matches the command case-insensitively", () => {
    assert.deepEqual(parseAwardCommand("/AWARD 3 Treasure"), {
      xp: "3",
      description: "Treasure",
    });
  });

  it("returns no amount or description when omitted", () => {
    assert.deepEqual(parseAwardCommand("/award"), {
      xp: undefined,
      description: undefined,
    });
  });
});

describe("parseEnricherConfig", () => {
  it("parses numeric, boolean, and quoted values", () => {
    const input = `xp=10 gm=true description="Dragon's hoard" whisper=false`;

    assert.deepEqual(parseEnricherConfig(input), {
      _config: input,
      values: [],
      xp: 10,
      gm: true,
      description: "Dragon's hoard",
      whisper: false,
    });
  });

  it("keeps bare values in the values list and non-numeric strings as strings", () => {
    const input = "party malformed-number=10xp empty=";

    assert.deepEqual(parseEnricherConfig(input), {
      _config: input,
      values: ["party"],
      "malformed-number": "10xp",
      empty: "",
    });
  });
});

describe("Award.getData", () => {
  it("includes only player actors in the first party folder", () => {
    const player = { id: "player", type: "Player" };
    const npc = { id: "npc", type: "NPC" };
    const laterPlayer = { id: "later-player", type: "Player" };
    game.folders = [
      { name: "Other", contents: [laterPlayer] },
      { name: "The Party", contents: [player, npc] },
      { name: "The Party", contents: [laterPlayer] },
    ];

    const app = new Award(null);

    assert.deepEqual(app.getData().destinations, [player]);
  });

  it("uses explicitly supplied destinations instead of the party folder", () => {
    const suppliedActor = { id: "supplied", type: "Player" };
    game.folders = [{ name: "The Party", contents: [{ id: "party", type: "Player" }] }];

    const app = new Award(null, { destinations: [suppliedActor] });

    assert.deepEqual(app.getData().destinations, [suppliedActor]);
  });
});

describe("Award.awardXP", () => {
  it("updates each destination with its current XP plus the numeric award", async () => {
    const actors = [
      createActor("Ada", 10),
      createActor("Bram", 25),
    ];

    await Award.awardXP("5", actors);

    assert.deepEqual(actors.map(actor => actor.system.level.xp), [15, 30]);
    assert.deepEqual(actors.map(actor => actor.updates), [
      [{ "system.level.xp": 15 }],
      [{ "system.level.xp": 30 }],
    ]);
  });

  it("does not update actors for zero or non-numeric awards", async () => {
    const actor = createActor("Ada", 10);

    await Award.awardXP(0, [actor]);
    await Award.awardXP("not-a-number", [actor]);

    assert.deepEqual(actor.updates, []);
    assert.equal(actor.system.level.xp, 10);
  });

  it("warns on one failed actor update and continues with the remaining actors", async () => {
    const warnings = [];
    const originalWarn = ui.notifications.warn;
    ui.notifications.warn = message => warnings.push(message);
    const failingActor = {
      ...createActor("Broken", 1),
      update: async () => { throw new Error("denied"); },
    };
    const succeedingActor = createActor("Ada", 10);

    try {
      await Award.awardXP(2, [failingActor, succeedingActor]);
    } finally {
      ui.notifications.warn = originalWarn;
    }

    assert.deepEqual(warnings, ["Broken: denied"]);
    assert.equal(succeedingActor.system.level.xp, 12);
  });
});

function createActor(name, xp) {
  return {
    name,
    system: { level: { xp } },
    updates: [],
    async update(changes) {
      this.updates.push(changes);
      this.system.level.xp = changes["system.level.xp"];
    },
  };
}