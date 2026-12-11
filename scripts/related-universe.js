// related-universe.js — candidate universe for Gemini-picked related stocks
// (sections 5 경제키워드 / 6 세계주요뉴스).
// Only symbols in this list may EVER be shown as a related stock: Gemini
// picks from this list and analyze-picks.js drops anything else, so the
// model can never invent a stock. Quotes for symbols outside the section-1/2
// universes are fetched on demand (naverQuotes in naver.js for Korean
// symbols, Yahoo chart API for US symbols).
// Tickers are KOSPI (.KS) / KOSDAQ (.KQ) 6-digit codes as used by Naver,
// or plain US tickers (no suffix) quoted via Yahoo.
// Korean stocks (87) + US stocks (38) = 125 candidates.
const KR_UNIVERSE = [
  // 반도체
  { symbol: '005930.KS', name: '삼성전자', themes: ['반도체'] },
  { symbol: '000660.KS', name: 'SK하이닉스', themes: ['반도체', 'AI'] },
  { symbol: '042700.KS', name: '한미반도체', themes: ['반도체'] },
  { symbol: '000990.KS', name: 'DB하이텍', themes: ['반도체'] },
  { symbol: '058470.KQ', name: '리노공업', themes: ['반도체'] },
  { symbol: '078600.KS', name: '두산테스나', themes: ['반도체'] },
  { symbol: '099240.KQ', name: 'HPSP', themes: ['반도체'] },
  { symbol: '240810.KQ', name: '원익IPS', themes: ['반도체'] },
  // 배터리 / 2차전지
  { symbol: '373220.KS', name: 'LG에너지솔루션', themes: ['배터리', '전기차'] },
  { symbol: '051910.KS', name: 'LG화학', themes: ['배터리', '화학'] },
  { symbol: '006400.KS', name: '삼성SDI', themes: ['배터리', '전기차'] },
  { symbol: '003670.KS', name: '포스코퓨처엠', themes: ['배터리', '양극재'] },
  { symbol: '247540.KQ', name: '에코프로비엠', themes: ['배터리', '양극재'] },
  { symbol: '086520.KQ', name: '에코프로', themes: ['배터리'] },
  { symbol: '002510.KQ', name: '엘앤에프', themes: ['배터리', '양극재'] },
  // 자동차
  { symbol: '005380.KS', name: '현대차', themes: ['자동차', '전기차'] },
  { symbol: '000270.KS', name: '기아', themes: ['자동차', '전기차'] },
  { symbol: '012330.KS', name: '현대모비스', themes: ['자동차', '부품'] },
  { symbol: '018880.KS', name: '한온시스템', themes: ['자동차', '부품'] },
  { symbol: '086280.KS', name: '현대글로비스', themes: ['자동차', '물류'] },
  // 바이오 / 제약
  { symbol: '068270.KS', name: '셀트리온', themes: ['바이오'] },
  { symbol: '207940.KS', name: '삼성바이오로직스', themes: ['바이오', 'CDMO'] },
  { symbol: '326030.KS', name: 'SK바이오팜', themes: ['바이오', '신약'] },
  { symbol: '028300.KQ', name: 'HLB', themes: ['바이오'] },
  { symbol: '196170.KQ', name: '알테오젠', themes: ['바이오'] },
  { symbol: '000100.KS', name: '유한양행', themes: ['바이오', '제약'] },
  { symbol: '128940.KS', name: '한미약품', themes: ['바이오', '제약'] },
  // 금융
  { symbol: '105560.KS', name: 'KB금융', themes: ['금융', '은행'] },
  { symbol: '055550.KS', name: '신한지주', themes: ['금융', '은행'] },
  { symbol: '086790.KS', name: '하나금융지주', themes: ['금융', '은행'] },
  { symbol: '024110.KS', name: '기업은행', themes: ['금융', '은행'] },
  { symbol: '316140.KS', name: '우리금융지주', themes: ['금융', '은행'] },
  { symbol: '323410.KS', name: '카카오뱅크', themes: ['금융', '인터넷은행'] },
  { symbol: '000810.KS', name: '삼성화재', themes: ['금융', '보험'] },
  { symbol: '005830.KS', name: 'DB손해보험', themes: ['금융', '보험'] },
  { symbol: '005940.KS', name: 'NH투자증권', themes: ['금융', '증권'] },
  { symbol: '039490.KS', name: '키움증권', themes: ['금융', '증권'] },
  // 인터넷 / 게임
  { symbol: '035420.KS', name: 'NAVER', themes: ['인터넷', 'AI'] },
  { symbol: '035720.KS', name: '카카오', themes: ['인터넷', '플랫폼'] },
  { symbol: '036570.KS', name: '엔씨소프트', themes: ['게임'] },
  { symbol: '251270.KQ', name: '넷마블', themes: ['게임'] },
  { symbol: '253450.KQ', name: '크래프톤', themes: ['게임'] },
  { symbol: '112040.KQ', name: '위메이드', themes: ['게임'] },
  // 통신
  { symbol: '017670.KS', name: 'SK텔레콤', themes: ['통신'] },
  { symbol: '030200.KS', name: 'KT', themes: ['통신'] },
  { symbol: '032640.KS', name: 'LG유플러스', themes: ['통신'] },
  // 조선 / 방산
  { symbol: '009540.KS', name: 'HD한국조선해양', themes: ['조선'] },
  { symbol: '042660.KS', name: '한화오션', themes: ['조선'] },
  { symbol: '010140.KS', name: '삼성중공업', themes: ['조선'] },
  { symbol: '010620.KS', name: '현대미포조선', themes: ['조선'] },
  { symbol: '047810.KS', name: '한국항공우주', themes: ['방산', '우주항공'] },
  { symbol: '064350.KS', name: '현대로템', themes: ['방산', '철도'] },
  { symbol: '012450.KS', name: '한화에어로스페이스', themes: ['방산'] },
  { symbol: '272210.KS', name: '한화시스템', themes: ['방산'] },
  // 에너지
  { symbol: '096770.KS', name: 'SK이노베이션', themes: ['에너지', '정유'] },
  { symbol: '015760.KS', name: '한국전력', themes: ['에너지', '전력'] },
  { symbol: '010950.KS', name: 'S-Oil', themes: ['에너지', '정유'] },
  { symbol: '034020.KS', name: '두산에너빌리티', themes: ['에너지', '전력'] },
  { symbol: '036460.KS', name: '한국가스공사', themes: ['에너지', '가스'] },
  // 철강 / 화학 / 소비재
  { symbol: '005490.KS', name: 'POSCO홀딩스', themes: ['철강'] },
  { symbol: '010130.KS', name: '고려아연', themes: ['비철금속'] },
  { symbol: '011170.KS', name: '롯데케미칼', themes: ['화학'] },
  { symbol: '004020.KS', name: '현대제철', themes: ['철강'] },
  { symbol: '051900.KS', name: 'LG생활건강', themes: ['소비재', '화장품'] },
  { symbol: '090430.KS', name: '아모레퍼시픽', themes: ['소비재', '화장품'] },
  // 엔터테인먼트
  { symbol: '041510.KQ', name: 'SM', themes: ['엔터테인먼트'] },
  { symbol: '352820.KQ', name: '하이브', themes: ['엔터테인먼트'] },
  { symbol: '122870.KQ', name: 'YG엔터테인먼트', themes: ['엔터테인먼트'] },
  { symbol: '035900.KQ', name: 'JYP Ent.', themes: ['엔터테인먼트'] },
  // 유통 / 식품
  { symbol: '139480.KS', name: '이마트', themes: ['유통'] },
  { symbol: '007070.KS', name: 'GS리테일', themes: ['유통', '편의점'] },
  { symbol: '004170.KS', name: '신세계', themes: ['유통', '백화점'] },
  { symbol: '097950.KS', name: 'CJ제일제당', themes: ['식품'] },
  { symbol: '001800.KS', name: '오리온', themes: ['식품'] },
  { symbol: '004370.KS', name: '농심', themes: ['식품'] },
  { symbol: '003230.KS', name: '삼양식품', themes: ['식품'] },
  // 건설
  { symbol: '000720.KS', name: '현대건설', themes: ['건설'] },
  { symbol: '006360.KS', name: 'GS건설', themes: ['건설'] },
  { symbol: '047040.KS', name: '대우건설', themes: ['건설'] },
  { symbol: '028050.KS', name: '삼성E&A', themes: ['건설', '플랜트'] },
  // 항공 / 여행
  { symbol: '003490.KS', name: '대한항공', themes: ['항공'] },
  { symbol: '020560.KS', name: '아시아나항공', themes: ['항공'] },
  { symbol: '089590.KQ', name: '제주항공', themes: ['항공'] },
  { symbol: '032680.KQ', name: '하나투어', themes: ['여행'] },
  // 기타
  { symbol: '028260.KS', name: '삼성물산', themes: ['건설', '상사'] },
  { symbol: '034730.KS', name: 'SK', themes: ['지주'] },
  { symbol: '011200.KS', name: 'HMM', themes: ['해운', '물류'] },
];

