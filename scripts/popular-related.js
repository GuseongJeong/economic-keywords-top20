// popular-related.js — 관련 기사 + 관련 유튜브 영상 for one popular
// keyword, fetched on tap (no API keys, no AI).
// Articles: Google News RSS search (hl=ko, gl=KR), latest first.
// Videos: reuse scripts/youtube.js search-page parsing.
// Every failure returns empty lists — never invented items; the
// frontend then shows honest empty copy + search-link fallbacks.
const { parseYouTubeSearch, youtubeQuery } = require('./youtube.js');

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

async function fetchText(url, timeoutMs) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: HEADERS, signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

const decode = (s) => String(s || '')
  .replace(/&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&').trim();

// Google News RSS items: title ends with " - 언론사", <source> carries
// the press name, <link> is a news.google.com redirect to the article.
function parseGoogleNewsRss(xml, limit = 4) {
  const out = []; const seen = new Set();
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const tag = (t) => {
      const x = b.match(new RegExp(`<${t}(?:\\s[^>]*)?>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`));
      return x ? decode(x[1]) : '';
    };
    const press = tag('source');
    let title = tag('title');
    const link = tag('link');
    if (press && title.endsWith(` - ${press}`)) title = title.slice(0, -(press.length + 3)).trim();
    if (!title || !/^https:\/\//.test(link) || seen.has(title)) continue;
    seen.add(title);
    const pub = tag('pubDate');
    const d = pub ? new Date(pub) : null;
    out.push({
      title: title.slice(0, 140),
      press: press.slice(0, 40),
      link,
      pubDate: d && !isNaN(d) ? d.toISOString() : null,
    });
    if (out.length >= limit) break;
  }
  // 최신순 (날짜 없는 항목은 뒤로)
  out.sort((a, b) => String(b.pubDate || '').localeCompare(String(a.pubDate || '')));
  return out;
}

async function fetchArticles(keyword, limit, timeoutMs) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(keyword)}&hl=ko&gl=KR&ceid=KR:ko`;
  return parseGoogleNewsRss(await fetchText(url, timeoutMs), limit);
}

async function fetchVideos(keyword, limit, timeoutMs, excludeVideoId) {
  if (process.env.YOUTUBE_DISABLE) return [];
  const q = youtubeQuery(keyword) || String(keyword || '').slice(0, 60).trim();
  if (!q) return [];
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=ko&gl=KR`;
  const html = await fetchText(url, timeoutMs);
  // 제외할 영상(인기 동영상 본인)이 섞일 수 있어 넉넉히 뽑고 거른다
  return parseYouTubeSearch(html, limit + 3)
    .filter((v) => v.videoId !== excludeVideoId)
    .slice(0, limit);
}

// type 'google': 관련 기사 4 + 관련 영상 4 (원래 인기 키워드 페이지 방식)
// type 'youtube': 관련 영상 5 (인기 동영상 본인은 프론트엔드가 링크로 보여줌)
async function fetchPopularRelated({ q, type, videoId } = {}, opts = {}) {
  const keyword = String(q || '').trim().slice(0, 100);
  const timeoutMs = opts.timeoutMs || 6000;
  if (!keyword) return { articles: [], videos: [] };
  const wantArticles = type !== 'youtube';
  const videoLimit = type === 'youtube' ? 5 : 4;
  const [articles, videos] = await Promise.all([
    wantArticles ? fetchArticles(keyword, 4, timeoutMs).catch(() => []) : Promise.resolve([]),
    fetchVideos(keyword, videoLimit, timeoutMs, videoId).catch(() => []),
  ]);
  return { articles, videos };
}

module.exports = { parseGoogleNewsRss, fetchPopularRelated };
