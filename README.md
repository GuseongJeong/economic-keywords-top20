# 오늘의 경제 키워드 TOP 20 — Vercel 배포 패키지

> **v2 (2026-12-11) — 최종 Muse 버전과 최대한 가깝게 업그레이드**
> - 화면: 날짜 헤더, 3열×2행 탭, 섹션별 기준 문구, 종목마다 시총·거래대금 표시, 네이버 증권 / Yahoo Finance 원문 링크 버튼, 하단 ‘이 페이지, 이렇게 만들었어요’ 접기 설명, 항상 보이는 주의 문구(최종 버전 문구 포함).
> - ‘내일 주목’: **Gemini AI 분석이 가능**해졌습니다. `GEMINI_API_KEY`가 있으면 Gemini가 점수·태그·이유(40자 이내)·리스크·관련 뉴스를 써줍니다. 키가 없거나 API가 실패하면 기존 규칙 기반 신호로 돌아가 목록이 비지 않습니다. 화면에는 ‘AI 분석’ / ‘규칙 신호’ 배지가 표시됩니다.
> - 경제 키워드·세계 뉴스: AI가 있으면 제목 한 문장 요약을 함께 보여줍니다.
> - 데이터 모양은 v1과 같습니다. 새로 생긴 필드는 `picksSource` (`gemini`|`rule`), picks의 `ai: true`, 뉴스 항목의 `summary`, 종목의 `tradingValue`뿐입니다.

한국어 웹앱입니다. Muse에서 만든 ‘오늘의 경제 키워드 TOP 20’ 페이지를 **독립 실행형**으로 다시 만든 것입니다. GitHub에 올리고 Vercel에 연결하면 누구나 공개 링크로 열 수 있습니다.

## 이 페이지에 있는 것

- **6개 탭, 각 20개씩 (총 120개)**
  1. 오늘의 국내주식(국장) — 시가총액 상위(네이버 증권 실시간 시세 기준; 네이버가 실패하면 Yahoo로 대체, 아래 ‘국내 데이터 출처’ 참고)
  2. 오늘의 해외주식(미장) — 거래량 상위
  3. 오늘의 ETF(국장) — 거래대금 상위(네이버 증권 기준; 실패 시 Yahoo로 대체)
  4. 오늘의 ETF(미장) — 거래량 상위
  5. 오늘의 경제키워드 — 연합뉴스 경제 RSS 최신 20개
  6. 오늘의 세계주요뉴스 — 연합뉴스 국제 RSS 최신 20개
- **1~4번 섹션 토글: ‘오늘의 TOP 20 / 내일 주목 TOP 20’**
  ‘내일 주목’은 전일 대비 등락률·거래량(평균 대비)·관련 뉴스를 종합한 **가능성 신호**입니다. 종목마다 주목 점수, 근거 태그, 이유, 리스크, 관련 뉴스를 보여줍니다. 상승을 보장하지 않습니다.
- **5~6번 섹션: 키워드/뉴스를 누르면 관련 한국 주식 + 오늘 등락률**이 함께 표시됩니다.
- **주의 문구가 페이지 하단에 항상 보입니다.** “내일 상승을 보장하지 않으며, 투자 권유가 아니고, 투자 판단과 책임은 본인에게 있다”는 내용입니다.
- **새로고침 버튼**이 있습니다. 누르면 `/api/data`에서 실시간 데이터를 다시 가져오고, 실패하면 `public/data.json`(매일 아침 스냅샷)으로 돌아갑니다.
- **데이터 기준 시간과 출처가 화면에 표시**됩니다. 가격·등락률은 네이버 증권(국내주식·ETF) / Yahoo Finance(해외주식·ETF), 뉴스는 연합뉴스 RSS 기준입니다.

## 파일 목록

