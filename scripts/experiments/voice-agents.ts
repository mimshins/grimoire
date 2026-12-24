// Numbers for content/ai-engineering/agents/voice-agents.md. Every input is a
// given of the exercise, not a measurement. Run: node scripts/experiments/voice-agents.ts

const up = 50;
const down = 100;
const sttStreaming = 150; // final transcript after the turn is declared over
const sttWhole = 600; // transcribe the whole utterance afterwards
const llmFirstToken = 400;
const llmFirstSentence = 300; // 15 tokens at 50 tokens a second
const llmWholeReply = 1200; // 60 tokens at 50 tokens a second
const ttsFirstAudio = 150;
const ttsWholeReply = 600;

export function delay(silence: number, streaming: boolean): number {
  const stages = streaming
    ? [sttStreaming, llmFirstToken, llmFirstSentence, ttsFirstAudio]
    : [sttWhole, llmFirstToken, llmWholeReply, ttsWholeReply];
  return stages.reduce((sum, ms) => sum + ms, up + silence + down);
}

/** Longest pause in the middle of each of 20 turns, in ms. */
const pauses = [
  120, 150, 180, 200, 220, 250, 280, 300, 320, 350, 380, 420, 450, 500, 550,
  650, 700, 900, 1100, 1400,
];
const cutOff = (silence: number) =>
  pauses.filter(pause => pause >= silence).length;

console.log("silence  buffered  streaming  turns cut off (of 20)");
for (const silence of [200, 500, 800, 1000, 1500]) {
  console.log(
    String(silence).padStart(7),
    String(delay(silence, false)).padStart(9),
    String(delay(silence, true)).padStart(10),
    String(cutOff(silence)).padStart(6),
  );
}

// Meaning-based turn detection: wait 200 ms when the words sound finished,
// 1500 ms when they do not. The classifier wrongly calls two pauses finished.
const misjudged = [300, 900];
console.log(
  "by meaning: delay",
  delay(200, true),
  "ms, cut off",
  misjudged.filter(pause => pause >= 200).length,
  "of 20",
);

// A 10-digit number, if each digit is independently right 99% or 98% of the time.
for (const p of [0.99, 0.98]) {
  console.log(`all 10 digits right at ${p}:`, (p ** 10 * 100).toFixed(1), "%");
}

// Lookup of 1200 ms in the middle of a turn: silence before the answer.
const tool = 1200;
const toTool = up + 200 + sttStreaming + llmFirstToken; // model decides to call
const answer =
  toTool + tool + llmFirstToken + llmFirstSentence + ttsFirstAudio + down;
const filler = toTool + ttsFirstAudio + down;
console.log("tool turn: first filler", filler, "ms, answer", answer, "ms");
