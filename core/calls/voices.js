// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const maleVoices = Object.freeze([
  "Achird", "Algenib", "Algieba", "Alnilam", "Charon", "Enceladus", "Fenrir", "Iapetus",
  "Orus", "Puck", "Rasalgethi", "Sadachbia", "Sadaltager", "Schedar", "Umbriel", "Zubenelgenubi",
]);
const femaleVoices = Object.freeze([
  "Achernar", "Aoede", "Autonoe", "Callirrhoe", "Despina", "Erinome", "Gacrux",
  "Kore", "Laomedeia", "Leda", "Pulcherrima", "Sulafat", "Vindemiatrix", "Zephyr",
]);
const voices = [...maleVoices, ...femaleVoices];
const RANDOM_VOICE = "random";

function resolveVoice(value) {
  const name = String(value ?? "").trim().toLowerCase();
  if (name === RANDOM_VOICE) return RANDOM_VOICE;
  return voices.find((voice) => voice.toLowerCase() === name);
}

function pickVoice(value) {
  const voice = resolveVoice(value);
  return voice === RANDOM_VOICE ? voices[Math.floor(Math.random() * voices.length)] : voice;
}

module.exports = { maleVoices, femaleVoices, RANDOM_VOICE, resolveVoice, pickVoice };
