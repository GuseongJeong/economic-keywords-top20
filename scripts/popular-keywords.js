// popular-keywords.js — 오늘의 인기 키워드 (구글 급상승 검색어 +
// 유튜브 인기 동영상), no API keys.
// Google: trends.google.com/trending?geo=KR server-rendered table
// (25 rows); fallback to the trending RSS (only ~10 items).
// YouTube: the general Trending page was retired in 2025 and
// youtube.com/feed/charts picks the country by server IP (US from
// datacenters), so Korean rankings come from kworb.net's public
// South Korea trending table (overall list).
// Every failure returns empty lists — never invented rankings; the
// frontend then shows an honest empty state with search links.
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

async function fetchText(url, timeoutMs = 8000) {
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
  .replace(/&amp;/g, '&').trim();
const stripTags = (s) => decode(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// Google Trends trending page: SSR table rows carry data-row-id in
// display order; keyword in .mZ3RIc, traffic (e.g. "2만+") in .lqv0Cb.
// Class names are Google-internal and may change — RSS fallback below.
function parseGoogleTrendsPage(html, limit = 20) {
  const out = []; const seen = new Set();
  // 차단/동의 페이지 등 예상과 다른 거대 HTML에서 정규식이 오래 걸리지 않게 방어
  if (!html || html.length > 3000000 || !html.includes('mZ3RIc')) return out;
  const re = /data-row-id="(\d+)"[\s\S]*?<div class="mZ3RIc">([\s\S]*?)<\/div>[\s\S]*?<div class="lqv0Cb">([\s\S]*?)<\/div>/g;
  for (const m of String(html || '').matchAll(re)) {
    const keyword = stripTags(m[2]);
    if (!keyword || seen.has(keyword)) continue;
    seen.add(keyword);
    out.push({
      keyword,
      traffic: stripTags(m[3]) || null,
      link: `https://www.google.com/search?q=${encodeURIComponent(keyword)}`,
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Google Trends RSS fallback (~10 items, approx_traffic like "2000+").
function parseGoogleTrendsRss(xml, limit = 20) {
  const out = []; const seen = new Set();
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const tag = (t) => {
      const x = b.match(new RegExp(`<${t}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`));
      return x ? decode(x[1]) : '';
    };
    const keyword = tag('title');
    if (!keyword || seen.has(keyword)) continue;
    seen.add(keyword);
    const traffic = tag('ht:approx_traffic');
    const news = [];
    for (const nm of b.matchAll(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/g)) {
      const nb = nm[1];
      const ntag = (t) => {
        const x = nb.match(new RegExp(`<ht:${t}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</ht:${t}>`));
        return x ? decode(x[1]) : '';
      };
      const title = ntag('news_item_title'), url = ntag('news_item_url');
      if (title && url && news.length < 2) news.push({ title, url, source: ntag('news_item_source') });
    }
    out.push({
      keyword,
      traffic: traffic ? traffic.replace(/(\d)000\+/, '$1천+').replace(/(\d)0000\+/, '$1만+') : null,
      link: `https://www.google.com/search?q=${encodeURIComponent(keyword)}`,
      ...(news.length ? { news } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

// kworb South Korea trending table: first ("overall") table lists
// trending videos with their chart rank and movement
// (NEW / +n / -n / =). A second hidden table is the music chart.
function parseKworbTrending(html, limit = 20) {
  if (!html || html.length > 3000000) return [];
  const section = String(html || '').match(/<div class="overall">([\s\S]*?)<\/table>/);
  const body = section ? section[1] : String(html || '');
  const out = []; const seen = new Set();
  for (const m of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const row = m[1];
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => stripTags(c[1]));
    const linkM = row.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})/);
    if (cells.length < 3 || !linkM) continue;
    const rank = Number(cells[0]);
    const title = cells[2];
    if (!title || seen.has(linkM[1])) continue;
    seen.add(linkM[1]);
    out.push({
      title,
      keyword: title,
      rank: Number.isFinite(rank) ? rank : out.length + 1,
      change: cells[1] || null,
      videoId: linkM[1],
      thumbnail: `https://i.ytimg.com/vi/${linkM[1]}/hqdefault.jpg`,
      link: `https://www.youtube.com/watch?v=${linkM[1]}`,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchGooglePopular(timeoutMs) {
  try {
    const items = parseGoogleTrendsPage(await fetchText('https://trends.google.com/trending?geo=KR&hl=ko', timeoutMs));
    if (items.length >= 5) return { items, via: 'trends-page' };
  } catch { /* RSS fallback */ }
  try {
    const items = parseGoogleTrendsRss(await fetchText('https://trends.google.com/trending/rss?geo=KR', timeoutMs));
    if (items.length) return { items, via: 'trends-rss' };
  } catch { /* empty */ }
  return { items: [], via: null };
}

async function fetchYoutubePopular(timeoutMs) {
  try {
    const items = parseKworbTrending(await fetchText('https://kworb.net/youtube/trending/kr.html', timeoutMs));
    if (items.length) return { items, via: 'kworb-kr' };
  } catch { /* empty */ }
  return { items: [], via: null };
}

async function fetchPopularKeywords(opts = {}) {
  const timeoutMs = Math.min(opts.timeoutMs || 7000, 7000);
  const budgetMs = opts.budgetMs || 15000; // 전체 상한: 어떤 경우에도 일일 실행을 붙잡지 않음
  const work = Promise.all([fetchGooglePopular(timeoutMs), fetchYoutubePopular(timeoutMs)])
    .then(([g, y]) => ({
      google: g.items,
      youtube: y.items,
      source: { google: g.via, youtube: y.via },
      generatedAt: new Date().toISOString(),
    }))
    .catch(() => ({ google: [], youtube: [], source: { google: null, youtube: null }, generatedAt: new Date().toISOString() }));
  let timer;
  const budget = new Promise((r) => { timer = setTimeout(() => {
    console.log(`popular: budget ${budgetMs}ms exceeded, returning empty`);
    r({ google: [], youtube: [], source: { google: null, youtube: null }, generatedAt: new Date().toISOString() });
  }, budgetMs); });
  try { return await Promise.race([work, budget]); } finally { clearTimeout(timer); }
}

module.exports = { parseGoogleTrendsPage, parseGoogleTrendsRss, parseKworbTrending, fetchPopularKeywords };
