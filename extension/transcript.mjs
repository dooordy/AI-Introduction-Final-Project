// executeScript serializes this function, so its helpers stay inside it.
export async function readYouTubeTranscript(expectedId) {
  const modernRow = "transcript-segment-view-model";
  const legacyRow = "ytd-transcript-segment-renderer";
  const rowSelector = `${modernRow}, ${legacyRow}`;
  const showLabel = /^(?:show transcript|view transcript|顯示(?:影片)?(?:轉錄稿|轉錄文字|逐字稿)|查看(?:影片)?(?:轉錄稿|轉錄文字|逐字稿)|显示(?:转录稿|文字记录|字幕文稿)|文字起こしを表示|스크립트 표시)$/iu;
  const clean = (value) => (value ?? "").replace(/\s+/gu, " ").trim();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const onSameVideo = () => {
    const url = new URL(location.href);
    if (url.pathname === "/watch") return url.searchParams.get("v") === expectedId;
    return url.pathname.replace(/\/$/, "") === `/live/${expectedId}`;
  };
  const ensureSameVideo = () => {
    if (!onSameVideo()) throw new Error("video-changed");
  };
  const visible = (element) => element?.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";

  async function poll(find, limit) {
    const until = performance.now() + limit;
    do {
      ensureSameVideo();
      const found = find();
      if (found) return found;
      await wait(100);
    } while (performance.now() < until);
    return null;
  }

  function findRows() {
    const rows = [...document.querySelectorAll(rowSelector)];
    return rows.find(visible) ?? null;
  }

  function findShowButton() {
    const structural = document.querySelectorAll("ytd-video-description-transcript-section-renderer button");
    for (const button of structural) {
      if (visible(button) && !button.disabled) return button;
    }
    const candidates = document.querySelectorAll("#description button, ytd-watch-metadata button, #description [role='button']");
    return [...candidates].find((button) => visible(button) && !button.disabled && [
      clean(button.getAttribute("aria-label")), clean(button.textContent)
    ].some((label) => showLabel.test(label)));
  }

  function videoInfo() {
    const title = clean(document.querySelector("ytd-watch-metadata h1, h1.ytd-watch-metadata")?.textContent)
      || clean(document.title.replace(/\s*-\s*YouTube\s*$/i, ""));
    const player = document.querySelector("#movie_player");
    const video = player?.querySelector("video.html5-main-video, video");
    const videoDuration = player?.classList.contains("ad-showing") ? null : video?.duration;
    const metadataDuration = document.querySelector('meta[itemprop="duration"]')?.content;
    const durationParts = metadataDuration?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
    const metadataSeconds = durationParts && Number(durationParts[1] ?? 0) * 3600
      + Number(durationParts[2] ?? 0) * 60 + Number(durationParts[3] ?? 0);
    const duration = Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : metadataSeconds || null;
    const date = document.querySelector('meta[itemprop="datePublished"]')?.content
      ?? document.querySelector('meta[itemprop="uploadDate"]')?.content;
    const publishedAt = date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
    return { id: expectedId, title, duration, publishedAt };
  }

  function findScroller(row) {
    const candidates = [];
    for (let node = row.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.matches("ytd-watch-flexy")) break;
      if (node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 2) candidates.push(node);
    }
    return candidates.find((node) => /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY))
      ?? candidates.find((node) => node.matches("#segments-container, #panel-container, #content.ytd-engagement-panel-section-list-renderer"))
      ?? null;
  }

  function timeInSeconds(value) {
    if (!/^\d{1,4}:\d{2}(?::\d{2})?$/.test(value)) return null;
    const units = value.split(":").map(Number);
    if (units.slice(1).some((unit) => unit > 59)) return null;
    return units.reduce((total, unit) => total * 60 + unit, 0);
  }

  function snapshot(container, scroller) {
    const scrollerTop = scroller?.getBoundingClientRect().top ?? 0;
    const rows = [];
    const elements = [...container.querySelectorAll(rowSelector)];
    for (const [index, element] of elements.entries()) {
      const stampElement = element.querySelector(".ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp, #segment-timestamp");
      const textElement = element.querySelector(".segment-text, #segment-text, .ytwTranscriptSegmentViewModelText")
        ?? [...element.querySelectorAll("span[role='text']")].find((span) => !stampElement?.contains(span));
      const stamp = clean(stampElement?.textContent);
      const text = textElement && !textElement.contains(stampElement)
        ? clean(textElement.textContent)
        : clean(element.textContent?.replace(stamp, ""));
      if (!text || text === stamp) continue;
      const time = timeInSeconds(stamp);
      const position = time === null && scroller
        ? Math.round(element.getBoundingClientRect().top - scrollerTop + scroller.scrollTop)
        : index;
      rows.push({ key: JSON.stringify([time ?? `row-${position}`, text]), time, text, position });
    }
    return rows;
  }

  try {
    ensureSameVideo();
    const boundToVideo = () => {
      const watchId = document.querySelector("ytd-watch-flexy")?.getAttribute("video-id");
      return !watchId || watchId === expectedId;
    };
    if (!await poll(boundToVideo, 4000)) return { id: expectedId, status: "video-changed" };
    const metadata = await poll(() => document.querySelector("ytd-watch-metadata, #description"), 2500);
    let firstRow = findRows();
    if (!firstRow) {
      let button = findShowButton();
      if (!button) {
        const expand = [...document.querySelectorAll("#description-inline-expander #expand, ytd-watch-metadata #description #expand")].find(visible);
        expand?.click();
        button = await poll(findShowButton, expand || metadata ? 1600 : 500);
      }
      const visiblePanel = [...document.querySelectorAll('ytd-engagement-panel-section-list-renderer[target-id*="transcript"]')]
        .some((panel) => visible(panel) && panel.getAttribute("visibility") !== "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN");
      if (!button && !visiblePanel) return { ...videoInfo(), status: "no-transcript" };
      if (!visiblePanel) button?.click();
      firstRow = await poll(findRows, 9000);
    }
    if (!firstRow) return { ...videoInfo(), status: "not-loaded" };
    const info = videoInfo();
    const scroller = findScroller(firstRow);
    const panel = firstRow.closest("ytd-engagement-panel-section-list-renderer, ytd-transcript-renderer, transcript-view-model")
      ?? firstRow.parentElement;
    const container = scroller?.contains(panel) ? panel : scroller ?? panel;
    const savedPosition = scroller?.scrollTop ?? 0;
    const collected = new Map();
    let partial = false;
    const collect = (rows) => rows.forEach((row) => collected.set(row.key, row));
    const getRows = () => snapshot(container, scroller);

    if (!scroller) {
      await wait(140);
      collect(getRows());
    } else {
      const scrollTo = (top) => scroller.scrollTo({ top, behavior: "instant" });
      const initial = getRows();
      const lastStamp = initial.findLast((row) => row.time !== null)?.time ?? 0;
      const firstStamp = initial.find((row) => row.time !== null)?.time ?? Infinity;
      const coversLegacyPanel = firstRow.matches(legacyRow) && firstStamp < 30 && info.duration
        && info.duration - lastStamp <= 45 && lastStamp <= info.duration + 1;

      if (coversLegacyPanel) {
        collect(initial);
      } else {
        try {
          scrollTo(0);
          await wait(130);
          partial = scroller.scrollTop > 5;
          let previous = getRows();
          collect(previous);
          let cursor = 0;
          const limit = performance.now() + 38000;

          while (true) {
            ensureSameVideo();
            let bottom = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
            if (cursor >= bottom - 2) {
              await wait(130);
              collect(getRows());
              bottom = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
              if (cursor >= bottom - 2) break;
            }
            if (performance.now() >= limit || !scroller.isConnected || scroller.clientHeight < 1) {
              partial = true;
              break;
            }
            cursor = Math.min(bottom, cursor + Math.max(1, Math.floor(scroller.clientHeight * 0.72)));
            scrollTo(cursor);
            await wait(48);
            let next = getRows();
            const previousKeys = new Set(previous.map(({ key }) => key));
            const overlaps = () => next.some(({ key }) => previousKeys.has(key));
            if (!overlaps() || Math.abs(scroller.scrollTop - cursor) > 4) {
              scrollTo(cursor);
              await wait(110);
              next = getRows();
              if (!overlaps() || Math.abs(scroller.scrollTop - cursor) > 4) partial = true;
            }
            collect(next);
            previous = next;
          }
        } finally {
          if (onSameVideo() && scroller.isConnected) scrollTo(savedPosition);
        }
      }
    }

    ensureSameVideo();
    const rows = [...collected.values()];
    if (rows.every(({ time }) => time !== null)) rows.sort((a, b) => a.time - b.time);
    const segments = rows.map(({ time, text }) => ({ time, text }));
    const status = segments.length ? "ok" : "not-loaded";
    return { ...info, status, source: "youtube", segments, partial };
  } catch (error) {
    return { id: expectedId, status: error.message === "video-changed" ? "video-changed" : "read-error" };
  }
}
