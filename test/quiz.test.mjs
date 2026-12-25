import test from "node:test";
import assert from "node:assert/strict";
import { prepareQuiz, saveQuiz, gradeQuiz } from "../extension/quiz.mjs";

const requestedAt = "2026-12-15T08:00:00.000Z";
const question = (i) => ({
  question: "本片重點第" + i + "題",
  options: ["第一個概念", "第二個概念", "第三個概念", "第四個概念"],
  correctIndex: i % 4,
  explanation: "說明概念及其應用。",
  reference: "摘要的概念比較章節"
});
const questions = (count, start = 0) => Array.from({ length: count }, (_, i) => question(start + i));
const encode = (items) => JSON.stringify({ questions: items });
const video = () => ({ title: "影片 A", summary: "影片 A 摘要，只談影片 A 的內容。" });

test("builds a quiz from the selected video's summary and enforces each requested question count", () => {
  for (const count of [5, 10, 15]) {
    const note = video();
    const prompt = prepareQuiz(note, count);
    assert.match(prompt, /影片 A 摘要/);
    assert.match(prompt, new RegExp("恰好 " + count + " 題"));
    assert.throws(() => saveQuiz(note, count, encode(questions(count - 1)), requestedAt));
    assert.equal(note.quizzes, undefined);
    const round = saveQuiz(note, count, encode(questions(count)), requestedAt);
    assert.equal(round.questions.length, count);
    assert.equal(round.requestedAt, requestedAt);
  }
  assert.throws(() => prepareQuiz(video(), 6));
  assert.throws(() => prepareQuiz({ title: "片 B" }, 5));
});

test("scores locally and preserves wrong answers even after generating another round", () => {
  const note = video();
  const other = { title: "影片 B", summary: "影片 B 摘要" };
  const first = saveQuiz(note, 5, encode(questions(5)), requestedAt);
  assert.throws(() => gradeQuiz(note, first.id, [2, 1]));
  assert.throws(() => gradeQuiz(other, first.id, [2, 1, 0, 3, 0]));
  assert.equal(first.result, undefined);

  const result = gradeQuiz(note, first.id, [2, 1, 0, 3, 0]);
  assert.equal(result.correct, 3);
  assert.deepEqual(result.wrong.map(({ index, chosenIndex }) => [index, chosenIndex]), [[0, 2], [2, 0]]);
  assert.throws(() => gradeQuiz(note, first.id, [0, 1, 2, 3, 0]));
  assert.match(prepareQuiz(note, 5), /本片重點第0題/);
  assert.throws(() => saveQuiz(note, 5, encode(questions(5)), requestedAt), /重複/);
  const second = saveQuiz(note, 5, encode(questions(5, 5)), requestedAt);
  assert.notEqual(second.id, first.id);
  assert.equal(note.quizzes.length, 2);
  assert.equal(note.quizzes[0].result.correct, 3);
});

test("rejects invalid answer keys, duplicated options and repeated questions in a round", () => {
  const invalid = [
    { correctIndex: 4 },
    { options: ["相同", "相同", "第三", "第四"] },
    { explanation: "" },
    { question: question(1).question }
  ];
  for (const change of invalid) {
    const items = questions(5);
    Object.assign(items[0], change);
    assert.throws(() => saveQuiz(video(), 5, encode(items), requestedAt));
  }
});
