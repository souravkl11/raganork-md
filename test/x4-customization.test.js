const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("X4 identity and secure defaults are configured", () => {
  const schema = require("../core/config/schema");
  assert.equal(schema.entryFor("BOT_NAME").default, "X4-MD");
  assert.equal(schema.entryFor("BOT_INFO").default, "X4 GAMING TECHNOLOGY;X4 NANBAN;default");
  assert.equal(schema.entryFor("AUTO_UPDATE").default, false);
  assert.equal(schema.entryFor("DISABLE_EVAL").default, true);
  assert.equal(schema.entryFor("STICKER_DATA").default, "X4 GAMING TECHNOLOGY");
});

test("manual updater targets the X4 fork, not upstream Raganork", () => {
  const updater = read("core/services/updater.js");
  assert.match(updater, /github\.com\/x4-bot\/X4_BOT_NEW_x_regnork\.git/);
  assert.match(updater, /raw\.githubusercontent\.com\/x4-bot\/X4_BOT_NEW_x_regnork\/main\/package\.json/);
  assert.doesNotMatch(updater, /github\.com\/souravkl11\/raganork-md/);
});

test("container build uses the checked-out X4 source", () => {
  const dockerfile = read("Dockerfile");
  assert.match(dockerfile, /COPY \. \.?/);
  assert.doesNotMatch(dockerfile, /git clone .*souravkl11\/raganork-md/);
});

test("X4 runtime does not load the inherited private announcement service", () => {
  const manager = read("core/session/manager.js");
  assert.doesNotMatch(manager, /createAnnouncementFeed|require\(["']\.\.\/private["']\)/);
  assert.equal(fs.existsSync(path.join(root, "core/private.js")), false);
});

test("startup notification uses X4 branding", () => {
  const startMessage = read("core/session/start-message.js");
  const menu = JSON.parse(read("plugins/utils/lang/english.json")).STRINGS.commands.MENU;
  assert.equal(menu.includes("\n"), true);
  assert.equal(menu.includes("\\n"), false);
  assert.match(startMessage, /X4-MD is online/);
  assert.doesNotMatch(startMessage, /Raganork started/);
});

test("WhatsApp browser identity uses X4 branding", () => {
  const socketOptions = read("core/session/socket-options.js");
  assert.match(socketOptions, /const CHROME_BROWSER = \["X4-MD", "Chrome", "1\.0\.0"\]/);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.name, "x4-md");
  assert.equal(pkg.author, "X4 Gaming Technology");
  assert.equal(pkg.keywords.includes("raganork"), false);
});

test("English user-facing strings do not display the upstream bot name", () => {
  const english = JSON.parse(read("plugins/utils/lang/english.json"));
  assert.doesNotMatch(JSON.stringify(english), /Raganork|souravkl11/i);
});
