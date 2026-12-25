
// Serialized into YouTube's page so it can access the current player response.
export async function readPlayerCaptions(expectedId) {
  const currentId = () => {
    const url = new URL(location.href);
    return url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.split("/")[2];
  };
  if (currentId() !== expectedId) return { status: "video-changed" };
  const player = document.querySelector("#movie_player");
  const video = player?.querySelector?.("video");
  const response = player?.getPlayerResponse?.();
  const details = response?.videoDetails;
  const metadata = response?.microformat?.playerMicroformatRenderer;
  const date = metadata?.publishDate ?? metadata?.uploadDate;
  const info = {
    id: expectedId, title: details?.title,
    publishedAt: date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
    duration: Number(details?.lengthSeconds || video?.duration) || null,
    source: "cc"
  };
  if (details?.videoId && details.videoId !== expectedId) return { status: "video-changed" };
  const normalize = (value) => value.replace(/\s+/g, " ").trim();

  const tracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const selected = player?.getOption?.("captions", "track");
  const track = tracks.find((item) => selected?.vssId && item.vssId === selected.vssId)
    ?? tracks.find((item) => item.languageCode === selected?.languageCode && item.kind === selected?.kind)
    ?? tracks[0];

  for (const format of ["json3", null]) {
    if (!track?.baseUrl) break;
    try {
      const url = new URL(track.baseUrl);
      if (url.origin !== location.origin || url.pathname !== "/api/timedtext" || url.searchParams.get("v") !== expectedId) break;
      if (format) url.searchParams.set("fmt", format);
      const reply = await fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(3500), redirect: "error" });
      if (currentId() !== expectedId) return { status: "video-changed" };
      if (!reply.ok) continue;
      const body = await reply.text();
      if (!body.trim()) continue;
      let segments;
      if (body.trimStart().startsWith("{")) {
        segments = (JSON.parse(body).events ?? []).map((event) => ({
          time: event.tStartMs / 1000,
          text: normalize((event.segs ?? []).map(({ utf8 }) => utf8 ?? "").join(""))
        }));
      } else {
        const xml = new DOMParser().parseFromString(body, "text/xml");
        segments = Array.from(xml.querySelectorAll("transcript text, timedtext body p"), (cue) => ({
          time: cue.hasAttribute("start") ? Number(cue.getAttribute("start")) : Number(cue.getAttribute("t")) / 1000,
          text: normalize(cue.textContent)
        }));
      }
      segments = segments.filter(({ time, text }) => Number.isFinite(time) && time >= 0 && text)
        .sort((a, b) => a.time - b.time);
      if (currentId() !== expectedId) return { status: "video-changed" };
      if (segments.length) return { ...info, status: "ok", segments, partial: false };
    } catch {
      // The offered track can expire or be unavailable from this page.
    }
  }

  const browserTracks = Array.from(video?.textTracks ?? []).filter(({ kind }) => kind === "captions" || kind === "subtitles");
  const active = browserTracks.find(({ mode }) => mode === "showing") ?? browserTracks.find(({ cues }) => cues?.length);
  const segments = Array.from(active?.cues ?? [], (cue) => ({
    time: cue.startTime, text: normalize(cue.getCueAsHTML?.().textContent ?? cue.text ?? "")
  })).filter(({ time, text }) => Number.isFinite(time) && time >= 0 && text);
  if (currentId() !== expectedId) return { status: "video-changed" };
  if (segments.length) return { ...info, status: "ok", segments, partial: true };
  return { ...info, status: "no-cc" };
}

export async function readVisibleCaptions(expectedId) {
  const sameVideo = () => {
    const url = new URL(location.href);
    return url.pathname === "/watch" ? url.searchParams.get("v") === expectedId
      : url.pathname.replace(/\/$/, "") === "/live/" + expectedId;
  };
  if (!sameVideo()) return { status: "video-changed" };
  const player = document.querySelector("#movie_player");
  const video = player?.querySelector("video");
  if (!video) return { status: "no-cc" };

  const segments = [];
  const end = performance.now() + 15000;
  let previousText = "";
  while (performance.now() < end) {
    if (!sameVideo()) return { status: "video-changed" };
    const text = Array.from(player.querySelectorAll(".ytp-caption-segment"))
      .filter((node) => node.getClientRects().length)
      .map((node) => node.textContent.trim()).filter(Boolean).join(" ");
    if (text && text !== previousText && !video.paused && !video.seeking && !player.classList.contains("ad-showing")) {
      segments.push({ time: video.currentTime, text });
      previousText = text;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!sameVideo()) return { status: "video-changed" };
  const date = document.querySelector('meta[itemprop="datePublished"], meta[itemprop="uploadDate"]')?.content;
  return {
    id: expectedId,
    status: segments.length ? "ok" : "no-cc",
    duration: Number.isFinite(video.duration) ? video.duration : null,
    publishedAt: date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
    source: "cc",
    partial: true,
    segments
  };
}
