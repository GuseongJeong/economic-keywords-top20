// api/popular-related.js — Vercel Serverless Function (Node, no deps).
// GET /api/popular-related?q=키워드&type=google|youtube&v=videoId
// 인기 키워드를 눌렀을 때 관련 기사(구글 뉴스)와 관련 유튜브 영상을
// 그때그때 가져옵니다. AI를 쓰지 않아 비용이 들지 않고, 같은 키워드는
// 30분 동안 캐시(CDN s-maxage + 메모리)해서 반복 요청이 원본을
// 두드리지 않습니다. 실패하면 빈 목록을 돌려주고 화면이 검색 링크를
// 보여줍니다. 빈 결과는 짧게만 캐시해 금방 다시 시도할 수 있게 합니다.
const { fetchPopularRelated } = require('../scripts/popular-related.js');

const CACHE_CONTROL = 'public, max-age=0, s-maxage=1800, stale-while-revalidate=3600';
const EMPTY_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=120';
const MEMO_TTL_MS = 30 * 60 * 1000;
const memo = new Map(); // key -> { at, body }
const inflight = new Map(); // key -> Promise<body>

let fetchImpl = fetchPopularRelated; // swapped only by tests

async function getRelated(params) {
  const key = `${params.type}|${params.q}|${params.videoId || ''}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_TTL_MS) return hit.body;
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      // 전체 상한 8초: 원본이 느려도 화면이 오래 기다리지 않게
      const body = await Promise.race([
        fetchImpl(params, { timeoutMs: 6000 }),
        new Promise((r) => setTimeout(() => r({ articles: [], videos: [] }), 8000)),
      ]).catch(() => ({ articles: [], videos: [] }));
      const result = { q: params.q, type: params.type, articles: body.articles || [], videos: body.videos || [] };
      if (result.articles.length || result.videos.length) {
        if (memo.size >= 200) memo.clear();
        memo.set(key, { at: Date.now(), body: result });
      }
      return result;
    })().finally(() => inflight.delete(key)));
  }
  return inflight.get(key);
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
    const type = url.searchParams.get('type') === 'youtube' ? 'youtube' : 'google';
    const v = String(url.searchParams.get('v') || '');
    const videoId = /^[\w-]{11}$/.test(v) ? v : null;
    if (!q) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(400).json({ error: 'q required', articles: [], videos: [] });
    }
    const body = await getRelated({ q, type, videoId });
    const hasAny = body.articles.length || body.videos.length;
    res.setHeader('Cache-Control', hasAny ? CACHE_CONTROL : EMPTY_CACHE_CONTROL);
    res.setHeader('Vercel-CDN-Cache-Control', hasAny
      ? 'public, s-maxage=1800, stale-while-revalidate=3600'
      : 'public, s-maxage=60, stale-while-revalidate=120');
    return res.status(200).json(body);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ articles: [], videos: [] });
  }
};

// Test hooks (not used in production).
module.exports._test = {
  CACHE_CONTROL,
  EMPTY_CACHE_CONTROL,
  clear() { memo.clear(); inflight.clear(); },
  setFetcher(fn) { fetchImpl = fn || fetchPopularRelated; },
};