| 파일 | 역할 |
|---|---|
| `index.html` | 화면 전체 (탭, 토글, 펼치기, 관련주, 주의 문구). 빌드 과정이 없습니다. |
| `public/data.json` | 2026-12-11 06:57 KST에 실제로 가져온 스냅샷 (Yahoo + 연합뉴스). 매일 아침 GitHub Actions가 새로 만듭니다. |
| `scripts/analyze-picks.js` | **v2 새로 추가.** Gemini API로 ‘내일 주목’ 점수·태그·이유·리스크·관련 뉴스와 뉴스 한 문장 요약을 만듭니다. v2.2부터 헤드라인마다 관련주도 Gemini가 고릅니다(후보 목록 검증 포함). Node 18+, 의존성 없음. 키가 없거나 실패하면 종료 코드 0으로 끝나고 파일을 건드리지 않아 규칙 기반 신호가 유지됩니다. |
| `scripts/related-universe.js` | **v2.2 새로 추가.** 관련주 후보 87개 종목(이름·코드·테마). Gemini는 이 목록 안에서만 관련주를 고르고, 목록 밖 종목은 버려집니다. |
| `scripts/naver.js` | **v2.1 새로 추가.** 국내주식·ETF를 네이버 증권에서 가져옵니다. 실시간 시세 API + 차트 API(평균 거래량용). 실패하면 Yahoo로 대체합니다. |
| `scripts/fetch-data.js` | 데이터를 가져오는 스크립트 (Node 18+, 의존성 없음). GitHub Actions가 매일 실행합니다. 국내주식·ETF는 네이버를 먼저, 실패하면 Yahoo를 씁니다. 가져온 뒤 `GEMINI_API_KEY`가 있으면 `analyze-picks.js`를 실행합니다. |
| `api/data.js` | Vercel 서버리스 함수 `GET /api/data` — 새로고침 버튼이 호출하는 실시간 데이터 API. 키가 필요 없습니다. |
| `api/refresh.js` | Vercel Cron 대상. 서버리스에는 저장 공간이 없어 데이터를 직접 저장하지 않고, 외부 소스 연결 상태를 확인만 합니다. |
| `vercel.json` | Vercel Cron: 매일 23:00 UTC (= 08:00 KST)에 `/api/refresh` 호출. |
| `.github/workflows/refresh.yml` | **매일 새로고침의 실제 주체.** 매일 08:00 KST에 `scripts/fetch-data.js`를 실행해 `public/data.json`을 갱신하고 커밋합니다. Vercel은 푸시를 감지해 자동 재배포합니다. |
| `package.json` | `npm run fetch-data` / `npm test` 스크립트. 의존성이 없습니다. |

## 1) GitHub에 올리기 (웹 업로드, 명령어 없음)

저장소: **GuseongJeong/economic-keywords-top20** (이미 만든 공개 저장소)

1. GitHub에서 해당 저장소를 엽니다.
2. **Add file → Upload files**를 누릅니다.
3. 이 폴더(`economic-keywords-top20`) 안의 **모든 파일과 폴더**를 드래그합니다. 숨김 폴더인 `.github`도 포함되어야 합니다. 웹 업로드에서 숨김 폴더가 안 보이면, `.github/workflows/refresh.yml` 파일은 저장소에서 **Add file → Create new file**로 경로를 직접 입력해 따로 만드세요.
4. 아래에 커밋 메시지(예: `Initial deploy package`)를 적고 **Commit changes**를 누릅니다.
5. `index.html`, `vercel.json`, `public/data.json`, `api/data.js`, `.github/workflows/refresh.yml`이 저장소에 보이는지 확인합니다.

> 참고: 이 작업은 제가 직접 푸시하지 않았습니다. 비밀번호·토큰을 공유하지 마세요.

## 2) Vercel에 연결하기

