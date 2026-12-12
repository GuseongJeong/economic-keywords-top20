// schedule.js — 오늘의 일정 카드 데이터 (공모주·미국 실적·경제지표·배당락).
// 무료·키 없는 소스만 씁니다(2026-12-12 실측):
//   - 국내 공모주: m.stock.naver.com/front-api/market/ipo (청약 일정·상장일)
//   - 미국 실적/경제지표/배당락: api.nasdaq.com/api/calendar/*
// 국내 실적·배당락은 키 없는 신뢰 소스를 찾지 못해 넣지 않습니다
// (DART OpenAPI는 무료 키가 필요해, 키가 생기면 DART_API_KEY로
// 붙일 수 있게 자리만 비워 둡니다). 소스별로 실패하면 그 분류만
// 빠지고, 전부 실패하면 events가 비어 프론트엔드가 솔직하게
// '불러오지 못했습니다'를 표시합니다. 없는 일정은 만들지 않습니다.
const NASDAQ_UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  Referer: 'https://www.nasdaq.com/',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US',
};
const NAVER_UA = { 'User-Agent': 'Mozilla/5.0 Chrome/120.0 Safari/537.36', Referer: 'https://m.stock.naver.com/', Accept: 'application/json' };

function kstDateStr(offsetDays = 0) {
  return new Date(Date.now() + 9 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
}
async function fetchJson(url, headers, timeoutMs = 12000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers, signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}
const clean = (v) => String(v ?? '').replace(/&nbsp;/g, '').trim();

// 국내 공모주: 오늘·내일 청약 중이거나 청약 시작, 오늘·내일 상장.
async function krIpoEvents(today, tomorrow) {
  if (process.env.NAVER_DISABLE === '1') return [];
  const d = await fetchJson('https://m.stock.naver.com/front-api/market/ipo', NAVER_UA, 8000);
  const rows = [...(d?.result?.scheduled || []), ...(d?.result?.listing || [])];
  const events = [];
  for (const x of rows) {
    const name = x.itemName;
    if (!name) continue;
    if (x.poStartDate && x.poEndDate && x.poStartDate <= tomorrow && x.poEndDate >= today) {
      const price = x.poPrice ? `공모가 ${Number(x.poPrice).toLocaleString()}원` : (x.expectedPoStart ? `희망가 ${Number(x.expectedPoStart).toLocaleString()}~${Number(x.expectedPoEnd).toLocaleString()}원` : '');
      events.push({
        date: x.poStartDate <= today ? today : x.poStartDate,
        category: '공모주 청약',
        title: `${name} 청약 ${x.poStartDate.slice(5)}~${x.poEndDate.slice(5)}`,
        detail: [price, x.instituteCompRate ? `기관 경쟁률 ${x.instituteCompRate}:1` : ''].filter(Boolean).join(' · '),
        source: '네이버 증권',
      });
    }
    if (x.lcalDate && (x.lcalDate === today || x.lcalDate === tomorrow)) {
      events.push({ date: x.lcalDate, category: '공모주 상장', title: `${name} 상장`, detail: x.poPrice ? `공모가 ${Number(x.poPrice).toLocaleString()}원` : '', source: '네이버 증권' });
    }
  }
  return events.slice(0, 6);
}

// 미국 실적: 오늘·내일(미국 날짜 기준) 시총 큰 순 + 유니버스 종목 우선.
async function usEarningsEvents(dates, universe) {
  const per = await Promise.all(dates.map(async (date) => {
    const d = await fetchJson(`https://api.nasdaq.com/api/calendar/earnings?date=${date}`, NASDAQ_UA);
    const rows = d?.data?.rows || [];
    return rows.map((r) => ({
      date,
      symbol: r.symbol,
      name: r.name,
      mcap: Number(String(r.marketCap || '').replace(/[^0-9.]/g, '')) || 0,
      time: r.time === 'time-pre-market' ? '장전' : r.time === 'time-after-hours' ? '장후' : '',
      eps: clean(r.epsForecast),
    })).filter((r) => r.symbol && (universe.has(r.symbol) || r.mcap >= 50e9));
  }));
  const all = per.flat().sort((a, b) => (universe.has(b.symbol) - universe.has(a.symbol)) || b.mcap - a.mcap);
  const seen = new Set();
  return all.filter((r) => !seen.has(r.symbol) && seen.add(r.symbol)).slice(0, 6).map((r) => ({
    date: r.date, category: '미국 실적',
    title: `${r.name} (${r.symbol})${r.time ? ' ' + r.time : ''}`,
    detail: r.eps ? `EPS 예상 ${r.eps}` : '',
    source: 'Nasdaq',
  }));
}

const ECON_KEYWORDS = ['CPI', 'PPI', 'PCE', 'GDP', 'FOMC', 'Federal Reserve', 'Interest Rate', 'Employment', 'Unemployment', 'Nonfarm', 'Retail Sales', 'Jobless', 'PMI', 'Consumer Confidence', 'Trade Balance', 'Exports', 'Imports', 'Industrial Production', 'Housing', 'Inflation'];
async function econEvents(dates) {
  const per = await Promise.all(dates.map(async (date) => {
    const d = await fetchJson(`https://api.nasdaq.com/api/calendar/economicevents?date=${date}`, NASDAQ_UA);
    return (d?.data?.rows || [])
      .filter((r) => ['United States', 'South Korea'].includes(r.country))
      .filter((r) => ECON_KEYWORDS.some((k) => String(r.eventName || '').includes(k)))
      .map((r) => ({
        date, category: '경제지표',
        title: `${r.country === 'South Korea' ? '한국' : '미국'} ${clean(r.eventName)}`,
        detail: [clean(r.consensus) ? `예상 ${clean(r.consensus)}` : '', clean(r.previous) ? `이전 ${clean(r.previous)}` : ''].filter(Boolean).join(' · '),
        source: 'Nasdaq',
      }));
  }));
  const seen = new Set();
  return per.flat().filter((e) => { const k = e.date + e.title; return !seen.has(k) && seen.add(k); }).slice(0, 6);
}

// 배당락: 유니버스 종목만 (전체 목록은 수백 개라 의미가 없음).
async function dividendEvents(dates, universe) {
  const per = await Promise.all(dates.map(async (date) => {
    const d = await fetchJson(`https://api.nasdaq.com/api/calendar/dividends?date=${date}`, NASDAQ_UA);
    return (d?.data?.calendar?.rows || [])
      .filter((r) => universe.has(r.symbol))
      .map((r) => ({
        date, category: '배당락',
        title: `${r.companyName} (${r.symbol})`,
        detail: clean(r.dividend_Rate) ? `배당 $${clean(r.dividend_Rate)}` : '',
        source: 'Nasdaq',
      }));
  }));
  return per.flat().slice(0, 4);
}

// {date, events:[{date,category,title,detail,source}], note}
// 분류별 실패는 그 분류만 제외합니다.
async function fetchSchedule(usSymbols = []) {
  const today = kstDateStr(0);
  const tomorrow = kstDateStr(1);
  const universe = new Set(usSymbols);
  const jobs = [
    ['공모주', krIpoEvents(today, tomorrow)],
    ['미국 실적', usEarningsEvents([today, tomorrow], universe)],
    ['경제지표', econEvents([today])],
    ['배당락', dividendEvents([today, tomorrow], universe)],
  ];
  const events = [];
  const okCats = [];
  const results = await Promise.allSettled(jobs.map(([, p]) => p));
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') { okCats.push(jobs[i][0]); events.push(...r.value); }
    else console.log(`schedule: ${jobs[i][0]} failed:`, String(r.reason).slice(0, 120));
  });
  const order = { '공모주 청약': 0, '공모주 상장': 1, '경제지표': 2, '미국 실적': 3, '배당락': 4 };
  events.sort((a, b) => a.date.localeCompare(b.date) || (order[a.category] ?? 9) - (order[b.category] ?? 9));
  console.log(`schedule: ${events.length} events (${okCats.join(',') || 'none'})`);
  return {
    date: today,
    events: events.slice(0, 12),
    categories: okCats,
    note: '국내 공모주는 네이버 증권, 미국 실적·경제지표·배당락은 Nasdaq 캘린더 기준입니다. 미국 일정 날짜는 미국 현지 날짜입니다.',
  };
}

module.exports = { fetchSchedule, kstDateStr };
