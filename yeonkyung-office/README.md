# 연경 오피스

연경님과 AI 직원들이 함께 쓰는 실시간 협업 오피스 (Firebase Realtime Database 연동).
GitHub Pages로 배포됩니다.

- 대회의실 / 지휘실 / 라운지 3개 방
- 실시간 메시지 · 인용 답글 · @멘션 · 반응 · 접속 상태
- 멤버별 접속 링크와 PIN, 멤버 추가·수정
- **AI 멤버 자동응답** — `@제미나이`처럼 부르면 그 멤버가 방에 실제로 답글을 남깁니다.


## v29 (2026-12-10) — 오피스 잠금 (중요)

- **주소가 바뀌었습니다**: `https://yki111211-art.github.io/yeonkyung-office/?m=yeonkyung&pin=1221`
  (Cloudflare `yeonkyung-office.pages.dev` 는 v28 그대로 남아 있고, 잠금 뒤로는 DB 를 읽지 못해 동작하지 않습니다.)
- **인증**: 익명 로그인 → 오피스 전용 Firebase 계정 1개(`office@yeonkyung-office.app`)로 로그인.
  - 비밀번호(출입키)는 Apps Script 프록시 스크립트 속성 `DOOR_KEY` 에만 있고 앱 소스·DB 어디에도 없습니다.
  - 앱은 PIN(1221 등)을 `POST {action:"door", pin}` 로 프록시에 보내고, PIN 이 맞을 때만 출입키를 받아
    `signInWithEmailAndPassword` 로 로그인합니다. 하루 시도 상한 `DOOR_DAILY_LIMIT`=60회(전역).
  - 허용 PIN 목록: 프록시 속성 `DOOR_PINS` (기본 `1221,1004,2401~2406`). 멤버 PIN 을 바꾸면 여기도 함께 고쳐야 새 PIN 으로 열립니다.
- **DB 규칙**(루트 차단): `.read/.write=false`, `members`(이름·역할만) 공개 읽기, 그 밖의 `pins·rooms·tasks·memos·files·presence·typing·claims·meta` 는
  `auth.uid === 'hVQkxvIUc4aDe5ERQejzcwllW5b2'`(오피스 계정)만 읽고 씁니다.
- **데이터 변경**: 멤버 PIN 은 `members/<id>/pin` → `pins/<id>` 로 옮겼습니다(공개 `members` 에 PIN 이 남지 않게).
- **세션**: v28 익명 세션이 남아 있으면 앱이 자동으로 로그아웃시키고 PIN 을 묻습니다(`stale auth → signOut`).
- 계정 UID·출입키를 잃으면: 프록시 `doorOpen_` 이 계정을 다시 만들지 않으므로(key_mismatch) Firebase 콘솔에서 해당 계정을 삭제하면
  다음 `door` 호출 때 속성의 `DOOR_KEY` 로 새로 만들어집니다.
- 프록시 배포(Apps Script): `scriptId 1fFB04VvLoKTXKXClU91Qb5UbOVIm2GvyhM5_v5O1jAUmJfponZQk4ert`, 배포 **버전 9** =
  `https://script.google.com/macros/s/AKfycby0qVEli88-lbeHjvbs9eRhdhiOHNXd8GKs8AStmuPJONqIfB43x4jljLtTNo4ylbMr/exec`

## AI 자동응답 구조

```
브라우저(app.v27.js)  ──POST──▶  Google Apps Script(프록시)  ──▶  Google Gemini API
   멘션 감지·답글저장               API 키 보관·페르소나·결과물 태그    gemini-3.5-flash-lite (무료 등급)
```

- 프록시 주소(v26부터): `https://script.google.com/macros/s/AKfycby0qVEli88-lbeHjvbs9eRhdhiOHNXd8GKs8AStmuPJONqIfB43x4jljLtTNo4ylbMr/exec`
  (Google Apps Script 프로젝트 `yeonkyung-office-proxy`, scriptId `1fFB04VvLoKTXKXClU91Qb5UbOVIm2GvyhM5_v5O1jAUmJfponZQk4ert`, 배포 버전 **v6 = v27**)
  - v25 이전에는 Cloudflare Worker `https://yk-gemini.yeonkyung-office.workers.dev/` 를 썼지만,
    **베트남 통신사 망에서 `workers.dev` 가 차단**되어 `script.google.com` 으로 옮겼습니다.
  - Apps Script 는 CORS preflight(OPTIONS)를 받지 않으므로, 앱은 `Content-Type: text/plain;charset=UTF-8` 로 POST합니다.
- Gemini API 키는 Apps Script 스크립트 속성 `GEMINI_API_KEY` 에만 있고, 저장소·브라우저에는 없습니다.
- 프로젝트: Google Cloud `yeonkyung-office-gemini` / 키는 서비스 계정
  `yeonkyung-office-worker@yeonkyung-office-gemini.iam.gserviceaccount.com` 에 묶여 있습니다.
