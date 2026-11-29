// edits installed baileys on disk: without it group status image/video/audio never show
const fs = require("fs");
const path = require("path");

const BROKEN = "const mediaType = getMediaType(message);";
const FIXED = "const mediaType = getMediaType(normalizeMessageContent(message) || message);";

let result = null;

function patchBaileys() {
  if (result !== null) return result;
  try {
    const file = path.join(path.dirname(require.resolve("baileys")), "Socket", "messages-send.js");
    const source = fs.readFileSync(file, "utf8");
    if (source.includes(FIXED)) return (result = true);
    if (!source.includes(BROKEN)) throw new Error("mediatype line not found");
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, source.replace(BROKEN, FIXED));
    fs.renameSync(temp, file);
    return (result = true);
  } catch (err) {
    console.warn(`baileys media fix not applied, group status media will not show: ${err.message}`);
    return (result = false);
  }
}

module.exports = { patchBaileys, FIXED };
