import test from "node:test";
import assert from "node:assert/strict";
import { createQuizView } from "../extension/quiz-page.mjs";

test("shows one complete question per page and preserves answers when changing questions", (t) => {
  class Element extends EventTarget {
    children = [];
    classList = { toggle() {} };
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    showModal() { this.open = true; }
    focus() {}
    setAttribute() {}
    click() { if (!this.disabled) this.dispatchEvent(new Event("click")); }
  }
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const elementsWithTag = (element, tag) => element.children.flatMap((child) => [
    ...(child.tagName === tag ? [child] : []), ...elementsWithTag(child, tag)
  ]);
  globalThis.document = {
    getElementById: get,
    createElement(tag) { return Object.assign(new Element(), { tagName: tag }); }
  };
  t.after(() => delete globalThis.document);
  const quiz = { id: "round-one", questions: [
    { question: "第一題完整題幹", options: ["甲", "乙", "丙", "丁"] },
    { question: "第二題完整題幹", options: ["春", "夏", "秋", "冬"] }
  ] };
  const view = createQuizView();
  view.update({ key: "video-one", title: "影片一", summary: "摘要", quizzes: [quiz] });
  get("open-quiz").click();

  const card = get("quiz-questions");
  const radios = () => elementsWithTag(card, "input");
  const headings = () => elementsWithTag(card, "h3").map((heading) => heading.textContent);
  assert.deepEqual(headings(), ["第一題完整題幹"]);
  assert.equal(radios().length, 4);
  assert.equal(get("previous-question").disabled, true);
  radios()[2].dispatchEvent(new Event("change"));
  get("next-question").click();
  assert.deepEqual(headings(), ["第二題完整題幹"]);
  assert.equal(radios().length, 4);
  assert.equal(get("next-question").disabled, true);
  assert.equal(get("grade-quiz").disabled, true);
  radios()[0].dispatchEvent(new Event("change"));
  assert.equal(get("grade-quiz").disabled, false);
  get("previous-question").click();
  assert.equal(radios()[2].checked, true);
  assert.match(get("quiz-answered").textContent, /2／2/);
});
