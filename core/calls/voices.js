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

function resolveVoice(value) {
  const name = String(value ?? "").trim().toLowerCase();
  return voices.find((voice) => voice.toLowerCase() === name);
}

module.exports = { maleVoices, femaleVoices, resolveVoice };
