// scorecard.js — 주목 종목 성적표 (관찰 기록, 수익률 마케팅 아님).
// 워크플로가 public/data.json만 커밋하므로 아카이브는 data.json 안에
// picksArchive로 실어 다음 날 실행이 이어받습니다. 매일 그날의 '내일
// 주목' 픽(종목·점수·당시 가격)을 날짜별로 저장하고(같은 날 재실행은
// 그 날짜를 교체, 최근 30일 보관), 공정하게 채점할 수 있을 때 상승
// 종목 수·비율·평균 등락률을 집계합니다. 떨어진 종목도 빼지 않고
// 그대로 셉니다. 채점 결과는 그 날짜 항목에 result로 남겨 누적
// 집계에 씁니다. 순수 함수만 있어 단위 테스트가 쉽습니다.
//
// 채점 공정성 규칙 (2026-12-14):
// - 새로고침은 아침(장 시작 전)에 돕니다. 픽을 고른 다음 날 아침
//   가격으로 채점하면 장이 하루도 지나지 않은 상태라 불공정합니다
//   (예: 일요일 픽을 월요일 개장 전 가격으로 채점해 상승 0/80).
// - 그래서 평일 픽은 장이 두 번 지난 뒤 아침부터 채점합니다.
//   월요일 픽 → 월·화 장이 끝난 수요일 아침 채점, 금요일 픽 →
//   금·월 장이 끝난 화요일 아침 채점. 채점 시점 가격은 직전
//   거래일 종가를 반영하므로, 모든 픽이 같은 기간으로 비교됩니다.
// - 토·일 픽은 채점 대상에서 제외합니다. 주말 픽의 기준 가격은
//   금요일 종가와 같아, 월요일 개장 전과 비교하면 전부 보합이
//   되기 때문입니다. 누적 집계에도 넣지 않습니다.
// - 옛 규칙으로 이미 채점된 불공정 기록(주말 픽, 이틀 미만 간격,
//   전 종목 보합)은 누적에서 제외하고, 평일 픽이면 result를 지워
//   공정하게 다시 채점할 수 있게 합니다.
const PICK_SECTIONS = ['krStocks', 'usStocks', 'krEtfs', 'usEtfs'];
// 규칙 스크리닝 섹션(저점 관찰·장기 가치)도 같은 방식으로 기록·채점합니다.
// overall/누적은 기존 '내일 주목' 픽 기준을 유지하고, 스크리닝은
// screenOverall로 따로 집계해 의미가 섞이지 않게 합니다.
const SCREEN_SECTIONS = ['dipKr', 'dipUs', 'longKr', 'longUs'];
const ALL_SECTIONS = [...PICK_SECTIONS, ...SCREEN_SECTIONS];
const ARCHIVE_CAP = 30;
// 채점까지 지나야 하는 최소 거래일 수(평일 기준). 픽 기준 가격은
// 고른 날 개장 전(직전 종가)이고 채점 가격은 채점일 개장 전(직전
// 종가)이라, 그 사이에 낀 평일이 곧 반영된 장의 횟수입니다.
const MIN_SESSIONS = 2;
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
// 'YYYY-MM-DD' → UTC 자정 epoch. 날짜 문자열 자체가 KST 달력 날짜라
// UTC로 파싱해도 요일·간격 계산은 그대로 맞습니다.
function parseDate(date) {
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}
function isWeekendDate(date) {
  const t = parseDate(date);
  if (t == null) return false;
  const day = new Date(t).getUTCDay();
  return day === 0 || day === 6;
}
function dayGap(fromDate, toDate) {
  const a = parseDate(fromDate), b = parseDate(toDate);
  return a == null || b == null ? null : Math.round((b - a) / 86400e3);
}
// 픽 날짜부터 채점 전날까지의 평일 수 = 가격에 반영된 장의 횟수.
// (공휴일 평일은 셀 수 없어 전 종목 보합 가드가 함께 막습니다.)
function sessionsElapsed(pickDate, gradeDate) {
  const a = parseDate(pickDate), b = parseDate(gradeDate);
  if (a == null || b == null || b <= a) return 0;
  let n = 0;
  for (let t = a; t < b; t += 86400e3) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) n++;
  }
  return n;
}
// 이 날짜 픽을 today 아침에 채점해도 공정한가: 평일 픽 + 장 두 번 경과.
function isGradeable(entry, today) {
  if (!entry?.date || isWeekendDate(entry.date)) return false;
  return sessionsElapsed(entry.date, today) >= MIN_SESSIONS;
}
// 채점 대상: 공정하게 채점할 수 있는 가장 최근 날짜 항목.
function gradeTarget(archive, today) {
  const eligible = (archive || []).filter((e) => isGradeable(e, today));
  return eligible.length ? eligible[eligible.length - 1] : null;
}
// 옛 규칙의 불공정 채점 기록 정리: 주말 픽·이틀 미만 간격·전 종목
// 보합 result는 지웁니다(평일 픽은 공정하게 다시 채점됩니다).
function sanitizeArchive(archive) {
  for (const e of (archive || [])) {
    if (!e?.result) continue;
    const o = e.result.overall;
    if (isWeekendDate(e.date) || sessionsElapsed(e.date, e.result.scoredOn) < MIN_SESSIONS
      || !o?.count || o.flat === o.count) {
      delete e.result;
    }
  }
  return archive;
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

// archive에서 공정하게 채점할 수 있는 가장 최근 날짜를 채점합니다.
// priceBySymbol: {symbol: 오늘 가격}. 가격이 없는 종목은 changePct null로
// 남겨 집계에서 빠지고, 그 수가 total-count로 드러납니다.
// 반환: {status:'pending',...} 또는 {status:'ready', date, sections,
// overall, cumulative, topPicks}. 채점한 날짜 항목에는 result를 남깁니다
// (archive를 직접 수정 — 호출자가 그대로 저장).
function computeScorecard(archive, today, priceBySymbol) {
  sanitizeArchive(archive);
  const entry = gradeTarget(archive, today);
  if (!entry) {
    return {
      status: 'pending',
      message: '주목 종목은 장이 하루 지난 뒤 채점해요. 채점 결과가 나오면 여기에 보여줘요.',
    };
  }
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
  // (긴 연휴 등) 전 종목 0%가 됩니다. 이를 성적으로 기록하면 누적
  // 상승 비율이 오염되므로, 전 종목 보합이면 채점하지 않고 다음
  // 새로고침 때 다시 시도합니다(result를 남기지 않음).
  const allFlat = overall.count > 0 && overall.flat === overall.count
    && (screenOverall.count === 0 || screenOverall.flat === screenOverall.count);
  if (allFlat) {
    delete entry.result;
    return {
      status: 'pending',
      message: '장이 쉬는 날이라 채점을 미뤘어요. 다음 거래일이 지나면 채점해요.',
      date: entry.date, scoredOn: today, overall, screenOverall,
    };
  }
  entry.result = { scoredOn: today, overall };
  // 누적: 공정하게 채점된 기록만 합산합니다(sanitizeArchive가 옛
  // 불공정 기록을 이미 지웠지만, 여기서도 한 번 더 거릅니다).
  const done = (archive || []).filter((e) => e.result?.overall?.count
    && !isWeekendDate(e.date)
    && sessionsElapsed(e.date, e.result.scoredOn) >= MIN_SESSIONS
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

module.exports = { PICK_SECTIONS, SCREEN_SECTIONS, ALL_SECTIONS, ARCHIVE_CAP, MIN_SESSIONS, kstDate, dateOfGenerated, isWeekendDate, dayGap, sessionsElapsed, isGradeable, gradeTarget, sanitizeArchive, buildArchiveEntry, mergeArchive, computeScorecard, statsOf };
