# 오늘의 경제 키워드 TOP 20 — Vercel 배포 패키지

한국어 웹앱입니다. Muse에서 만든 ‘오늘의 경제 키워드 TOP 20’ 페이지를 **독립 실행형**으로 다시 만든 것입니다. GitHub에 올리고 Vercel에 연결하면 누구나 공개 링크로 열 수 있습니다.

## 이 페이지에 있는 것

- **6개 탭, 각 20개씩 (총 120개)**
  1. 오늘의 국내주식(국장) — 시가총액 상위(대형주 유니버스 순; Yahoo 차트 API에 시가총액 필드가 없을 때는 유니버스 순서 유지, README 하단 참고)
  2. 오늘의 해외주식(미장) — 거래량 상위
  3. 오늘의 ETF(국장) — 거래대금 상위
  4. 오늘의 ETF(미장) — 거래량 상위
  5. 오늘의 경제키워드 — 연합뉴스 경제 RSS 최신 20개
  6. 오늘의 세계주요뉴스 — 연합뉴스 국제 RSS 최신 20개
- **1~4번 섹션 토글: ‘오늘의 TOP 20 / 내일 주목 TOP 20’**
  ‘내일 주목’은 전일 대비 등락률·거래량(평균 대비)·관련 뉴스를 종합한 **가능성 신호**입니다. 종목마다 주목 점수, 근거 태그, 이유, 리스크, 관련 뉴스를 보여줍니다. 상승을 보장하지 않습니다.
- **5~6번 섹션: 키워드/뉴스를 누르면 관련 한국 주식 + 오늘 등락률**이 함께 표시됩니다.
- **주의 문구가 페이지 하단에 항상 보입니다.** “내일 상승을 보장하지 않으며, 투자 권유가 아니고, 투자 판단과 책임은 본인에게 있다”는 내용입니다.
- **새로고침 버튼**이 있습니다. 누르면 `/api/data`에서 실시간 데이터를 다시 가져오고, 실패하면 `public/data.json`(매일 아침 스냅샷)으로 돌아갑니다.
- **데이터 기준 시간과 출처가 화면에 표시**됩니다. 가격·등락률은 Yahoo Finance, 뉴스는 연합뉴스 RSS 기준입니다.

## 파일 목록

| 파일 | 역할 |
|---|---|
| `index.html` | 화면 전체 (탭, 토글, 펼치기, 관련주, 주의 문구). 빌드 과정이 없습니다. |
| `public/data.json` | 2026-12-11 06:57 KST에 실제로 가져온 스냅샷 (Yahoo + 연합뉴스). 매일 아침 GitHub Actions가 새로 만듭니다. |
| `scripts/fetch-data.js` | 데이터를 가져오는 스크립트 (Node 18+, 의존성 없음). GitHub Actions가 매일 실행합니다. |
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

## 환경 변수

**필수 환경 변수는 없습니다.** API 키·비밀값이 필요 없습니다.

- 선택 사항도 없습니다. Yahoo Finance와 연합뉴스 RSS는 공개 소스라 키 없이 호출합니다.
- 나중에 유료 뉴스·주가 API를 쓰게 되면, 그때 Vercel **Settings → Environment Variables**에 키를 넣고 코드에서 읽도록 바꾸면 됩니다. 키를 코드나 GitHub에 직접 적지 마세요.

## 로컬 테스트

```bash
node scripts/fetch-data.js public/data.json   # 실시간 데이터 다시 가져오기
npm test                                       # 6개 섹션 비어 있지 않은지 확인
npx --yes serve -l 3000 .                      # http://localhost:3000 으로 열기
node --check api/data.js && node --check api/refresh.js && node --check scripts/fetch-data.js
```

2026-12-11 로컬 테스트 결과: `npm test` 통과, 6개 섹션 모두 20개씩 채워짐 (국내주식 1위 삼성전자 186,900원 +2.47%, `public/data.json` 기준).

## Muse 버전과 비교한 한계

- **Muse 버전의 ‘내일 주목’ 분석은 AI가 뉴스·테마·실적을 문장으로 분석**했습니다. 이 배포판은 같은 근거를 **투명한 규칙(등락률·거래량·뉴스 매칭)으로 계산**합니다. 설명은 더 단순하지만, 왜 그 점수인지 재현할 수 있습니다.
- **국내주식 순위는 시가총액 상위**가 목표이나, Yahoo 차트 API 응답에 시가총액 필드가 없어 **대형주 유니버스 순서**로 표시됩니다. 실제 시가총액 순서는 다를 수 있으니, 화면에는 ‘시가총액 상위(유니버스 순)’로 표기했습니다.
- **Yahoo Finance는 공식 API가 아니라 공개 차트 엔드포인트**를 씁니다. 요청이 많으면 일시적으로 429(너무 많은 요청)가 날 수 있습니다. 그때는 `public/data.json` 스냅샷이 표시되고, 목록이 비지는 않습니다. 가격은 ‘확인 불가’로 표시되며, 지어낸 가격을 넣지 않습니다.
- **Vercel Cron만으로는 데이터를 저장할 수 없습니다.** 그래서 매일 새로고침은 GitHub Actions → `public/data.json` 커밋 → Vercel 자동 재배포 흐름으로 구현했습니다. 새로고침 버튼은 `/api/data`를 통해 실시간으로 다시 가져옵니다.
- **실시간 분석(키워드 클릭 시 AI 분석)은 없습니다.** 관련 콘텐츠는 클릭 시 `/api/data`의 규칙 기반 신호 + 연합뉴스 링크로 제공합니다.
- 연합뉴스 RSS는 제목·링크·발행시간만 제공합니다. 기사 본문 요약은 포함하지 않습니다.

## 주의

이 페이지는 정보 제공용이며 투자 권유가 아닙니다. ‘내일 주목’은 가능성 신호일 뿐 상승을 보장하지 않습니다.
