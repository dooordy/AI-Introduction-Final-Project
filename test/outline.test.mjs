import test from "node:test";
import assert from "node:assert/strict";
import { noteOutline } from "../extension/outline.mjs";

const heading = (tagName, textContent) => ({ tagName, textContent });

test("indexes main headings, calibration and QA without filling the outline with smaller subsections", () => {
  const headings = [
    heading("H2", "核心結論"), heading("H2", "一、JEPA 怎麼運作"),
    heading("H3", "接球的例子"), heading("H3", "字幕校對註記"),
    heading("H3", "理解檢核"), heading("H4", "Q1：怎麼理解？")
  ];
  const outline = noteOutline(headings, "", true);
  assert.deepEqual(outline.map(({ label, id }) => [label, id]), [
    ["核心結論", "note-heading-1"], ["一、JEPA 怎麼運作", "note-heading-2"],
    ["字幕校對註記", "note-heading-4"], ["理解檢核", "note-heading-5"], ["追問紀錄", "discussion"]
  ]);
  assert.equal(outline[2].target, headings[3]);
});

test("offers a start link when there is no core heading and uses h3 if no larger headings exist", () => {
  const headings = [heading("H3", "概念"), heading("H3", "限制")];
  assert.deepEqual(noteOutline(headings, "核心結論：摘要的第一句。", false).map(({ label }) => label),
    ["核心結論", "概念", "限制"]);
  assert.deepEqual(noteOutline([], "影片只有一段說明。", false), [{ label: "摘要開頭", id: "summary" }]);
});
