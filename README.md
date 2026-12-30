# @softm/hannun-seo-geo 1.0.1

Node.js 22 이상에서 정적 페이지와 검색 파일을 생성하는 독립 패키지입니다. 지도 SDK와 런타임 의존성이 없습니다.

## 다른 한눈 서비스에 설치

이 디렉터리에서 `npm test && npm pack`을 실행하고 소비 서비스에서 `npm install --save-dev /path/to/softm-hannun-seo-geo-1.0.1.tgz`로 버전을 고정합니다. 자동 빌드에서는 패키지를 프로젝트의 vendor 디렉터리에 두고 상대 경로로 설치합니다.

```js
import { createSite, groupRegions, esc } from '@softm/hannun-seo-geo';
const site = createSite({out:'dist', base:'https://example.org/', name:'공원한눈'});
const regions = [];
for (const [name, rows] of groupRegions(records, r => r.city, 3)) {
  const route = 'region/' + encodeURIComponent(name) + '/';
  regions.push([route, name]);
  await site.page(route, name+' 공원', rows.length+'곳', rows.map(r=>'<p>'+esc(r.name)+'</p>').join(''));
}
await site.page('region/', '지역별 공원', '시군구별 공원 목록', site.list(regions));
await site.faqPage({route:'guide/', title:'이용 안내', description:'자주 묻는 질문',
  entries:[['어디에서 찾나요?', '지역별 공원 목록을 열어주세요.']]});
await site.finish({summary:'공원 검색 서비스',links:[['region/','지역 목록'],['guide/','이용 안내']]});
```

## 적용 기준

- 비어 있는 새 빌드 디렉터리에 기존 홈페이지와 아이콘을 복사한 다음 실행합니다. 기존 정적 주소는 existing 배열에 홈페이지 빈 문자열과 함께 지정합니다. 기본 아이콘은 icon-192.png입니다.
- 서비스는 공개 데이터 검증, 분류 기준, 출처, 갱신 시각, 지도 링크를 관리합니다. 개인정보, 테스트 데이터, 유효기간이 지난 상태 정보는 제외합니다.
- page의 본문과 footer는 신뢰하는 템플릿 HTML입니다. 외부 값은 esc와 link로 처리합니다. 부모 경로 배열과 추가 JSON-LD 배열은 page의 5번째와 6번째 인수입니다.
- finish는 기본 2만 URL씩 분할합니다. 루트가 아닌 서비스는 호스트 관리자에게 사이트맵을 등록합니다. 기존 robots 정책은 robots 옵션으로 전달하거나 false로 보존합니다. llms.txt는 선택적 안내 문서입니다.
- 게시 전 신규 페이지, canonical, 사이트맵 URL과 실제 표시 내용을 대조합니다. 롤백은 소비 프로젝트의 패키지 버전과 연결 코드를 함께 복원합니다.

## 1.0.1: 색인 가능성 회귀 검사

`await site.finish({verifyPages:true})`는 기존 HTML과 생성한 모든 페이지를 검사합니다. 기존 API는 유지하며, 1.0.0 소비자는 옵션을 켜기 전과 동일하게 동작합니다.

기존 사이트맵을 유지하는 서비스도 `await verifyStaticSite({out:'.',base:'https://example.org/'})`로 검사할 수 있습니다. 파일 누락, 다른 canonical, 중복 canonical, noindex/none, meta refresh, 쿼리·외부 주소, 중복 페이지와 순환 사이트맵을 실패 처리합니다. 한글 경로, 디렉터리 index.html, 파일형 페이지 및 분할 사이트맵을 지원합니다. `verifyIndexableHtml(html,url)`은 HTML 한 개의 대표 주소와 색인 지시만 검사합니다.

이 검사는 정적 빌드 검증입니다. 운영 HTTP 검사는 아래 선택형 API로 별도 실행합니다. robots.txt 규칙, JavaScript 이동 및 Google이 선택한 canonical은 별도 확인해야 합니다. 검색·필터 쿼리 URL이 홈페이지를 canonical로 지정하는 것은 의도된 대체 페이지일 수 있으므로 해당 URL을 사이트맵에 넣거나 일괄 noindex/리디렉션으로 변경하지 않습니다.

