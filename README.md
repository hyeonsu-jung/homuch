# 호머치 HOMUCH

**집값 얼마지? 호머치 (Home + How much)**

국토교통부 아파트 매매·전월세 실거래 자료를 바탕으로 지역과 단지별 거래 흐름을 확인하는 반응형 웹 서비스입니다. 운영 사이트는 [https://homuch.com](https://homuch.com)이며, 현재 배포는 GitHub `main` 브랜치와 Railway 자동 배포로 관리합니다.

## 주요 기능

- 시·도, 시·군·구, 계약월로 아파트 매매 실거래 조회 (최대 24개월)
- 단지별 거래 건수·가격 추이 차트, 계약 내역, 법정동 필터
- 면적대 묶음, 신고가·신저가, 직전 거래 대비 가격 변화, 평당가 계산
- 전월세 실거래 조회, 계약기간·계약구분·갱신요구권 표시, 비교 전세가율
- 공동주택 기본정보 API를 이용한 단지 세대수 표시
- 주간 신고가·신저가·급락·거래량 랭킹
- Kakao 지도 가격 핀, 84㎡대 가격 구간별 인기 단지, 시·군·구 신고가 집중도
- 지도 bounds 조회: 단지의 좌표와 최근 3개월 대표 실거래를 `apartment_map_points`에 저장해 지도 영역 기준으로 조회하며, 넓은 화면에서는 시군구/동 클러스터로 집계
- Kakao 좌표 서버 캐싱: Supabase `api_cache`를 사용하며 단지별 최초 조회 뒤 재사용
- 홈/지역 페이지의 랭킹·큐레이션과 지역 거래 요약을 서버 HTML에 포함해 검색봇도 초기 내용을 읽을 수 있습니다.
- 로그인 없이 브라우저에 저장하는 관심 단지·최근 본 단지와 새 거래 표시
- 거래 금액에서 여는 취득세·중개보수·대출 상환액 참고 계산기
- 지역·단지별 검색용 페이지, 페이지 메타태그, sitemap, Open Graph 공유 이미지
- 모바일용 거래 카드 및 단지 선택 UI

관심 단지와 최근 본 단지 정보는 해당 브라우저의 `localStorage`에 저장됩니다. 계정 간 동기화는 제공하지 않습니다.

## 기술 구성

- Node.js 20 이상, 내장 HTTP 서버, 바닐라 JavaScript, HTML/CSS/SVG
- 애플리케이션 실행에 필요한 외부 npm 패키지는 없습니다.
- 국토교통부 공공데이터 API는 서버에서 호출하며 인증키를 브라우저에 전달하지 않습니다.
- Railway에서는 `PORT` 환경변수와 `0.0.0.0`에 바인딩하고 `/health`로 배포 준비 상태를 확인합니다.
- Supabase는 API 응답 캐시와 인스턴스 간 일일 호출량 제한 공유에 사용합니다.

## 로컬 실행

Node.js 20 이상을 설치한 뒤 저장소 루트에서 실행합니다.

```powershell
Copy-Item .env.example .env
# .env에 공공데이터포털 키 등 필요한 값을 입력합니다.
npm start
```

브라우저에서 [http://localhost:3000](http://localhost:3000)을 엽니다. 포트는 `PORT`로 변경할 수 있습니다. 의존성 패키지가 없어 `npm install`은 필요하지 않습니다.

## 환경변수

실제 비밀값은 Railway Variables 또는 로컬 `.env`에 설정합니다. `.env`를 GitHub에 올리거나 `SUPABASE_SERVICE_ROLE_KEY`를 브라우저에 노출하지 마세요.

| 변수 | 필수 | 설명 |
| --- | --- | --- |
| `MOLIT_SERVICE_KEY` | 필수 | 공공데이터포털 일반 인증키. 아파트 매매 API 인증 및 별도 키를 지정하지 않은 K-apt·전월세 API에 사용합니다. |
| `RENT_SERVICE_KEY` | 선택 | 전월세 API에 별도 인증키를 사용할 때 설정합니다. 미설정 시 `MOLIT_SERVICE_KEY`를 사용합니다. |
| `KAPT_SERVICE_KEY` | 선택 | 공동주택 단지 목록·기본정보 API에 별도 인증키를 사용할 때 설정합니다. 미설정 시 `MOLIT_SERVICE_KEY`를 사용합니다. |
| `SUPABASE_URL` | 권장 | Supabase 프로젝트 URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | 권장 | 서버 전용 Secret/service-role 키. Publishable/anon 키가 아닙니다. |
| `SUPABASE_CACHE_TABLE` | 선택 | 캐시 테이블명. 기본값은 `api_cache`입니다. |
| `SUPABASE_MAP_TABLE` | 선택 | 지도 단지 캐시 테이블명. 기본값은 `apartment_map_points`입니다. |
| `KAKAO_MAP_JS_KEY` | 지도 표시 시 필요 | Kakao Developers JavaScript 키. Kakao 앱 플랫폼에 `https://homuch.com`과 로컬 개발 도메인을 등록합니다. |
| `KAKAO_REST_API_KEY` | 지도 가격 핀 시 필요 | 서버에서 Kakao Local 키워드 지오코딩을 할 때 쓰는 REST API 키. Railway에만 두며 좌표는 Supabase 캐시에 1년 저장합니다. |
| `MOLIT_DAILY_BUDGET` | 선택 | 매매 API 서버 보호 호출 한도. 기본 `8000`회/일. |
| `RENT_DAILY_BUDGET` | 선택 | 전월세 API 보호 호출 한도. 기본 `8000`회/일. |
| `KAPT_DAILY_BUDGET` | 선택 | 공동주택 API 보호 호출 한도. 기본 `4000`회/일. |
| `UPSTREAM_GAP_MS` | 선택 | 외부 API 요청 시작 간 최소 간격(ms). 기본 `350`. |
| `UPSTREAM_CONCURRENCY` | 선택 | 한 프로세스의 동시 외부 요청 수. 기본 `5`, 최대 `6`. |
| `PORT` | 로컬에서 선택 | 서버 포트. 기본 `3000`; Railway는 제공된 값을 사용합니다. |
| `CRON_SECRET` | Vercel 사용 시 | Vercel Cron 경로(`/api/rankings-cron`) 인증용 긴 임의 비밀값. Railway 운영에는 필요하지 않습니다. |

## Supabase 설정

프로젝트의 SQL Editor에서 [`supabase/schema.sql`](supabase/schema.sql)을 실행합니다. 기존 설정에 새 테이블을 반영할 때도 전체 스크립트를 다시 실행해도 됩니다. 스크립트는 `api_cache`, `api_daily_usage`, bounds 조회용 `apartment_map_points` 테이블과 `consume_api_call_limit` 함수를 생성합니다. Railway Variables에 `SUPABASE_URL`과 서버 전용 `SUPABASE_SERVICE_ROLE_KEY`를 등록한 뒤 재배포합니다.

Supabase를 설정하지 않아도 단일 서버 프로세스 메모리 캐시로 앱은 실행되지만, 서버 재시작·다중 인스턴스 간에는 캐시와 일일 한도 사용량을 공유하지 못합니다. Supabase 오류 시 관련 경고가 서버 로그에 기록됩니다.

Kakao Developers에서 JavaScript 키와 REST 키를 각각 발급하고, JavaScript 앱 설정의 Web 플랫폼에 `https://homuch.com`을 추가합니다. 지도 JavaScript 키는 브라우저에 전달되며 REST 키는 서버 지오코딩에만 사용됩니다. Railway 기동 시 전국 시군구별 최근 3개월 매매 자료를 훑어 실제 거래가 있는 모든 단지의 위치·최근 거래를 백그라운드에서 구축하고, 이후 자정마다 갱신합니다. 최초 전국 구축은 지역 수와 공공 API 응답 시간에 따라 오래 걸릴 수 있으며, Railway Deploy Logs에서 `National map cache progress` 진행률을 확인할 수 있습니다. 스키마 적용 전에는 `/api/map-points`가 지도 캐시 테이블 설정 오류를 반환합니다.

## Railway 배포

1. Railway에서 GitHub 저장소 `hyeonsu-jung/homuch`와 `main` 브랜치를 서비스 소스로 연결합니다.
2. GitHub 자동 배포를 켜면 `main` 푸시 후 빌드·배포가 진행됩니다.
3. Variables에 `MOLIT_SERVICE_KEY`를 등록하고, Supabase를 사용할 경우 두 Supabase 변수도 등록합니다.
4. Healthcheck Path는 `/health`로 설정합니다. 서비스는 Railway가 제공하는 `PORT`에 바인딩합니다.
5. Railway Public Networking에 `homuch.com` 도메인을 연결하고 Cloudflare DNS에 Railway가 제공한 CNAME 및 TXT 레코드를 등록합니다.

Railway 실행 시 `RAILWAY_SERVICE_ID`가 있으면 주간 랭킹 캐시가 없을 때 첫 집계를 시작하고, 이후 한국 시간 자정에 매일 갱신합니다. 시작 로그의 `Weekly ranking scheduler enabled` 또는 누락 경고 `Weekly ranking scheduler not started: RAILWAY_SERVICE_ID is missing`으로 스케줄러 활성 여부를 확인할 수 있습니다. 저장된 집계가 23시간 이상 오래되면 랭킹 요청에서도 갱신을 시도합니다. 갱신 중에는 마지막 저장 스냅샷과 생성 시각을 계속 보여주며, 갱신 실패 시에도 이전 자료를 유지합니다. 세부 상태는 `Weekly ranking refresh started`, `Weekly ranking refresh completed`, `Initial weekly ranking refresh failed`, `Scheduled weekly ranking refresh failed` 로그로 확인합니다. Railway가 아닌 Vercel 배포에서는 `vercel.json`의 `/api/rankings-cron`이 매일 한국 시간 자정(UTC 15:00)에 실행됩니다. Vercel 프로젝트의 Production 환경변수에 `CRON_SECRET`이 있어야 하며, Cron Jobs는 Production 배포에서만 실행됩니다. Function Logs의 `Weekly ranking cron accepted` 이후 `Weekly ranking refresh started/completed`를 확인하면 크론 경로가 동작한 것입니다.

## 주요 URL 및 API

| 경로 | 설명 |
| --- | --- |
| `/` | HOMUCH 메인 |
| `/health` | Railway 준비 상태 확인 (`200` 응답) |
| `/api/regions` | 시·도/시·군·구 목록 |
| `/api/transactions?code=11680&from=2026-01&to=2026-06` | 매매 실거래 조회 |
| `/api/rents?code=11680&from=2026-01&to=2026-06` | 전월세 실거래 조회 |
| `/api/rankings` | 주간 아파트 랭킹 집계 |
| `/api/map-config` | Kakao 지도 키 등록 여부(브라우저 표시용 JavaScript 키만 반환) |
| `/api/map-points` | 현재 지도 bounds 안의 최근 거래 단지 가격 핀 및 저배율 클러스터 |
| `/api/map-complex` | 지도에서 선택한 단지의 준공년도·세대수 기본정보 |
| `/region/seoul/jongno` | 지역별 SEO 페이지 예시 |
| `/apt/seoul/jongno/{complex-slug}` | 단지별 SEO 페이지 형태 |
| `/sitemap.xml` | 지역 페이지 사이트맵 |

### 공공 API 요청

- 매매: `https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade`
- 전월세: `https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent`
- 공동주택 단지 목록·기본정보: 국토교통부 K-apt API
- 데이터 형식은 XML이며, 월별 자료의 전체 페이지를 읽습니다.
- 거래 API는 선택한 전체 월을 한 번에 요청하며, 서버에서 월별 자료를 병렬로 수집해 결과를 표시합니다. 기존 조회 결과가 있으면 새 자료를 확인하는 동안 먼저 유지합니다.

## 호출량 절약과 캐시

- 같은 지역·월의 조회는 서버 캐시를 재사용하고, 동일 캐시 키에 대한 동시 미캐시 요청은 하나의 upstream 호출 결과를 공유합니다.
- 매매·전월세 월별 자료는 현재월과 직전월 6시간, 그 이전 월 7일 캐시합니다. 단지 목록과 단지 기본정보는 각각 7일 캐시합니다. 주간 랭킹 스냅샷은 30일 보관해 다음 집계에 실패해도 이전 결과를 이어서 보여줍니다.
- 서버 프로세스마다 외부 호출 동시성 및 요청 간격을 제한합니다. Supabase 설정 시 DB RPC로 한국 날짜 기준 API 그룹별 일일 호출 한도를 공유합니다.
- 한도에 도달하면 조회 API는 `429`를 반환합니다. 운영 계정의 실제 일일 제공량보다 낮게 환경변수를 설정해 여유를 두세요.

## 화면 계산 및 데이터 해석

- 금액은 만원, 면적은 ㎡로 표시합니다. 평당가는 `거래금액(만원) × 3.305785 ÷ 전용면적(㎡)`입니다.
- 신고가·신저가와 직전 거래 대비 변화는 현재 검색 자료 안의 같은 단지·같은 면적 거래를 기준으로 계산합니다.
- 전세가율은 같은 단지의 면적·시점이 가까운 신고 전세 거래가 있을 때 비교값으로 표시합니다. 호가나 현재 매물 가격은 아닙니다.
- 주간 랭킹은 현재 서울·수도권·광역시의 주요 11개 시·군·구 자료를 대상으로 최근 7일 신고 내역을 6개월 거래와 비교합니다. 신고가·신저가는 같은 단지·같은 면적 이력이 있어야 하며 급락은 직전 거래 대비 5% 이상 하락한 신고입니다. 거래량 탭은 최근 7일 신고 건수를 집계합니다.
- 신고가 집중 지역은 최근 30일 신고 건을 최근 6개월의 비슷한 전용면적 거래 최고가와 비교하며, 비율과 신고 건수로 정렬합니다. 가격대별 인기 단지는 전국 `regions.json`의 시·군·구에서 80~90㎡ 거래를 최근 3개월 동안 집계하며, 전국 상위 목록과 시·도별 목록을 각각 제공합니다. 전국 최초 집계는 월별 거래 API 호출이 늘어날 수 있고, 기존 캐시 결과를 먼저 표시한 뒤 백그라운드에서 갱신합니다.
- 매수 비용 계산기는 일반 주택 취득세율의 단순 추정, 입력한 중개보수율, LTV·금리·상환기간을 적용한 원리금균등 상환 추정입니다. 다주택·법인·감면·중과, 농어촌특별세, 대출 심사는 반영하지 않습니다.
- 세대수는 실거래 단지와 K-apt 등록 단지를 명확히 연결할 수 있을 때만 표시됩니다. 등록 정보가 없거나 매칭이 모호하면 값이 비어 있을 수 있습니다.
- 실거래 신고·정정·해제 시점에 따라 자료가 달라질 수 있으며, 결과는 투자·대출·세금 의사결정의 확정값이 아닙니다.

## SEO 및 공유 미리보기

공유용 기본 OG 이미지는 [`public/og_image.jpg`](public/og_image.jpg)이며 사이트에서 `https://homuch.com/og_image.jpg`로 제공합니다. 홈 및 단지·지역 페이지에 제목, 설명, canonical, Open Graph 메타 정보를 제공합니다. 지역 URL은 국가·지역 slug 규칙으로 서버가 직접 렌더링하며, sitemap에는 현재 `public/regions.json`에 등록된 지역 페이지가 포함됩니다.

## 지역 코드 목록

`public/regions.json`은 화면의 시·도/시·군·구 선택 및 API 지역 코드의 시작 데이터입니다. 현재 목록이 전국의 모든 현행 행정구역을 보장하는 공식 원장은 아닙니다. 지역 누락이나 행정구역 개편 시 최신 공식 법정동 코드를 확인하고 이 파일을 갱신해야 합니다.
