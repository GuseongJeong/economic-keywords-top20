// fetch-data.js — public sources only, no API keys.
// Fetches Yahoo Finance chart quotes + Yonhap RSS, builds public/data.json.
// Usage: node scripts/fetch-data.js [--out public/data.json]
// If a live source fails, that section keeps the previous data.json (if any)
// or is written with price=null / "확인 불가" — never with invented prices.
const fs = require('fs');
const path = require('path');
const { naverSection, naverQuotes } = require('./naver');
const { RELATED_BY_SYMBOL, isUsSymbol, KR_UNIVERSE, US_UNIVERSE } = require('./related-universe');
const { attachRelatedVideos } = require('./youtube');
const { fetchMarketContext, ruleBriefing } = require('./market-context');
const { fetchUsMarketCaps, applyUsMarketCaps } = require('./us-marketcap');
const { fetchSchedule } = require('./schedule');
const { attachInvestorFlow } = require('./investor-flow');
const { fetchSectors } = require('./sectors');
const { kstDate, dateOfGenerated, buildArchiveEntry, mergeArchive, computeScorecard, gradeTarget, PICK_SECTIONS, ALL_SECTIONS } = require('./scorecard');
const { fetchKrFundamentals, buildDipItems, buildLongItems, DIP_METHOD, LONG_METHOD } = require('./screen-sections');
const { ruleKeywords } = require('./today-keywords');
const { fetchPopularKeywords } = require('./popular-keywords');

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; EconomicKeywordsBot/1.0)', Accept: 'application/json, text/xml, */*' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 선택 데이터용 상한: 약속이 멈춰도 fallback으로 진행 (일일 실행 보호)
function withDeadline(promise, ms, fallback, label) {
  let timer;
  const limit = new Promise((r) => { timer = setTimeout(() => { console.log(`${label}: deadline ${ms}ms exceeded, using fallback`); r(fallback); }, ms); });
  return Promise.race([Promise.resolve(promise).catch(() => fallback), limit]).finally(() => clearTimeout(timer));
}

async function fetchText(url, timeoutMs = 9000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: UA, signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

async function yahooQuote(symbol, koName) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const txt = await fetchText(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10d&interval=1d`);
      const j = JSON.parse(txt);
      const meta = j?.chart?.result?.[0]?.meta;
      const ind = j?.chart?.result?.[0]?.indicators?.quote?.[0];
      if (!meta || meta.regularMarketPrice == null) throw new Error('no price');
      const closes = (ind?.close || []).filter((v) => v != null);
      const vols = (ind?.volume || []).filter((v) => v != null);
      const prev = closes.length >= 2 ? closes[closes.length - 2] : null;
      const price = meta.regularMarketPrice;
      const change = prev ? ((price - prev) / prev) * 100 : (meta.regularMarketChangePercent ?? null);
      const avgVol = vols.length > 1 ? vols.slice(0, -1).reduce((a, b) => a + b, 0) / (vols.length - 1) : null;
      const vol = meta.regularMarketVolume || vols[vols.length - 1] || null;
      return {
        symbol, name: koName || meta.shortName || symbol, englishName: meta.longName || meta.shortName || symbol,
        price: round(price), changePct: change == null ? null : round(change, 2),
        volume: vol, avgVolume: avgVol ? Math.round(avgVol) : null,
        marketCap: meta.marketCap ?? null, tradingValue: (price != null && vol != null) ? Math.round(price * vol) : null,
        currency: meta.currency || '',
      };
    } catch (e) { if (attempt === 1) return null; await sleep(600); }
  }
  return null;
}
const round = (v, d = 0) => v == null ? null : Math.round(v * 10 ** d) / 10 ** d;

// Curated universes (top names by size / liquidity; ranking is computed from live quotes).
const UNIVERSE = {
  krStocks: [
    ['005930.KS','삼성전자'],['000660.KS','SK하이닉스'],['005380.KS','현대차'],['000270.KS','기아'],
    ['035420.KS','NAVER'],['035720.KS','카카오'],['051910.KS','LG화학'],['006400.KS','삼성SDI'],
    ['068270.KS','셀트리온'],['207940.KS','삼성바이오로직스'],['005490.KS','POSCO홀딩스'],['012330.KS','현대모비스'],
    ['055550.KS','신한지주'],['086790.KS','하나금융지주'],['105560.KS','KB금융'],['003670.KS','포스코퓨처엠'],
    ['096770.KS','SK이노베이션'],['017670.KS','SK텔레콤'],['030200.KS','KT'],['042700.KS','한미반도체'],
    ['247540.KS','에코프로비엠'],['086520.KS','에코프로'],['028260.KS','삼성물산'],['034730.KS','SK'],
  ],
  usStocks: [
    ['AAPL','애플'],['MSFT','마이크로소프트'],['NVDA','엔비디아'],['AMZN','아마존'],['GOOGL','알파벳'],
    ['META','메타'],['TSLA','테슬라'],['AVGO','브로드컴'],['AMD','AMD'],['NFLX','넷플릭스'],
    ['JPM','JP모건'],['V','비자'],['MA','마스터카드'],['LLY','일라이릴리'],['AVGO','브로드컴'],
    ['COST','코스트코'],['WMT','월마트'],['ORCL','오라클'],['PLTR','팔란티어'],['MU','마이크론'],
    ['AMAT','어플라이드 머티리얼스'],['QCOM','퀄컴'],['CRM','세일즈포스'],['ADBE','어도비'],
  ],
  krEtfs: [
    ['069500.KS','KODEX 200'],['102110.KS','TIGER 200'],['122630.KS','KODEX 레버리지'],['252670.KS','KODEX 코스닥150레버리지'],
    ['114800.KS','KODEX 인버스'],['229200.KS','KODEX 코스닥150'],['091160.KS','KODEX 반도체'],['091170.KS','KODEX 은행'],
    ['069660.KS','KOSEF 200'],['148070.KS','TIGER 코스닥150'],['305540.KS','TIGER 2차전지TOP10'],['157450.KS','TIGER Fn반도체TOP10'],
    ['381170.KS','TIGER 미국나스닥100'],['360750.KS','TIGER 미국S&P500'],['292050.KS','TIGER 미국배당다우존스'],['133690.KS','TIGER 미국달러선물레버리지'],
    ['069610.KS','KODEX 코스닥150선물인버스'],['245360.KS','KODEX 미국S&P500'],['379780.KS','KODEX 미국나스닥100TR'],['153130.KS','KODEX 단기채권'],
    ['102970.KS','KODEX 골드선물(H)'],['132030.KS','KODEX 자동차'],['117700.KS','KODEX 건설'],['139260.KS','TIGER 200 IT'],
  ],
  usEtfs: [
    ['SPY','SPDR S&P 500'],['QQQ','Invesco QQQ'],['VOO','Vanguard S&P 500'],['IWM','iShares Russell 2000'],
    ['DIA','SPDR Dow Jones'],['VTI','Vanguard Total Stock'],['ARKK','ARK Innovation'],['XLK','Technology Select'],
    ['XLF','Financial Select'],['XLE','Energy Select'],['SMH','VanEck Semiconductor'],['SOXX','iShares Semiconductor'],
    ['XLV','Health Care Select'],['XLU','Utilities Select'],['GLD','SPDR Gold'],['TLT','iShares 20+ Year Treasury'],
    ['EEM','iShares MSCI Emerging'],['VEA','Vanguard FTSE Developed'],['SCHD','Schwab US Dividend'],['VGT','Vanguard Information Tech'],
    ['IBIT','iShares Bitcoin Trust'],['BND','Vanguard Total Bond'],['XBI','SPDR S&P Biotech'],['KWEB','KraneShares CSI China Internet'],
  ],
};
// de-duplicate symbols (AVGO listed twice above by mistake)
for (const k of Object.keys(UNIVERSE)) {
  const seen = new Set(); UNIVERSE[k] = UNIVERSE[k].filter(([s]) => !seen.has(s) && seen.add(s));
}

function parseRss(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const tag = (t) => { const x = b.match(new RegExp(`<${t}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`)); return x ? x[1].trim() : ''; };
    const title = tag('title'); const link = tag('link'); const pub = tag('pubDate') || tag('dc:date');
    if (title) items.push({ title, link, pubDate: pub });
  }
  return items;
}
async function fetchRss(url) { try { return parseRss(await fetchText(url, 9000)); } catch { return []; } }

// Keyword -> related Korean stocks (by symbol; change filled in from KR quotes)
const RELATED = {
  '반도체': ['005930.KS','000660.KS','042700.KS'], 'AI': ['005930.KS','000660.KS','035420.KS'],
  '인공지능': ['005930.KS','000660.KS','035420.KS'], '자동차': ['005380.KS','000270.KS','012330.KS'],
  '전기차': ['005380.KS','000270.KS','003670.KS'], '배터리': ['051910.KS','006400.KS','003670.KS','247540.KS'],
  '바이오': ['068270.KS','207940.KS'], '금융': ['105560.KS','055550.KS','086790.KS'],
  '은행': ['105560.KS','055550.KS','086790.KS'], '통신': ['017670.KS','030200.KS','032640.KS'],
  '인터넷': ['035420.KS','035720.KS'], '플랫폼': ['035420.KS','035720.KS'],
  '조선': ['009540.KS','042660.KS'], '방산': ['047810.KS','064350.KS'],
  '에너지': ['096770.KS','015760.KS'], '전력': ['015760.KS','006400.KS'],
  '중국': ['005930.KS','000660.KS','005380.KS'], '미국': ['005930.KS','000660.KS','035420.KS'],
  '금리': ['105560.KS','055550.KS','086790.KS'], '환율': ['005930.KS','005380.KS','000660.KS'],
  '코스피': ['005930.KS','000660.KS','005380.KS'], '원유': ['096770.KS','005380.KS'],
};
function relatedStocksFor(text, krBySymbol) {
  for (const [kw, syms] of Object.entries(RELATED)) if (text.includes(kw)) return syms.map((s) => krBySymbol[s]).filter(Boolean).map((q) => ({ symbol: q.symbol, name: q.name, changePct: q.changePct }));
  return ['005930.KS','000660.KS','005380.KS'].map((s) => krBySymbol[s]).filter(Boolean).map((q) => ({ symbol: q.symbol, name: q.name, changePct: q.changePct }));
}
function newsFor(text, headlines) {
  const keys = text.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length >= 2);
  const scored = headlines.map((h) => ({ ...h, s: keys.filter((k) => h.title.includes(k)).length })).filter((h) => h.s > 0).sort((a, b) => b.s - a.s);
  return scored.slice(0, 3).map(({ title, link, pubDate }) => ({ title, link, pubDate }));
}

function scorePick(q, headlines, allText) {
  const ch = q.changePct ?? 0;
  const volRatio = q.avgVolume && q.volume ? q.volume / q.avgVolume : 1;
  let score = 55 + Math.min(25, Math.max(-15, ch * 6)) + Math.min(10, Math.max(0, (volRatio - 1) * 10));
  const matched = newsFor(q.name, headlines);
  if (matched.length) score += 5;
  score = Math.max(30, Math.min(98, Math.round(score)));
  const tags = [];
  if (ch >= 2) tags.push('상승 모멘텀'); if (ch <= -2) tags.push('조정 후 반등 주목');
  if (volRatio > 1.3) tags.push('거래량 급증'); if (matched.length) tags.push('뉴스 재료');
  if (!tags.length) tags.push('관심 종목');
  const reason = `${q.name}은(는) 전일 대비 ${ch == null ? '변동 확인 불가' : (ch >= 0 ? '+' : '') + ch + '%'}이며, 거래량은 평균 대비 ${volRatio ? Math.round(volRatio * 100) / 100 + '배' : '확인 불가'}입니다.` + (matched.length ? ` 관련 뉴스: ${matched[0].title}` : ' 관련 뉴스는 헤드라인에서 직접 확인된 것이 없어, 테마·수급 흐름 위주로 봐야 합니다.');
  const risk = ch >= 3 ? '단기 급등 후 차익 매물이 나올 수 있어 변동성이 큽니다. 분할 접근과 손절 기준을 미리 정하세요.'
    : '뉴스 재료가 소멸하거나 시장 전체가 흔들리면 함께 떨어질 수 있습니다. 비중 조절이 필요합니다.';
  return { symbol: q.symbol, name: q.name, price: q.price, changePct: q.changePct, volume: q.volume, avgVolume: q.avgVolume ?? null, marketCap: q.marketCap ?? null, tradingValue: q.tradingValue ?? null, currency: q.currency || '', ...(q.investorFlow ? { investorFlow: q.investorFlow } : {}), score, tags, reason, risk, relatedNews: matched };
}

async function fetchSection(key, sortBy) {
  const list = UNIVERSE[key];
  const out = [];
  for (let i = 0; i < list.length; i += 6) {
    const chunk = list.slice(i, i + 6);
    out.push(...(await Promise.all(chunk.map(([s, ko]) => yahooQuote(s, ko)))));
    await sleep(150);
  }
  const ok = out.filter(Boolean);
  if (sortBy === 'marketCap') ok.sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0));
  else if (sortBy === 'volume') ok.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  else if (sortBy === 'tradingValue') ok.sort((a, b) => ((b.price ?? 0) * (b.volume ?? 0)) - ((a.price ?? 0) * (a.volume ?? 0)));
  return { items: ok.slice(0, 20), fetched: ok.length, universe: list.length, all: ok };
}

async function main() {
  const outPath = process.argv[2] || 'public/data.json';
  // 전체 워치독: 5분을 넘기면 강제 종료. 이번 실행에서 data.json이
  // 이미 쓰였으면 성공(0), 아니면 실패(1)로 끝내 워크플로가 매달리지 않게.
  const startedAt = Date.now();
  const watchdog = setTimeout(() => {
    let wrote = false;
    try { wrote = fs.statSync(outPath).mtimeMs >= startedAt; } catch {}
    console.log(`watchdog: 300s exceeded, data written=${wrote}, exiting`);
    process.exit(wrote ? 0 : 1);
  }, 300000);
  watchdog.unref?.();
  const prev = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : null;
  const generatedAt = new Date().toISOString();
  const [eco, world] = await Promise.all([fetchRss('https://www.yna.co.kr/rss/economy.xml'), fetchRss('https://www.yna.co.kr/rss/international.xml')]);
  const headlines = [...eco, ...world];
  const allText = headlines.map((h) => h.title).join(' ');
  // Related YouTube videos (no API key): start now so the 40 search-page
  // fetches overlap the stock fetches below. Any failure leaves
  // relatedVideos empty and the frontend shows a search link instead.
  const economyItems = eco.slice(0, 20).map((h) => ({ ...h, relatedVideos: [] }));
  const worldItems = world.slice(0, 20).map((h) => ({ ...h, relatedVideos: [] }));
  const ytPromise = withDeadline(attachRelatedVideos([...economyItems, ...worldItems], { concurrency: 5, timeoutMs: 5000, deadlineMs: 25000 }), 35000, 0, 'youtube');
  // Market context strip (indices/FX/rates/commodities) overlaps too.
  const schedulePromise = withDeadline(fetchSchedule([...UNIVERSE.usStocks, ...UNIVERSE.usEtfs].map(([s]) => s)), 25000, null, 'schedule');
  const usCapPromise = withDeadline(fetchUsMarketCaps([...UNIVERSE.usStocks, ...UNIVERSE.usEtfs].map(([s]) => s).concat(US_UNIVERSE.map((x) => x.symbol))), 40000, {}, 'us-marketcap');
  // 저점/장기 스크리닝 후보: 국내 87종목 지표+시세, 해외 후보 중
  // usStocks 유니버스에 없는 종목의 Yahoo 시세. 전부 겹쳐서 가져옵니다.
  const krFundPromise = withDeadline(fetchKrFundamentals(KR_UNIVERSE.map((x) => x.symbol)), 40000, {}, 'kr-fundamentals');
  const krScreenQuotesPromise = withDeadline(naverQuotes(KR_UNIVERSE.map((x) => x.symbol)), 30000, {}, 'kr-screen-quotes');
  const usExtraSymbols = US_UNIVERSE.filter((x) => !UNIVERSE.usStocks.some(([s]) => s === x.symbol));
  const usExtraPromise = Promise.all(usExtraSymbols.map(async (x) => [x.symbol, await yahooQuote(x.symbol, x.name)])).catch(() => []);
  const ctxPromise = withDeadline(fetchMarketContext(), 25000, [], 'market-context');
  const sectorsPromise = withDeadline(fetchSectors(), 20000, null, 'sectors');
  const popularPromise = withDeadline(fetchPopularKeywords({ timeoutMs: 7000, budgetMs: 15000 }), 18000, null, 'popular');
  // Korean sections: Naver first (real market cap), Yahoo fallback.
  // naverSection throws on any failure; an empty result also falls back.
  async function krWithFallback(key, sortBy) {
    try {
      const n = await naverSection(UNIVERSE[key], sortBy);
      if (n.items.length) return { ...n, source: 'naver' };
      console.log(`naver ${key}: empty, falling back to Yahoo`);
    } catch (e) { console.log(`naver ${key} failed, falling back to Yahoo:`, String(e).slice(0, 150)); }
    return { ...(await fetchSection(key, sortBy)), source: 'yahoo' };
  }
  const [kr, us, krEtf, usEtf] = await Promise.all([
    krWithFallback('krStocks', 'marketCap'), fetchSection('usStocks', 'volume'),
    krWithFallback('krEtfs', 'tradingValue'), fetchSection('usEtfs', 'volume'),
  ]);
  const usCaps = await usCapPromise;
  applyUsMarketCaps(us.items, usCaps);
  applyUsMarketCaps(usEtf.items, usCaps);
  const investorFlow = await withDeadline(attachInvestorFlow(kr.items), 25000, null, 'investor-flow');
  // 저점 근접·반등 관찰 + 장기 가치 관찰 (규칙 스크리닝, AI 아님)
  const [krFund, krScreenQuotes, usExtra] = await Promise.all([krFundPromise, krScreenQuotesPromise, usExtraPromise]);
  const krItemBy = Object.fromEntries(kr.items.map((q) => [q.symbol, q]));
  const krCandidates = KR_UNIVERSE.map((x) => {
    const q = krScreenQuotes[x.symbol] || krItemBy[x.symbol] || {};
    return { symbol: x.symbol, name: x.name, price: q.price ?? null, changePct: q.changePct ?? null,
      currency: 'KRW', marketCap: q.marketCap ?? null, tradingValue: q.tradingValue ?? null,
      volume: q.volume ?? null, avgVolume: krItemBy[x.symbol]?.avgVolume ?? null, fund: krFund[x.symbol] || null };
  });
  const usQuoteBy = Object.fromEntries([...(us.all || us.items), ...usExtra.map(([, q]) => q).filter(Boolean)].map((q) => [q.symbol, q]));
  const usCandidates = US_UNIVERSE.map((x) => {
    const q = usQuoteBy[x.symbol] || {};
    return { symbol: x.symbol, name: x.name, price: q.price ?? null, changePct: q.changePct ?? null,
      currency: 'USD', marketCap: usCaps[x.symbol]?.marketCap ?? q.marketCap ?? null,
      tradingValue: q.tradingValue ?? null, volume: q.volume ?? null, avgVolume: q.avgVolume ?? null,
      fund: usCaps[x.symbol]?.fund || null };
  });
  const dipKr = buildDipItems(krCandidates, { isUs: false });
  const dipUs = buildDipItems(usCandidates, { isUs: true });
  const longKr = buildLongItems(krCandidates, { headlines });
  const longUs = buildLongItems(usCandidates, { headlines });
  console.log(`screen: dipKr ${dipKr.items.length}/${dipKr.screened} dipUs ${dipUs.items.length}/${dipUs.screened} longKr ${longKr.items.length}/${longKr.screened} longUs ${longUs.items.length}/${longUs.screened}`);
  const krSourceName = (kr.source === 'naver' || krEtf.source === 'naver') ? 'naver' : 'yahoo';
  const krBySymbol = Object.fromEntries(kr.items.map((q) => [q.symbol, q]));
  for (const it of [...economyItems, ...worldItems]) it.relatedStocks = relatedStocksFor(it.title, krBySymbol);
  const ytCount = await ytPromise;
  console.log(`youtube: related videos on ${ytCount}/${economyItems.length + worldItems.length} headlines`);
  const marketContext = await ctxPromise;
  const pick = (sec) => sec.items.slice().sort((a, b) => (scorePick(b, headlines, allText).score - scorePick(a, headlines, allText).score)).slice(0, 20).map((q) => scorePick(q, headlines, allText));
  const pickOrPrev = (key, fn) => { const v = fn(); return v.length ? v : (prev?.sections?.[key]?.picks || []); };
  const itemsOrPrev = (key, items) => items.length ? items : (prev?.sections?.[key]?.items || []);
  const data = {
    generatedAt, generatedAtKST: new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 19) + ' KST',
    picksSource: 'rule', // 'gemini'/'groq'/'mistral' once analyze-picks.js replaces picks with AI-written ones
    sources: { stocks: krSourceName === 'naver' ? '네이버 증권 (국내주식·ETF) / Yahoo Finance (해외주식·ETF)' : 'Yahoo Finance (query1.finance.yahoo.com)', news: '연합뉴스 RSS (yna.co.kr/rss/economy.xml, international.xml)', youtube: 'YouTube 검색 (관련 영상, 키 없음)' },
    sections: {
      krStocks: { title: '오늘의 국내주식(국장)', sort: '시가총액 상위', orderingNote: kr.source === 'naver' ? '네이버 증권 실시간 시세 기준 시가총액 상위 20개입니다.' : 'Yahoo 차트 응답에는 시가총액이 없어, 대형주 유니버스 안에서 시총이 확인되는 종목 순으로 정렬하고 나머지는 유니버스 순서를 유지합니다.', items: itemsOrPrev('krStocks', kr.items), picks: pickOrPrev('krStocks', () => pick(kr)) },
      usStocks: { title: '오늘의 해외주식(미장)', sort: '거래량 상위', items: itemsOrPrev('usStocks', us.items), picks: pickOrPrev('usStocks', () => pick(us)) },
      krEtfs: { title: '오늘의 ETF(국장)', sort: '거래대금 상위', items: itemsOrPrev('krEtfs', krEtf.items), picks: pickOrPrev('krEtfs', () => pick(krEtf)) },
      usEtfs: { title: '오늘의 ETF(미장)', sort: '거래량 상위', items: itemsOrPrev('usEtfs', usEtf.items), picks: pickOrPrev('usEtfs', () => pick(usEtf)) },
      dipKr: { title: '저점 근접 · 반등 관찰 (국장)', sort: '관찰 점수 상위', method: DIP_METHOD, screened: dipKr.screened, items: itemsOrPrev('dipKr', dipKr.items) },
      dipUs: { title: '저점 근접 · 반등 관찰 (미장)', sort: '관찰 점수 상위', method: DIP_METHOD, screened: dipUs.screened, items: itemsOrPrev('dipUs', dipUs.items) },
      longKr: { title: '장기 가치 관찰 (국장)', sort: '가치 점수 상위', method: LONG_METHOD, screened: longKr.screened, items: itemsOrPrev('longKr', longKr.items) },
      longUs: { title: '장기 가치 관찰 (미장)', sort: '가치 점수 상위', method: LONG_METHOD, screened: longUs.screened, items: itemsOrPrev('longUs', longUs.items) },
      economy: { title: '오늘의 경제키워드', items: economyItems },
      world: { title: '오늘의 세계주요뉴스', items: worldItems },
    },
    fetchStats: { krStocks: kr.fetched, usStocks: us.fetched, krEtfs: krEtf.fetched, usEtfs: usEtf.fetched, economyRss: eco.length, worldRss: world.length, youtubeHeadlines: ytCount, marketContextItems: marketContext.length, dipKr: dipKr.items.length, dipUs: dipUs.items.length, longKr: longKr.items.length, longUs: longUs.items.length },
    marketContext,
    note: '가격·등락률은 네이버 증권(국내주식·ETF) / Yahoo Finance(해외주식·ETF) 기준, 뉴스 제목은 연합뉴스 RSS 기준입니다. 내일 주목은 가능성 신호이며 상승을 보장하지 않습니다.',
  };
  // Rule briefing first; analyze-picks.js overwrites it with an AI one
  // when a key is present and the call succeeds.
  data.briefing = ruleBriefing(data);
  // 오늘의 키워드 (규칙 예비): analyze-picks.js가 AI 키워드로 덮어씁니다.
  try { data.todayKeywords = ruleKeywords(data); } catch (e) { console.log('rule keywords skipped:', String(e).slice(0, 150)); }
  data.schedule = await schedulePromise;
  // 오늘의 인기 키워드 (구글 급상승 + 유튜브 인기 동영상). 실패한
  // 목록은 이전 data.json 값을 이어서 보여줍니다.
  const popular = await popularPromise;
  data.popularKeywords = {
    google: popular?.google?.length ? popular.google : (prev?.popularKeywords?.google || []),
    youtube: popular?.youtube?.length ? popular.youtube : (prev?.popularKeywords?.youtube || []),
    source: popular?.source || prev?.popularKeywords?.source || { google: null, youtube: null },
    generatedAt: popular?.generatedAt || prev?.popularKeywords?.generatedAt || null,
  };
  console.log(`popular: google ${data.popularKeywords.google.length} (${data.popularKeywords.source.google}) youtube ${data.popularKeywords.youtube.length} (${data.popularKeywords.source.youtube})`);
  data.investorFlow = investorFlow;
  data.sectors = await sectorsPromise;
  // Keep previous picks under their old keys for fallback use (harmless, ignored by the app).
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(data, null, 2));
  console.log(`wrote ${outPath} — fetched kr=${kr.fetched} us=${us.fetched} krEtf=${krEtf.fetched} usEtf=${usEtf.fetched} eco=${eco.length} world=${world.length}`);
  // AI picks (optional): if any of GEMINI_API_KEY / GROQ_API_KEY /
  // MISTRAL_API_KEY is set, replace rule-based picks with AI-written
  // ones (Gemini → Groq → Mistral) in the same shape. analyze-picks.js exits 0
  // and leaves the file untouched on any failure / missing key, so the
  // daily refresh never fails because of AI.
  if (process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.MISTRAL_API_KEY) {
    try {
      const { spawnSync } = require('child_process');
      const r = spawnSync(process.execPath, [path.join(__dirname, 'analyze-picks.js'), outPath], { encoding: 'utf8', timeout: 150000, killSignal: 'SIGKILL', env: process.env });
      if (r.stdout) console.log(r.stdout.trim());
      if (r.stderr) console.log('analyze-picks stderr:', r.stderr.slice(0, 500));
    } catch (e) { console.log('analyze-picks skipped:', String(e).slice(0, 200)); }
  } else {
    console.log('analyze-picks skipped: no GEMINI_API_KEY, GROQ_API_KEY or MISTRAL_API_KEY (rule-based picks kept)');
  }
  // Fill changePct for Gemini-picked related stocks whose symbols are
  // outside the section-1 universe (no quote yet): Naver batch first,
  // Yahoo per-symbol fallback. Symbols with no quote anywhere are
  // dropped; a headline left with none gets its rule-based list back
  // (from the in-memory pre-AI data). No-key runs skip this: rule-based
  // related stocks already have changePct filled in.
  // `saved` is the on-disk data (possibly AI-modified); `ruleData` is the
  // in-memory pre-AI data. Mutates + returns saved. Exported for tests.
  try {
    const saved = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    await fillRelatedQuotes(saved, data);
    // 주목 종목 성적표: archive today's final picks (AI or rule) inside
    // data.json — the workflow commits only this file, so the archive
    // rides along and tomorrow's run scores it. Seed from the previous
    // data.json picks when no archive exists yet (first run of this
    // code), so history starts immediately instead of a day later.
    try {
      const today = kstDate();
      let archive = Array.isArray(prev?.picksArchive) ? prev.picksArchive : [];
      if (!archive.length && prev?.sections) {
        const prevDate = dateOfGenerated(prev.generatedAtKST);
        if (prevDate) archive = mergeArchive(archive, buildArchiveEntry(prevDate, prev.sections));
      }
      archive = mergeArchive(archive, buildArchiveEntry(today, saved.sections));
      // Today's prices for scoring: everything already fetched, plus
      // quotes for yesterday's picks that fell out of today's sections.
      const priceBySymbol = {};
      for (const key of ALL_SECTIONS) {
        for (const q of [...(saved.sections[key]?.items || []), ...(saved.sections[key]?.picks || [])]) {
          if (q.symbol && q.price != null) priceBySymbol[q.symbol] = q.price;
        }
      }
      // 채점 대상은 공정성 규칙(평일 픽 + 장 두 번 경과)을 통과한
      // 가장 최근 날짜 — 주말 픽이나 어제 픽이 대상이 아닐 수 있어
      // 가격 조회도 같은 대상 기준으로 합니다.
      const target = gradeTarget(archive, today);
      if (target) {
        const need = new Set();
        for (const key of ALL_SECTIONS) for (const p of (target.sections[key] || [])) {
          if (priceBySymbol[p.symbol] == null) need.add(p.symbol);
        }
        if (need.size) {
          const krNeed = [...need].filter((s) => !isUsSymbol(s));
          try {
            if (krNeed.length) {
              const q = await naverQuotes(krNeed);
              for (const [s, v] of Object.entries(q)) if (v.price != null) priceBySymbol[s] = v.price;
            }
          } catch (e) { console.log('scorecard: naver quotes failed, Yahoo fallback:', String(e).slice(0, 120)); }
          const missing = [...need].filter((s) => priceBySymbol[s] == null);
          for (let i = 0; i < missing.length; i += 6) {
            await Promise.all(missing.slice(i, i + 6).map(async (s) => {
              const q = await yahooQuote(s, RELATED_BY_SYMBOL[s]?.name || s);
              if (q?.price != null) priceBySymbol[s] = q.price;
            }));
          }
        }
      }
      saved.scorecard = computeScorecard(archive, today, priceBySymbol);
      saved.picksArchive = archive;
      console.log(`scorecard: ${saved.scorecard.status}${saved.scorecard.status === 'ready' ? ` (${saved.scorecard.date} 픽, 상승 ${saved.scorecard.overall.up}/${saved.scorecard.overall.count}, 평균 ${saved.scorecard.overall.avgChangePct}%)` : ''}, archive ${archive.length}일`);
    } catch (e) { console.log('scorecard skipped:', String(e).slice(0, 200)); }
    fs.writeFileSync(outPath, JSON.stringify(saved, null, 2));
  } catch (e) { console.log('related quotes fill skipped:', String(e).slice(0, 200)); }
}

async function fillRelatedQuotes(saved, ruleData) {
  const need = new Set();
  for (const key of ['economy', 'world']) for (const it of (saved.sections?.[key]?.items || [])) for (const s of (it.relatedStocks || [])) if (s.changePct == null && s.symbol) need.add(s.symbol);
  for (const kw of (saved.todayKeywords?.items || [])) for (const s of (kw.relatedStocks || [])) if (s.changePct == null && s.symbol) need.add(s.symbol);
  if (!need.size) return { filled: 0, restored: 0 };
  const quotes = {};
  // Naver realtime only serves Korean symbols (.KS/.KQ) — US symbols go
  // straight to Yahoo. Splitting avoids useless Naver calls for tickers
  // like NVDA that Naver can never quote.
  const krNeed = [...need].filter((s) => !isUsSymbol(s));
  const usNeed = [...need].filter(isUsSymbol);
  try { if (krNeed.length) Object.assign(quotes, await naverQuotes(krNeed)); } catch (e) { console.log('related quotes: naver failed, Yahoo fallback:', String(e).slice(0, 120)); }
  const missing = [...need].filter((s) => !quotes[s]);
  for (let i = 0; i < missing.length; i += 6) {
    await Promise.all(missing.slice(i, i + 6).map(async (s) => { const q = await yahooQuote(s, RELATED_BY_SYMBOL[s]?.name || s); if (q) quotes[s] = q; }));
  }
  let filled = 0, restored = 0;
  for (const key of ['economy', 'world']) {
    saved.sections[key].items.forEach((it, idx) => {
      const kept = (it.relatedStocks || []).filter((s) => {
        if (quotes[s.symbol]) {
          s.changePct = quotes[s.symbol].changePct;
          if (quotes[s.symbol].price != null) s.price = quotes[s.symbol].price;
          // Naver quotes carry no currency field; Yahoo returns USD/KRW.
          s.currency = quotes[s.symbol].currency || (isUsSymbol(s.symbol) ? 'USD' : 'KRW');
          filled++; return true;
        }
        return s.changePct != null; // keep entries that already had a change
      });
      it.relatedStocks = kept.length ? kept : (ruleData.sections[key].items[idx]?.relatedStocks || []);
      if (!kept.length) restored++;
    });
  }
  // 오늘의 키워드 관련 종목도 같은 방식으로 채웁니다.
  (saved.todayKeywords?.items || []).forEach((kw, idx) => {
    const kept = (kw.relatedStocks || []).filter((s) => {
      if (quotes[s.symbol]) {
        s.changePct = quotes[s.symbol].changePct;
        if (quotes[s.symbol].price != null) s.price = quotes[s.symbol].price;
        s.currency = quotes[s.symbol].currency || (isUsSymbol(s.symbol) ? 'USD' : 'KRW');
        filled++; return true;
      }
      return s.changePct != null;
    });
    kw.relatedStocks = kept.length ? kept : (ruleData.todayKeywords?.items?.[idx]?.relatedStocks || []);
    if (!kept.length) restored++;
  });
  console.log(`related quotes: filled ${filled}, restored rule-based for ${restored} headlines`);
  return { filled, restored };
}
if (require.main === module) main()
  .then(() => process.exit(0)) // 멈춘 선택 fetch가 프로세스를 붙잡지 않게
  .catch((e) => { console.error(e); process.exit(1); });
module.exports = { main, fillRelatedQuotes };
