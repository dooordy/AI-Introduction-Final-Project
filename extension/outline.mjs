const coreHeading = /^(?:核心結論|核心重點|重點速覽|重點摘要|一句話總結)/u;
const reviewHeading = /(?:字幕.{0,8}(?:校對|校正|校準|校稿)|理解(?:檢核|題)|問答|Q\s*[&＆]\s*A|\bQA\b)/iu;

export function noteOutline(headings, opening, hasDiscussion) {
  const mainLevel = headings.find(({ tagName }) => tagName === "H2")
    ? "H2" : headings.find(({ tagName }) => tagName === "H3") ? "H3" : headings[0]?.tagName;
  const entries = headings.flatMap((target, index) => {
    const label = target.textContent.trim();
    if (!label || (target.tagName !== mainLevel && !coreHeading.test(label) && !reviewHeading.test(label))) return [];
    return [{ label, id: "note-heading-" + (index + 1), target }];
  });
  if (!entries.some(({ label }) => coreHeading.test(label))) {
    if (coreHeading.test(opening.trim())) entries.unshift({ label: "核心結論", id: "summary" });
    else if (!entries.length) entries.push({ label: "摘要開頭", id: "summary" });
  }
  if (hasDiscussion) entries.push({ label: "追問紀錄", id: "discussion" });
  return entries;
}
