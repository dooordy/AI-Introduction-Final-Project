// 預期欄位只檢查「首末時間」兩種警示，不評分摘要內容。
import assert from "node:assert/strict";
import { transcriptCoverage, buildSummaryRequest } from "../extension/summary.mjs";

const cases = [
  // 名稱、片長（秒）、字幕時間（秒）、預期警示
  ["開頭剛好 75 秒", 600, [75, 590], "無"],
  ["開頭晚 76 秒", 600, [76, 590], "開頭"],
  ["短片尾差 75 秒", 600, [0, 525], "無"],
  ["短片尾差 76 秒", 600, [0, 524], "結尾"],
  ["長片尾差 144 秒", 2400, [0, 2256], "無"],
  ["長片尾差 145 秒", 2400, [0, 2255], "結尾"],
  ["兩端皆缺", 600, [90, 500], "開頭、結尾"],
  ["中間只有空白", 600, [0, 10, 590, 599], "無"]
];

for (const [name, duration, times, expected] of cases) {
  const input = { title: name, source: "youtube", duration,
    segments: times.map(time => ({ time, text: "模擬字幕" })) };
  const {notes} = transcriptCoverage(input);
  const result = notes.map(note => note.startsWith("首筆") ? "開頭" :
    note.startsWith("末筆") ? "結尾" : note).join("、") || "無";
  assert.equal(result, expected, name);
  const prompt = buildSummaryRequest(input, "auto");
  for (const note of notes) assert.ok(prompt.includes(note));
  console.log(name, "→", result);
}
console.log(cases.length + " 組符合規則預期。無首末警示仍可能漏掉中間內容。");