12월 28일 알림 대조 결과: 충전한눈 대체 페이지 42개는 검색·충전소 선택 URL이고, 돌봄한눈 리디렉션 1개는 현재 200 응답과 정상 목록을 확인했습니다. 이번 패치는 알림 자체의 원인 수정이 아니라 기존 HTML 검사 누락을 보완합니다. Google 색인 생성은 보장하지 않습니다.

## 1.0.2: 운영 HTTP 검사

정적 검증기의 실제 누락도 수정합니다. Google은 body 안의 robots meta도 적용하지만 1.0.1 검증기는 head만 확인했습니다. body의 noindex/none을 차단하고, 주석 및 script/style/textarea/title 안의 태그 예시를 실제 색인 지시로 오인하지 않도록 회귀 검사를 추가했습니다. canonical은 계속 head에서만 검사합니다. 기준: https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag

`verifyPublishedPage(url, {fetcher=fetch, timeoutMs=10000})`는 호출한 정규 사이트맵 URL 한 개를 GET으로 검사합니다. 기존 생성·정적 검사 API에는 네트워크 호출을 추가하지 않습니다. 200 HTML, 자기 canonical, 색인 허용을 검사하고 3xx/4xx/5xx, 따라간 리디렉션, Google 웹에 적용되는 HTTP `X-Robots-Tag: noindex/none`, `Refresh`, 충돌하는 HTTP `Link` canonical을 거부합니다. 실패 응답은 본문을 취소하며 자동 재시도하거나 이동 대상에 요청하지 않습니다.

```js
import {verifyPublishedPage} from '@softm/hannun-seo-geo';
await verifyPublishedPage('https://example.org/region/');
```

검색·필터 쿼리와 의도된 별칭에는 사용하지 않습니다. 이 함수는 사이트맵을 읽거나 재귀 요청하지 않습니다. `fetcher`는 표준 Fetch Response 계약을 유지해야 하며, `timeoutMs`는 1~120000ms입니다. 호출자가 허용된 URL만 선택하고 요청량을 제한합니다. 현재 HTML 제공 서비스 대상이며 XHTML을 지원하지 않습니다. robots.txt의 경로 규칙, JavaScript 이동, Google 선택 canonical·실제 색인 여부, 날짜 기반 unavailable_after 및 기타 검색엔진 전용 정책은 별도 검사해야 합니다.

`verifyPublishedSite({base, concurrency:4, timeoutMs:10000})`는 운영 sitemap.xml과 하위 사이트맵을 읽고 모든 정규 URL을 검사합니다. 같은 HTTPS origin/서비스 경로만 허용하고, CDATA loc·중복·순환·빈 사이트맵도 검증합니다. 최대 100개 사이트맵과 10,000개 페이지, 동시 4개 요청이 기본값이며 자동 재시도하지 않습니다. 실패 시 예외의 `report`에 실패 URL을 보존합니다. 일반 빌드·정적 검사에는 네트워크를 추가하지 않습니다.

소비 서비스는 1.0.2의 커밋과 index.mjs SHA-256을 함께 고정하고 PR의 운영 기준 검사와 배포 성공 이후 검사에 명시적으로 연결합니다. 기존 API는 유지합니다. 롤백은 소비 서비스 pin·체크섬·검사 연결을 함께 이전 커밋으로 되돌리는 PR로 진행합니다. 이 검사는 Google의 실제 색인 생성 성공을 뜻하지 않습니다.

## 1.0.3: HTTP robots 헤더 경계

`max-image-preview: none`은 이미지 미리보기 제한이므로 색인 차단으로 판정하지 않습니다. Fetch가 반복 헤더를 합치면 개별 헤더의 crawler scope를 복원할 수 없으므로, 쉼표 뒤 독립적인 noindex/none은 전역 제한일 가능성을 보수적으로 실패 처리합니다. 다른 crawler 전용 `bingbot: noindex`는 통과하지만 `bingbot: nofollow, noindex`처럼 결합이 모호한 값은 통과로 인증하지 않습니다. 일반 API와 응답 형식은 1.0.2와 동일합니다.
