import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAwardCommand, parseEnricherConfig } from "../awardxp-utils.mjs";

  /* -------------------------------------------- */
  /*  Mock Foundry State                          */
  /* -------------------------------------------- */

const initHooks = new Map();
const registeredHooks = new Map();
const chatCommands = {};
const legacyMessagePatterns = {};

globalThis.Hooks = {
  once: (name, callback) => initHooks.set(name, callback),
  on: (name, callback) => registeredHooks.set(name, callback),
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

  render(force) {
    this.rendered = force;
    return this;
  }
};
globalThis.foundry = {
  applications: { sidebar: { tabs: { ChatLog: { CHAT_COMMANDS: chatCommands } } } },
  utils: {
    mergeObject: (base, update) => ({ ...base, ...update }),
    expandObject: value => value,
  },
};
globalThis.CONFIG = { TextEditor: { enrichers: [] } };
globalThis.CONST = { CHAT_MESSAGE_STYLES: { OTHER: 0 } };
globalThis.document = { body: { addEventListener: () => undefined } };
let renderedTemplateContext;
globalThis.renderTemplate = async (_template, context) => {
  renderedTemplateContext = context;
  return "rendered award message";
};
let createdChatMessage;
globalThis.ChatMessage = {
  getSpeaker: () => ({ alias: "Award XP" }),
  create: async data => {
    createdChatMessage = data;
    return data;
  },
};
globalThis.game = {
  folders: [],
  user: { isGM: true },
  i18n: {
    format: (key, data) => key.endsWith("MessageNoDescription")
      ? `The Party has been awarded ${data.award} XP.`
      : `The Party has been awarded ${data.award} XP for ${data.description}.`,
  },
  settings: { register: () => undefined },
};
globalThis.ui = { notifications: { error: () => undefined, warn: () => undefined } };


  /* -------------------------------------------- */
  /*  Award XP Tests                              */
  /* -------------------------------------------- */

await import("../awardxp.js");
await initHooks.get("init")();

const Award = game.shadowdark_awardxp.Award;

describe("Foundry chat command registration", () => {
  it("registers /award and consumes it after opening the award dialog", async () => {
    const command = chatCommands.award;
    assert.ok(command.rgx.test("/award"));
    assert.ok(command.rgx.test("/award 10 Treasure"));
    assert.equal(command.rgx.test("/awardx 10 Treasure"), false);

    let renderedOptions;
    const originalRender = Award.prototype.render;
    Award.prototype.render = function (force) {
      renderedOptions = { force, options: this.options };
    };

    try {
      const match = "/award 10 Dragon's treasure".match(command.rgx);
      const result = await command.fn("award", match, {}, {});

      assert.equal(result, false);
      assert.equal(renderedOptions.force, true);
      assert.equal(renderedOptions.options.xp, 10);
      assert.equal(renderedOptions.options.description, "Dragon's treasure");
    } finally {
      Award.prototype.render = originalRender;
    }
  });

  it("uses the legacy hook when ChatLog command registration is unavailable", async () => {
    const chatLog = foundry.applications.sidebar.tabs.ChatLog;
    delete chatLog.CHAT_COMMANDS;
    chatLog.MESSAGE_PATTERNS = legacyMessagePatterns;

    try {
      await initHooks.get("init")();
      assert.equal(legacyMessagePatterns.award.test("/award 3 Treasure"), true);
      assert.equal(typeof registeredHooks.get("chatMessage"), "function");
    } finally {
      chatLog.CHAT_COMMANDS = chatCommands;
      delete chatLog.MESSAGE_PATTERNS;
    }
  });
});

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

describe("Award.displayAwardMessages", () => {
  it("formats awards with and without a description", async () => {
    await Award.displayAwardMessages(5, "Treasure", []);
    assert.equal(renderedTemplateContext.message, "The Party has been awarded 5 XP for Treasure.");

    await Award.displayAwardMessages(1, undefined, []);
    assert.equal(renderedTemplateContext.message, "The Party has been awarded 1 XP.");

    await Award.displayAwardMessages(1, "   ", []);
    assert.equal(renderedTemplateContext.message, "The Party has been awarded 1 XP.");
  });

  it("sets the chat style without overriding the system message type", async () => {
    await Award.displayAwardMessages(5, "Treasure", []);
    assert.equal(createdChatMessage.style, CONST.CHAT_MESSAGE_STYLES.OTHER);
    assert.equal(Object.hasOwn(createdChatMessage, "type"), false);
    assert.equal(createdChatMessage.content, "rendered award message");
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