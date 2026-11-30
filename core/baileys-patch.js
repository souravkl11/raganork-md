// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const fs = require("fs");
const path = require("path");

const FIXES = [
  {
    file: "Socket/messages-send.js",
    broken: "const mediaType = getMediaType(message);",
    fixed: "const mediaType = getMediaType(normalizeMessageContent(message) || message);",
    lost: "group status media will not show",
  },
  {
    file: "Utils/decode-wa-message.js",
    broken: "msg = msg.deviceSentMessage?.message || msg;",
    fixed:
      "const outerContext = msg.messageContextInfo; msg = msg.deviceSentMessage?.message || msg; if (outerContext) msg.messageContextInfo = Object.assign(outerContext, msg.messageContextInfo);",
    lost: "edits of your own messages will not be read",
  },
];

let result = null;

function apply({ file, broken, fixed }) {
  const target = path.join(path.dirname(require.resolve("baileys")), file);
  const source = fs.readFileSync(target, "utf8");
  if (source.includes(fixed)) return;
  if (source.split(broken).length !== 2) throw new Error(`expected line not found in ${file}`);
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, source.replace(broken, () => fixed));
  fs.renameSync(temp, target);
}

function patchBaileys() {
  if (result !== null) return result;
  result = true;
  for (const fix of FIXES) {
    try {
      apply(fix);
    } catch (err) {
      console.warn(`baileys fix not applied, ${fix.lost}: ${err.message}`);
      result = false;
    }
  }
  return result;
}

module.exports = { patchBaileys };
