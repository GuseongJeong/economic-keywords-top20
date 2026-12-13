// scorecard.js — 어제 픽 성적표 (관찰 기록, 수익률 마케팅 아님).
// 워크플로가 public/data.json만 커밋하므로 아카이브는 data.json 안에
// picksArchive로 실어 다음 날 실행이 이어받습니다. 매일 그날의 '내일
// 주목' 픽(종목·점수·당시 가격)을 날짜별로 저장하고(같은 날 재실행은
// 그 날짜를 교체, 최근 30일 보관), 다음 새로고침 때 가장 최근 과거
// 날짜의 픽을 오늘 가격과 비교해 상승 종목 수·비율·평균 등락률을
// 집계합니다. 떨어진 종목도 빼지 않고 그대로 셉니다. 채점 결과는 그
// 날짜 항목에 result로 남겨 누적 집계에 씁니다. 순수 함수만 있어
// 단위 테스트가 쉽습니다.
const PICK_SECTIONS = ['krStocks', 'usStocks', 'krEtfs', 'usEtfs'];
// 규칙 스크리닝 섹션(저점 관찰·장기 가치)도 같은 방식으로 기록·채점합니다.
// overall/누적은 기존 '내일 주목' 픽 기준을 유지하고, 스크리닝은
// screenOverall로 따로 집계해 의미가 섞이지 않게 합니다.
const SCREEN_SECTIONS = ['dipKr', 'dipUs', 'longKr', 'longUs'];
const ALL_SECTIONS = [...PICK_SECTIONS, ...SCREEN_SECTIONS];
const ARCHIVE_CAP = 30;
const round2 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);