// US stocks (38) — picked mainly for world-news headlines where no Korean
// stock is really related (US AI-chip story -> NVDA/AMD, US rate story ->
// JPM, US defense story -> RTX/LMT). Names are the Korean names commonly
// used in Korean media. `market: 'US'` marks them; Korean entries have no
// market field (they are identified by the .KS/.KQ suffix instead).
const US_UNIVERSE = [
  // 반도체
  { symbol: 'NVDA', name: '엔비디아', market: 'US', themes: ['반도체', 'AI'] },
  { symbol: 'AMD', name: 'AMD', market: 'US', themes: ['반도체', 'AI'] },
  { symbol: 'AVGO', name: '브로드컴', market: 'US', themes: ['반도체', 'AI'] },
  { symbol: 'TSM', name: 'TSMC', market: 'US', themes: ['반도체'] },
  { symbol: 'ASML', name: 'ASML', market: 'US', themes: ['반도체'] },
  { symbol: 'INTC', name: '인텔', market: 'US', themes: ['반도체'] },
  { symbol: 'MU', name: '마이크론', market: 'US', themes: ['반도체'] },
  { symbol: 'QCOM', name: '퀄컴', market: 'US', themes: ['반도체', '통신'] },
  // 빅테크
  { symbol: 'AAPL', name: '애플', market: 'US', themes: ['빅테크'] },
  { symbol: 'MSFT', name: '마이크로소프트', market: 'US', themes: ['빅테크', 'AI'] },
  { symbol: 'GOOGL', name: '알파벳', market: 'US', themes: ['빅테크', 'AI'] },
  { symbol: 'AMZN', name: '아마존', market: 'US', themes: ['빅테크', '유통'] },
  { symbol: 'META', name: '메타', market: 'US', themes: ['빅테크', 'AI'] },
  { symbol: 'NFLX', name: '넷플릭스', market: 'US', themes: ['빅테크', '미디어'] },
  { symbol: 'ORCL', name: '오라클', market: 'US', themes: ['빅테크', 'AI'] },
  { symbol: 'CRM', name: '세일즈포스', market: 'US', themes: ['빅테크'] },
  { symbol: 'ADBE', name: '어도비', market: 'US', themes: ['빅테크', 'AI'] },
  // 전기차 / 자동차
  { symbol: 'TSLA', name: '테슬라', market: 'US', themes: ['전기차', '자동차'] },
  { symbol: 'RIVN', name: '리비안', market: 'US', themes: ['전기차', '자동차'] },
  // 금융
  { symbol: 'JPM', name: 'JP모건', market: 'US', themes: ['금융', '은행'] },
  { symbol: 'BAC', name: '뱅크오브아메리카', market: 'US', themes: ['금융', '은행'] },
  { symbol: 'GS', name: '골드만삭스', market: 'US', themes: ['금융', '증권'] },
  { symbol: 'V', name: '비자', market: 'US', themes: ['금융', '결제'] },
  { symbol: 'MA', name: '마스터카드', market: 'US', themes: ['금융', '결제'] },
  // 에너지
  { symbol: 'XOM', name: '엑슨모빌', market: 'US', themes: ['에너지', '정유'] },
  { symbol: 'CVX', name: '셰브론', market: 'US', themes: ['에너지', '정유'] },
  // 헬스케어
  { symbol: 'LLY', name: '일라이릴리', market: 'US', themes: ['헬스케어', '제약'] },
  { symbol: 'UNH', name: '유나이티드헬스', market: 'US', themes: ['헬스케어', '보험'] },
  // 소비 / 유통
  { symbol: 'WMT', name: '월마트', market: 'US', themes: ['유통', '소비재'] },
  { symbol: 'COST', name: '코스트코', market: 'US', themes: ['유통', '소비재'] },
  { symbol: 'NKE', name: '나이키', market: 'US', themes: ['소비재'] },
  // 방산 / 항공우주
  { symbol: 'RTX', name: 'RTX', market: 'US', themes: ['방산', '항공우주'] },
  { symbol: 'LMT', name: '록히드마틴', market: 'US', themes: ['방산', '항공우주'] },
  { symbol: 'BA', name: '보잉', market: 'US', themes: ['항공우주', '방산'] },
  // 기타
  { symbol: 'PLTR', name: '팔란티어', market: 'US', themes: ['AI', '빅테크'] },
  { symbol: 'AMAT', name: '어플라이드 머티리얼스', market: 'US', themes: ['반도체'] },
  { symbol: 'DIS', name: '디즈니', market: 'US', themes: ['미디어', '엔터테인먼트'] },
  { symbol: 'CAT', name: '캐터필러', market: 'US', themes: ['건설기계', '인프라'] },
];

// Combined candidate list (Korean 87 + US 38 = 125). Gemini picks from
// this combined list; validation accepts any of these symbols.
const RELATED_UNIVERSE = [...KR_UNIVERSE, ...US_UNIVERSE];
// US symbols have no .KS/.KQ suffix; Korean symbols always do.
const isUsSymbol = (symbol) => typeof symbol === 'string' && !/\.(KS|KQ)$/.test(symbol);
const RELATED_BY_SYMBOL = Object.fromEntries(RELATED_UNIVERSE.map((c) => [c.symbol, c]));
module.exports = { KR_UNIVERSE, US_UNIVERSE, RELATED_UNIVERSE, RELATED_BY_SYMBOL, isUsSymbol };
