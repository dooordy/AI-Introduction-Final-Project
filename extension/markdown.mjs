
function inline(parent, text) {
  const tokens = /\[([^\]\n]+)\]\((https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}&t=\d+)\)|\*\*([^*\n]+)\*\*|\x60([^\x60\n]+)\x60|\*([^*\n]+)\*/g;
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    parent.append(text.slice(offset, match.index));
    const tag = match[1] ? "a" : match[3] ? "strong" : match[4] ? "code" : "em";
    const node = document.createElement(tag);
    node.textContent = match[1] ?? match[3] ?? match[4] ?? match[5];
    if (tag === "a") {
      node.href = match[2];
      node.target = "_blank";
      node.rel = "noopener noreferrer";
    }
    parent.append(node);
    offset = match.index + match[0].length;
  }
  parent.append(text.slice(offset));
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const isTable = (line, next) => line.includes("|") && next?.includes("|")
  && cells(next).length === cells(line).length && cells(next).every((cell) => /^:?-{3,}:?$/.test(cell));
const listItem = (line) => line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
const heading = (line) => line.match(/^(#{1,6})\s+(.+)$/);
const rule = (line) => /^(?:-{3,}|\*{3,})$/.test(line.trim());
const fence = (line) => /^\s*\x60{3}/.test(line);

export function renderMarkdown(text, { skipTitle = false } = {}) {
  const fragment = document.createDocumentFragment();
  const lines = String(text ?? "").replace(/\r/g, "").trim().split("\n");
  let i = skipTitle && /^#\s/.test(lines[0]) ? 1 : 0;

  function append(tag, value, parent = fragment) {
    const node = document.createElement(tag);
    if (value !== undefined) inline(node, value);
    parent.append(node);
    return node;
  }

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const title = heading(line);
    if (title) {
      append("h" + Math.min(6, Math.max(2, title[1].length)), title[2]);
      i++;
    } else if (fence(line)) {
      const code = [];
      i++;
      while (i < lines.length && !fence(lines[i])) code.push(lines[i++]);
      append("code", undefined, append("pre")).textContent = code.join("\n");
      if (i < lines.length) i++;
    } else if (rule(line)) {
      append("hr");
      i++;
    } else if (line.startsWith(">")) {
      const quote = [];
      while (lines[i]?.startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      append("p", quote.join("\n"), append("blockquote"));
    } else if (isTable(line, lines[i + 1])) {
      const wrap = append("div");
      wrap.className = "table-wrap";
      const table = append("table", undefined, wrap);
      const header = append("tr", undefined, append("thead", undefined, table));
      const columns = cells(line);
      for (const cell of columns) append("th", cell, header).scope = "col";
      const body = append("tbody", undefined, table);
      i += 2;
      while (lines[i]?.includes("|") && cells(lines[i]).length === columns.length) {
        const row = append("tr", undefined, body);
        for (const cell of cells(lines[i++])) append("td", cell, row);
      }
    } else if (listItem(line)) {
      const first = listItem(line);
      const list = append(first[2] ? "ol" : "ul");
      if (first[2]) list.start = Number(first[2]);
      let item;
      while (i < lines.length && (item = listItem(lines[i])) && Boolean(item[2]) === Boolean(first[2])) {
        append("li", item[3], list);
        i++;
      }
    } else {
      const paragraph = [line];
      i++;
      while (lines[i]?.trim() && !heading(lines[i]) && !rule(lines[i]) && !fence(lines[i])
        && !lines[i].startsWith(">") && !listItem(lines[i]) && !isTable(lines[i], lines[i + 1])) {
        paragraph.push(lines[i++]);
      }
      append("p", paragraph.join("\n"));
    }
  }
  return fragment;
}