// 오늘(KST) 날짜 문자열 'YYYY-MM-DD'
function kstDate(now = Date.now()) {
  return new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
}
// generatedAtKST('2026-12-12 20:27:05 KST')에서 날짜만 뽑기
function dateOfGenerated(generatedAtKST) {
  const m = String(generatedAtKST || '').match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function buildArchiveEntry(date, sections) {
  const secs = {};
  for (const key of PICK_SECTIONS) {
    secs[key] = (sections?.[key]?.picks || [])
      .filter((p) => p.symbol && p.price != null)
      .slice(0, 20)
      .map((p) => ({ symbol: p.symbol, name: p.name, score: p.score ?? null, price: p.price }));
  }
  for (const key of SCREEN_SECTIONS) {
    secs[key] = (sections?.[key]?.items || [])
      .filter((p) => p.symbol && p.price != null)
      .slice(0, 20)
      .map((p) => ({ symbol: p.symbol, name: p.name, score: p.score ?? null, price: p.price }));
  }
  return { date, sections: secs };
}

// 날짜 중복 제거(새 항목이 같은 날짜를 교체), 날짜순 정렬, 최근 cap일만.
function mergeArchive(prevArchive, entry, cap = ARCHIVE_CAP) {
  const byDate = new Map();
  for (const e of (Array.isArray(prevArchive) ? prevArchive : [])) {
    if (e && e.date && e.sections) byDate.set(e.date, e);
  }
  if (entry && entry.date) {
    // 같은 날짜 재실행: 픽은 새것으로 교체하되, 이미 채점된 result가
    // 있으면 잃지 않도록 이어받습니다(채점은 과거 날짜에만 붙습니다).
    const old = byDate.get(entry.date);
    byDate.set(entry.date, old?.result && !entry.result ? { ...entry, result: old.result } : entry);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-cap);
}

function statsOf(rows) {
  // rows: [{changePct}] — changePct null인 종목은 집계에서 제외하고 셉니다.
  const scored = rows.filter((r) => r.changePct != null);
  const up = scored.filter((r) => r.changePct > 0).length;
  const down = scored.filter((r) => r.changePct < 0).length;
  const avg = scored.length ? round2(scored.reduce((a, r) => a + r.changePct, 0) / scored.length) : null;
  return {
    count: scored.length, total: rows.length, up, down,
    flat: scored.length - up - down,
    upPct: scored.length ? round2((up / scored.length) * 100) : null,
    avgChangePct: avg,
  };
}

// archive에서 today보다 앞선 가장 최근 날짜를 채점합니다.
// priceBySymbol: {symbol: 오늘 가격}. 가격이 없는 종목은 changePct null로
// 남겨 집계에서 빠지고, 그 수가 total-count로 드러납니다.
// 반환: {status:'pending',...} 또는 {status:'ready', date, sections,
// overall, cumulative, topPicks}. 채점한 날짜 항목에는 result를 남깁니다
// (archive를 직접 수정 — 호출자가 그대로 저장).
function computeScorecard(archive, today, priceBySymbol) {
  const past = (archive || []).filter((e) => e.date < today);
  if (!past.length) {
    return {
      status: 'pending',
      message: '내일부터 어제 픽 성적표가 표시됩니다. 오늘 주목 종목을 기록해 두었어요.',
    };
  }
  const entry = past[past.length - 1];
  const sections = {};
  const allRows = [];
  const screenRows = [];
  for (const key of ALL_SECTIONS) {
    const rows = (entry.sections?.[key] || []).map((p) => {
      const price = priceBySymbol[p.symbol] ?? null;
      const changePct = price != null && p.price ? round2(((price - p.price) / p.price) * 100) : null;
      return { symbol: p.symbol, name: p.name, score: p.score, prevPrice: p.price, price, changePct };
    });
    sections[key] = { ...statsOf(rows), items: rows };
    if (SCREEN_SECTIONS.includes(key)) screenRows.push(...rows);
    else allRows.push(...rows);
  }
  const overall = statsOf(allRows);
  const screenOverall = statsOf(screenRows);
  // 휴장 구간 채점 방지: 픽 가격과 채점 가격 사이에 거래일이 없으면
  // (예: 토·일 픽을 일·월 개장 전 가격과 비교) 전 종목 0%가 됩니다.
  // 이를 성적으로 기록하면 누적 상승 비율이 주말마다 오염되므로,
  // 전 종목 보합이면 채점하지 않고 휴장으로 표시합니다.
  const allFlat = overall.count > 0 && overall.flat === overall.count
    && (screenOverall.count === 0 || screenOverall.flat === screenOverall.count);
  if (allFlat) {
    delete entry.result;
    return {
      status: 'pending',
      message: '휴장일이라 어제 픽 채점을 건너뛰었어요. 다음 거래일 픽부터 채점해요.',
      date: entry.date, scoredOn: today, overall, screenOverall,
    };
  }
  entry.result = { scoredOn: today, overall };
  // 누적: result가 남은 날짜 중 휴장(전 종목 보합) 기록은 제외하고 합산.
  const done = (archive || []).filter((e) => e.result?.overall?.count
    && e.result.overall.flat !== e.result.overall.count);
  const cumCount = done.reduce((a, e) => a + e.result.overall.count, 0);
  const cumUp = done.reduce((a, e) => a + e.result.overall.up, 0);
  const cumAvg = cumCount
    ? round2(done.reduce((a, e) => a + e.result.overall.avgChangePct * e.result.overall.count, 0) / cumCount)
    : null;
  return {
    status: 'ready',
    date: entry.date,        // 픽을 고른 날짜
    scoredOn: today,         // 오늘 가격과 비교한 날짜
    sections, overall, screenOverall,
    cumulative: { days: done.length, count: cumCount, up: cumUp, upPct: cumCount ? round2((cumUp / cumCount) * 100) : null, avgChangePct: cumAvg },
  };
}

module.exports = { PICK_SECTIONS, SCREEN_SECTIONS, ALL_SECTIONS, ARCHIVE_CAP, kstDate, dateOfGenerated, buildArchiveEntry, mergeArchive, computeScorecard, statsOf };