1. [vercel.com](https://vercel.com)에서 **Continue with GitHub**로 로그인합니다 (이미 만든 계정).
2. **Add New → Project → Import Git Repository**에서 `GuseongJeong/economic-keywords-top20`을 고릅니다.
3. Framework Preset은 **Other** (또는 비워두기), Build Command와 Output Directory는 **비워둡니다** (정적 + 서버리스 함수만 있으므로 빌드가 필요 없습니다).
4. **Deploy**를 누릅니다. 끝나면 `https://economic-keywords-top20-xxx.vercel.app` 같은 공개 주소가 나옵니다.
5. 주소로 열어 6개 탭과 ‘내일 주목’ 토글, 새로고침 버튼을 확인합니다.

## 3) 매일 새로고침 확인하기

- GitHub 저장소 → **Actions** 탭에서 `Daily refresh — economic keywords`가 매일 08:00 KST에 실행되는지 확인합니다. 처음에는 **Run workflow**로 한 번 직접 실행해 볼 수 있습니다.
- 실행이 끝나면 `public/data.json`의 `generatedAtKST`가 새 시간으로 바뀌고, Vercel이 자동으로 재배포합니다.
- Vercel Cron(`/api/refresh`)은 Hobby 요금제에서 하루 1회까지만 허용되므로, 위 GitHub Actions가 주 새로고침 수단입니다.

## 환경 변수 — Gemini AI 키 (선택, v2)

**키가 없어도 페이지는 돌아갑니다.** 키가 없을 때는 ‘내일 주목’이 규칙 기반 신호로 표시됩니다.

키를 만드는 법 (본인이 직접, 채팅에 키를 적지 마세요):
1. [Google AI Studio](https://aistudio.google.com)에 Google 계정으로 로그인합니다.
2. **Get API key → Create API key**를 눌러 키를 만듭니다. 신용카드는 필요 없습니다.
3. 키 페이지에서 **Restrict to Gemini API only**로 제한하는 것이 좋습니다.

키를 저장하는 법 (코드에 절대 적지 마세요):
- **GitHub Actions (매일 아침 분석용):** 저장소 → Settings → Secrets and variables → Actions → New repository secret → 이름 `GEMINI_API_KEY`, 값에 키를 넣습니다. 워크플로(`.github/workflows/refresh.yml`)는 이 비밀값을 `env: GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}`로만 읽습니다. 비밀이 없어도 워크플로는 규칙 신호로 정상 동작합니다. 모델을 바꾸려면 Actions Variables에 `GEMINI_MODEL`을 넣으면 됩니다.
- **Vercel (새로고침 버튼 실시간 분석용):** Vercel 프로젝트 → Settings → Environment Variables → 이름 `GEMINI_API_KEY`, 값에 키를 넣고, Production에 적용한 뒤 Redeploy합니다. `/api/data`가 이 값을 읽습니다. 없으면 규칙 신호로 돌아갑니다.

사용하는 모델: 기본 `gemini-flash-latest` (항상 최신 Flash 모델을 가리키는 별명). 그다음 `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-3-flash-preview` 순으로 자동 전환하고, `gemini-2.5-flash`는 맨 마지막에 둡니다. 새로 만든 키로는 2.5/2.0 모델이 404가 나는 것을 2026-12-11에 확인했습니다. `GEMINI_MODEL` 환경 변수로 다른 모델을 지정할 수 있습니다. Google은 무료 티어 모델·한도를 자주 바꾸므로, 한도는 AI Studio에서 확인하세요.

무료 티어 한도 (참고, 프로젝트마다 다를 수 있음): 한도는 프로젝트마다 AI Studio에 표시되며 고정된 숫자가 아닙니다. 이 페이지는 매일 아침 섹션 4개 + 뉴스 요약 1건 = 5건, 새로고침 버튼은 1건(묶음 호출)을 쓰므로 무료 한도 안에 충분히 들어갑니다. 429(한도 초과)가 나면 규칙 신호로 돌아갑니다. 무료 티어의 프롬프트·응답은 Google 제품 개선에 쓰일 수 있다는 점도 알아두세요.

**필수 환경 변수는 없습니다.** 그 외 API 키·비밀값이 필요 없습니다. Yahoo Finance와 연합뉴스 RSS는 공개 소스라 키 없이 호출합니다.

## 로컬 테스트

```bash
node scripts/fetch-data.js public/data.json   # 실시간 데이터 다시 가져오기 (키가 있으면 Gemini 분석까지)
node scripts/analyze-picks.js public/data.json # Gemini 분석만 다시 실행 (키 없으면 종료 코드 0, 파일 변경 없음)
npm test                                       # 6개 섹션 비어 있지 않은지 확인
npx --yes serve -l 3000 .                      # http://localhost:3000 으로 열기
node --check api/data.js && node --check api/refresh.js && node --check scripts/fetch-data.js && node --check scripts/analyze-picks.js
```

2026-12-11 로컬 테스트 결과: `npm test` 통과, 6개 섹션 모두 20개씩 채워짐 (국내주식 1위 삼성전자 186,900원 +2.47%, `public/data.json` 기준).

## Muse 버전과 비교한 한계 (v2 이후)

- **‘내일 주목’ AI 분석:** v2부터 Gemini 키가 있으면 AI가 이유·리스크를 씁니다. 다만 Muse 버전의 AI와 모델·프롬프트가 달라 문장과 점수가 완전히 같지는 않습니다. 키가 없으면 규칙 기반 신호가 나옵니다.
- **국내 데이터 출처 — 네이버 증권 (2026-12-11, v2.1).** 국내주식·ETF는 네이버 증권 실시간 시세 API(`polling.finance.naver.com/api/realtime`, `SERVICE_ITEM:` 일괄 조회)에서 가져옵니다. 현재가·전일 종가·거래량·거래대금이 직접 오고, 시가총액은 `현재가 × 상장주식수(countOfListedStock)`로 계산합니다 (2026-12-11 실측: 삼성전자 시총 1,034.2조원). 평균 거래량은 네이버 차트 API(`fchart.stock.naver.com/sise.nhn`, 최근 25일)에서 구합니다. **네이버에는 공식 금융 API가 없습니다.** 이 엔드포인트들은 네이버 사이트 내부용이라 예고 없이 바뀌거나, 데이터센터 IP를 차단할 수 있습니다. 그래서 네이버가 실패하면 그 섹션은 자동으로 Yahoo 차트 API로 가져오고, 화면·데이터의 출처 표기도 Yahoo로 바뀝니다 (`NAVER_DISABLE=1` 환경 변수로 대체 동작을 테스트할 수 있습니다). 네이버 시가총액 순위 API는 찾지 못했습니다 (구 시세 페이지와 `api.stock.naver.com/.../capitalization`은 404/리디렉션) — 순위는 기존 대형주 유니버스 안에서 계산합니다.
- **국내주식 순위는 시가총액 상위**입니다. 네이버가 동작하면 실제 시총으로 정렬하고, Yahoo로 대체될 때만 시총이 없어(`marketCap: null`) 대형주 유니버스 순서를 유지하고 화면과 데이터에 그렇게 표기합니다. 시총·거래대금은 확인되는 값만 표시하고, 없으면 ‘확인 불가’로 표시합니다. 가격은 지어내지 않습니다.
- **Yahoo Finance는 공식 API가 아니라 공개 차트 엔드포인트**를 씁니다. 요청이 많으면 일시적으로 429(너무 많은 요청)가 날 수 있습니다. 그때는 `public/data.json` 스냅샷이 표시되고, 목록이 비지는 않습니다. 가격은 ‘확인 불가’로 표시되며, 지어낸 가격을 넣지 않습니다.
- **Vercel Cron만으로는 데이터를 저장할 수 없습니다.** 그래서 매일 새로고침은 GitHub Actions → `public/data.json` 커밋 → Vercel 자동 재배포 흐름으로 구현했습니다. 새로고침 버튼은 `/api/data`를 통해 실시간으로 다시 가져옵니다. `/api/data`의 Gemini 호출은 9초 안에 끝나지 않으면 규칙 신호로 돌아갑니다.
- **관련주 추천 — Gemini가 헤드라인마다 고릅니다 (2026-12-11, v2.2).** 경제 키워드·세계 뉴스 섹션의 관련주는 이제 `GEMINI_API_KEY`가 있으면 Gemini가 헤드라인마다 `scripts/related-universe.js`의 후보 87개 종목 안에서 최대 3개씩 고르고, 왜 관련 있는지 짧은 이유(`why`, 25자 이내)까지 씁니다. 후보 목록에 없는 종목은 검증 단계에서 버려져 절대 표시되지 않습니다. 관련 종목의 등락률은 네이버 실시간 시세(없으면 Yahoo)로 채웁니다. 키가 없거나 Gemini가 실패하면 예전 키워드 표(고정 매핑)로 돌아가 관련주가 비지 않습니다. 새로고침 버튼(`/api/data`)도 같은 방식으로 동작합니다.
- **실시간 분석(키워드 클릭 시 AI 분석)은 없습니다.** 관련 콘텐츠는 클릭 시 규칙 기반 신호 + 연합뉴스 링크로 제공하고, 뉴스 한 문장 요약은 매일 아침 Gemini가 미리 만들어 둔 것입니다.
- 연합뉴스 RSS는 제목·링크·발행시간만 제공합니다. 기사 본문 요약은 포함하지 않습니다.

## 주의

이 페이지는 정보 제공용이며 투자 권유가 아닙니다. ‘내일 주목’은 가능성 신호일 뿐 상승을 보장하지 않습니다.
