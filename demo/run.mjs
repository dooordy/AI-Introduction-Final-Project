import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readManualTranscript, transcriptCoverage, buildSummaryRequest } from "../extension/summary.mjs";
import { prepareRequest, finishRequest } from "../extension/library.mjs";
import { prepareQuiz, saveQuiz, gradeQuiz } from "../extension/quiz.mjs";

const sample = JSON.parse(readFileSync(new URL("./sample.json", import.meta.url), "utf8"));
const input = { title: sample.title, source: "manual", segments: readManualTranscript(sample.text) };
const text = buildSummaryRequest(input, "auto");
const range = transcriptCoverage(input);
assert.deepEqual(input.segments.map(s => s.time), [0, 12, 26, 38]);
assert.ok(text.includes(range.notes[0]) && text.includes("[0:26]"));
console.log("字幕秒數", input.segments.map(s => s.time), range.notes);
if (process.argv.includes("--prompt")) console.log(text);

// 離線示範只用固定回覆，不呼叫模型。
const library = { videos: [] };
const job = prepareRequest(library, { type: "summarize", text, video: input }, "2026-12-25");
finishRequest(library, job, { result: sample.summary, thread: "demo" });
const video = library.videos[0];
console.log("固定範例摘要（未呼叫模型）\n" + video.summary);
assert.ok(prepareQuiz(video, 5).includes("兩站比較"));
const questions = sample.questions.map(([question,a,b,c,d,correctIndex,explanation,reference]) =>
  ({question, options:[a,b,c,d], correctIndex, explanation, reference}));
const quiz = saveQuiz(video, 5, JSON.stringify({questions}), "2026-12-25");
const score = gradeQuiz(video, quiz.id, [1,0,2,0,1]);
assert.deepEqual(score, { correct: 4, wrong: [{index: 3, chosenIndex: 0}] });
console.log("答對 " + score.correct + "/5");
for (const {index,chosenIndex} of score.wrong) {
  const q = quiz.questions[index];
  console.log("第" + (index+1) + "題", q.question, "錯選", q.options[chosenIndex], "→", q.options[q.correctIndex], q.explanation, q.reference);
}