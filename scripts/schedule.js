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
function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// 미국 동부시간(ET) 날짜+시각을 한국시간 날짜+시각으로 바꿉니다.
// 서머타임(EDT/EST)은 Intl 시간대 규칙으로 계산합니다.
function tzOffsetMs(timeZone, date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}
function etToKst(etDate, etTime) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(etTime || '').trim());
  if (!m) return null;
  const [y, mo, d] = etDate.split('-').map(Number);
  // ET 벽시계를 UTC로 가정한 뒤 그 시점의 ET 오프셋만큼 되돌립니다(2회 반복해 DST 경계 보정).
  let utcMs = Date.UTC(y, mo - 1, d, +m[1], +m[2]);
  for (let i = 0; i < 2; i++) utcMs = Date.UTC(y, mo - 1, d, +m[1], +m[2]) - tzOffsetMs('America/New_York', new Date(utcMs));
  const kst = new Date(utcMs + 9 * 3600e3);
  return { date: kst.toISOString().slice(0, 10), time: kst.toISOString().slice(11, 16), utcMs };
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
// 표시 날짜는 한국시간 기준입니다. 미국 장전 실적은 한국 같은 날 밤,
// 장후 실적은 한국 다음 날 아침에 나오므로 장후만 날짜를 하루 뒤로 둡니다.
async function usEarningsEvents(dates, universe) {
  const per = await Promise.all(dates.map(async (date) => {
    const d = await fetchJson(`https://api.nasdaq.com/api/calendar/earnings?date=${date}`, NASDAQ_UA);
    const rows = d?.data?.rows || [];
    return rows.map((r) => ({
      date,
      symbol: r.symbol,
      name: r.name,
      mcap: Number(String(r.marketCap || '').replace(/[^0-9.]/g, '')) || 0,
      time: r.time === 'time-pre-market' ? '미국 장전' : r.time === 'time-after-hours' ? '미국 장후' : '',
      afterHours: r.time === 'time-after-hours',
      eps: clean(r.epsForecast),
    })).filter((r) => r.symbol && (universe.has(r.symbol) || r.mcap >= 50e9));
  }));
  const all = per.flat().sort((a, b) => (universe.has(b.symbol) - universe.has(a.symbol)) || b.mcap - a.mcap);
  const seen = new Set();
  return all.filter((r) => !seen.has(r.symbol) && seen.add(r.symbol)).slice(0, 6).map((r) => ({
    date: r.afterHours ? addDays(r.date, 1) : r.date, category: '미국 실적',
    title: `${r.name} (${r.symbol})${r.time ? ' ' + r.time : ''}`,
    detail: r.eps ? `EPS 예상 ${r.eps}` : '',
    source: 'Nasdaq',
  }));
}

const ECON_KEYWORDS = ['CPI', 'PPI', 'PCE', 'GDP', 'FOMC', 'Federal Reserve', 'Interest Rate', 'Employment', 'Unemployment', 'Nonfarm', 'Retail Sales', 'Jobless', 'PMI', 'Consumer Confidence', 'Trade Balance', 'Exports', 'Imports', 'Industrial Production', 'Housing', 'Inflation'];
// Nasdaq 경제지표 API 실측(2026-12-16): date 파라미터보다 하루 앞선
// 미국 동부 날짜의 일정이 돌아옵니다. 예) date=2026-12-16 → 12월 15일
// 미국 일정(PPI 08:30 ET), date=2026-12-17 → 12월 16일 일정(소매판매
// 08:30 ET). 시각 필드(gmt) 값도 GMT가 아니라 미국 동부 시각입니다.
// 그래서 원하는 미국 날짜보다 하루 뒤 날짜로 조회하고, 동부 시각을
// 한국시간으로 바꿔 표시합니다. 한국 지표도 같은 규칙(예: 한국 실업률
// 18:00 ET = 다음 날 08:00 KST)이라 동일하게 변환합니다.
async function econEvents(etDates, kstToday, kstTomorrow) {
  const per = await Promise.all(etDates.map(async (etDate) => {
    const d = await fetchJson(`https://api.nasdaq.com/api/calendar/economicevents?date=${addDays(etDate, 1)}`, NASDAQ_UA);
    return (d?.data?.rows || [])
      .filter((r) => ['United States', 'South Korea'].includes(r.country))
      .filter((r) => ECON_KEYWORDS.some((k) => String(r.eventName || '').includes(k)))
      .map((r) => {
        const kst = etToKst(etDate, r.gmt);
        if (!kst) return null;
        const actual = clean(r.actual);
        return {
          date: kst.date, category: '경제지표', utcMs: kst.utcMs,
          // 같은 이름 지표가 여럿이면(전년 대비·전월 대비) 예상치가 있는 쪽을 남깁니다.
          hasConsensus: clean(r.consensus) ? 1 : 0,
          title: `${r.country === 'South Korea' ? '한국' : '미국'} ${clean(r.eventName)}`,
          detail: [`한국시간 ${kst.time}`, actual ? `실제 ${actual}` : '', clean(r.consensus) ? `예상 ${clean(r.consensus)}` : '', clean(r.previous) ? `이전 ${clean(r.previous)}` : ''].filter(Boolean).join(' · '),
          source: 'Nasdaq',
        };
      })
      .filter(Boolean)
      // 한국시간 오늘·내일 일정만, 이미 한참 지난 발표는 빼고 보여줍니다.
      .filter((e) => (e.date === kstToday || e.date === kstTomorrow) && e.utcMs >= Date.now() - 2 * 3600e3);
  }));
  const seen = new Set();
  return per.flat()
    .sort((a, b) => a.utcMs - b.utcMs || b.hasConsensus - a.hasConsensus)
    .filter((e) => { const k = e.date + e.title; return !seen.has(k) && seen.add(k); })
    .slice(0, 6)
    .map(({ utcMs, hasConsensus, ...e }) => e);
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
    // 경제지표는 미국 날짜 기준 어제~내일을 조회해 한국시간 오늘·내일로 거릅니다.
    ['경제지표', econEvents([addDays(today, -1), today, tomorrow], today, tomorrow)],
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
    note: '미국 일정은 한국시간 날짜로 바꿔 보여줘요.',
  };
}

module.exports = { fetchSchedule, kstDateStr, addDays, etToKst };
