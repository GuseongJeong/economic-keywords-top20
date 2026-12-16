// youtube.js — related YouTube videos for economy/world headlines, no API key.
// Fetches the public YouTube search-results page server-side and parses
// ytInitialData for the first organic videoRenderer entries (videoId,
// title, channel). Thumbnails use the stable i.ytimg.com URL derived
// from the videoId. Every failure (blocked datacenter IP, consent /
// captcha page, timeout, markup change) returns [] so the daily refresh
// never breaks; the frontend then shows a YouTube search link instead.
// Set YOUTUBE_DISABLE=1 to skip fetching entirely (tests / debugging).
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
  Accept: 'text/html,application/xhtml+xml',
};

// Derive a search query from a Yonhap headline: drop [bracket] /
// (parenthetical) markers like [종합], (종합2보), keep the core clause
// before an ellipsis, strip punctuation/quotes, cap at 8 words.
function youtubeQuery(title) {
  let t = String(title || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .split(/…|\.\.\./)[0]
    .replace(/["'“”‘’「」『』·|/\\:;!?~^=+<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = t.split(' ').filter(Boolean);
  if (words.length > 8) t = words.slice(0, 8).join(' ');
  return t.slice(0, 60).trim();
}

function youtubeSearchUrl(title) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(youtubeQuery(title))}`;
}

// Extract the ytInitialData JSON object from the search page HTML by
// scanning for the balanced closing brace (string/escape aware).
function extractInitialData(html) {
  let i = html.indexOf('var ytInitialData = ');
  if (i >= 0) i += 'var ytInitialData = '.length;
  else {
    i = html.indexOf('ytInitialData = ');
    if (i < 0) return null;
    i += 'ytInitialData = '.length;
  }
  let depth = 0, inStr = false, esc = false;
  for (let j = i; j < html.length; j++) {
    const ch = html[j];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { try { return JSON.parse(html.slice(i, j + 1)); } catch { return null; } } }
  }
  return null;
}

const runsText = (x) => (x?.runs || []).map((r) => r.text || '').join('').trim() || (x?.simpleText || '').trim();

// Parse up to `limit` organic videos from search-page HTML. Pure
// function — unit-tested with synthetic ytInitialData.
function parseYouTubeSearch(html, limit = 3) {
  const data = extractInitialData(String(html || ''));
  if (!data) return [];
  const out = []; const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object' || out.length >= limit) return;
    const v = node.videoRenderer;
    if (v && /^[\w-]{11}$/.test(v.videoId || '') && !seen.has(v.videoId)) {
      const title = runsText(v.title);
      if (title) {
        seen.add(v.videoId);
        // 영상 설명 한 조각: 검색 결과의 detailedMetadataSnippets
        // (없으면 descriptionSnippet). 없으면 빈 값 — 지어내지 않음.
        const description = (runsText(v.detailedMetadataSnippets?.[0]?.snippetText)
          || runsText(v.descriptionSnippet)).replace(/\s+/g, ' ').slice(0, 200);
        out.push({
          title: title.slice(0, 120),
          channel: (runsText(v.ownerText) || runsText(v.longBylineText)).slice(0, 60),
          ...(description ? { description } : {}),
          videoId: v.videoId,
          thumbnail: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${v.videoId}`,
        });
      }
    }
    for (const val of Object.values(node)) { if (out.length >= limit) break; walk(val); }
  };
  walk(data);
  return out;
}

async function fetchRelatedVideos(title, timeoutMs = 5000) {
  if (process.env.YOUTUBE_DISABLE) return [];
  const q = youtubeQuery(title);
  if (!q) return [];
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(`${youtubeSearchUrl(title)}&hl=ko&gl=KR`, { headers: HEADERS, signal: c.signal });
    if (!r.ok) return [];
    return parseYouTubeSearch(await r.text(), 3);
  } catch { return []; } finally { clearTimeout(t); }
}

// Attach relatedVideos (up to 3) to each headline item in place.
// Limited concurrency + an overall deadline so 40 headlines stay cheap;
// identical queries are fetched once. Items that fail get [] — the
// frontend shows a search link for those. Returns how many headlines
// got at least one video.
async function attachRelatedVideos(items, opts = {}) {
  const concurrency = opts.concurrency || 5;
  const timeoutMs = opts.timeoutMs || 5000;
  const deadline = Date.now() + (opts.deadlineMs || 25000);
  const cache = new Map();
  let idx = 0, withVideos = 0;
  async function worker() {
    while (idx < items.length) {
      const it = items[idx++];
      const q = youtubeQuery(it.title);
      if (!q || Date.now() >= deadline) { it.relatedVideos = []; continue; }
      if (!cache.has(q)) {
        cache.set(q, fetchRelatedVideos(it.title, Math.max(500, Math.min(timeoutMs, deadline - Date.now()))));
      }
      it.relatedVideos = await cache.get(q);
      if (it.relatedVideos.length) withVideos++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return withVideos;
}

module.exports = { youtubeQuery, youtubeSearchUrl, parseYouTubeSearch, fetchRelatedVideos, attachRelatedVideos };