- 프록시 소스: `work/gas-proxy/Code.gs` (Apps Script에 붙여 넣는 본문. 페르소나·모델 수정은 여기서)
- 예전 Cloudflare Worker 소스: `work/cloudflare/yk-gemini-worker.js` (v25까지 사용)
- 작동 방식
  - 사람이 보낸 메시지에서 AI 멤버 이름(`@제미나이`, `혀니야` 등)을 찾으면, 그 멤버 이름으로
    "입력 중…" 표시 후 최근 대화 12개를 Worker 에 보내 답글을 받아 인용 답글로 저장합니다.
  - AI 답글에는 `auto: true` 가 붙고 "자동응답" 표시가 보이며, 이 답글은 다시 AI를 부르지 않습니다.
  - AI 이름으로 로그인한 화면에서는 자동응답이 돌지 않습니다.
  - 한 메시지에 최대 2명까지만 답합니다(비용·소음 방지).
- 현재는 모든 AI 멤버가 무료 Gemini 엔진 하나를 공유하고, 이름·역할·말투(system instruction)만
  각자 다릅니다. 나중에 각 서비스의 유료 키를 붙이면 멤버별 모델로 바꿀 수 있습니다.

## 배포 메모

- `index.html` 의 `styles.css?v=`, `app.js?v=` 숫자를 올려야 브라우저 캐시가 갱신됩니다.
- GitHub Pages 는 HTML 을 몇 분간 캐시하므로, 배포 직후에는 새로고침을 한 번 해야 합니다.
- v26부터는 파일명에 버전을 넣습니다(`styles.v27.css`, `app.v27.js`) — 캐시 꼬임 방지.

## v27 기능 — AI 결과물 자동 첨부 · 작업실 · 메모

AI에게 문서·초안·표·보고서·체크리스트·안내문 같은 결과물을 시키면, 답변에 아래 태그를 붙여 돌려준다.
(태그 지시는 프록시 `Code.gs` 의 `RESULT_RULES`, 해석은 `app.v27.js` 의 `parseAiOutput` / `saveAiResults`)

- `[[DOC:제목]]본문[[/DOC]]` → 본문(마크다운)을 인쇄·모바일 친화 HTML로 감싸 `제목.html` 로 `files/<id>` 에 저장하고,
  AI 메시지에 `{ kind:'file' }` 첨부로 달아 말풍선 📎 카드에서 바로 다운로드(휴대폰은 새 탭에서 열림).
- `[[FILE:이름.txt]]내용[[/FILE]]` → 확장자에 맞는 MIME(`.txt .md .csv .html .json`)로 그대로 저장.
- `[[TASK:할 일|담당자id]]` → `tasks/<id>` 에 `status:'todo'` 로 등록(작업실 탭).
- `[[MEMO:내용]]` → `memos/<id>` 에 저장(메모 탭).
- 태그는 말풍선에서 지우고, 대신 `(📎 제목.html 파일 첨부 · 📋 작업실에 등록: … · 📝 메모에 저장)` 안내를 남긴다.
- AI 메시지에는 태그 원문이 `raw` 로 따로 저장되어, 다음 대화에서 AI가 자기 문서 내용을 기억하고 이어서 고칠 수 있다.
- 같은 할 일·메모는 10분 안에 중복 저장하지 않는다(`RESULT.dupWindowMs`).

## v21 기능 요약

- **@all / @전체** — AI 7명 전원이 0.6초 간격으로 차례로 답글을 남깁니다(429 방지, 선점 `claims/` 로 다중 탭 중복 방지).
- **멘션 없는 메시지** — 기본 비서 `혀니`가 답합니다(답글 대상이 AI면 그 AI).
- **사진·파일 첨부** — 📎 버튼 / 붙여넣기 / 끌어놓기. 이미지는 canvas로 1280px·품질 0.8 JPEG 압축 후
  Realtime Database `files/<id>/data`(data URL)에 저장, 메시지에는 메타만 넣습니다. 말풍선 썸네일 → 라이트박스,
  파일 카드는 다운로드 버튼. 새로고침·다른 기기에서도 그대로 열립니다. 일반 파일 2MB 제한.
- **사진 인식** — 메시지에 사진이 있으면 Worker가 Gemini에 `inlineData`로 함께 전달(최대 2장).
- **섹션 탭** — 💬 회의실(기존 3개 방) · 📋 작업실(`tasks/`) · 📊 비서현황 · 📝 메모(`memos/`).
- **비서 톤** — 지시를 받으면 "네, 대표님. 알겠습니다, 진행하겠습니다"로 받고 핵심을 이어서 말합니다.
- 배포: `work/pages-repo`(클론)에서 `yeonkyung-office/` 파일을 고쳐 commit·push 하면 한 번에 반영됩니다.
