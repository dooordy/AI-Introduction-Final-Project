// Serialized into the watch page's main world to read player metadata.
export function readPublishedDate(expectedId) {
  const page = new URL(location.href);
  const id = page.pathname === "/watch" ? page.searchParams.get("v") : page.pathname.match(/^\/live\/([\w-]+)\/?$/)?.[1];
  if (id !== expectedId) return null;
  const watch = document.querySelector("ytd-watch-flexy");
  const watchId = watch?.getAttribute("video-id");
  if (watchId && watchId !== expectedId) return null;

  function exact(value) {
    if (typeof value !== "string") return null;
    const iso = value.match(/\b(\d{4})-(\d{2})-(\d{2})(?=T|\b)/);
    const local = value.match(/(\d{4})\s*[年／/]\s*(\d{1,2})\s*[月／/]\s*(\d{1,2})(?:\s*[日號号])?(?!\d)/);
    const english = value.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
    const date = iso ?? local;
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const parts = date?.slice(1) ?? (english && [english[3], months.indexOf(english[1].toLowerCase()) + 1, english[2]]);
    if (!parts) return null;
    const [year, month, day] = parts.map(Number);
    const normalized = new Date(Date.UTC(year, month - 1, day));
    return normalized.getUTCFullYear() === year && normalized.getUTCMonth() + 1 === month && normalized.getUTCDate() === day
      ? normalized.toISOString().slice(0, 10) : null;
  }

  const player = document.querySelector("#movie_player");
  const responses = [player?.getPlayerResponse?.(), watch?.data?.playerResponse, globalThis.ytInitialPlayerResponse];
  const metadata = responses.filter((response) => response?.videoDetails?.videoId === expectedId)
    .map((response) => response.microformat?.playerMicroformatRenderer);
  const published = metadata.map((item) => exact(item?.publishDate)).find(Boolean)
    ?? exact(document.querySelector('meta[itemprop="datePublished"]')?.content);
  if (published) return published;

  const details = document.querySelectorAll([
    "ytd-watch-metadata #info-container #info span",
    "ytd-watch-metadata #description-inline-expander #info span",
    "ytd-watch-metadata #description-inline-expander #info-container span"
  ].join(", "));
  for (const node of details) {
    const date = exact(node.getAttribute?.("title")) ?? exact(node.textContent);
    if (date) return date;
  }
  return metadata.map((item) => exact(item?.uploadDate)).find(Boolean)
    ?? exact(document.querySelector('meta[itemprop="uploadDate"]')?.content);
}
