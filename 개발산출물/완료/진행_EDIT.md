# 진행 — EDIT 편집기 실사용 개선

- 2026-12-29 사용자 요청 범위는 명세화. [계획 §2](../../계획/상용_서비스_계획.md) · [명세](../명세/EDIT_확대와_그리기_AI표시.md) · [기존 AI 전달](../명세/화면계약_TPL_AI구현요청.md)
- 입력은 실사용 제보 3항과 빨간 사각형 네 개·설명 세 개를 붙인 첨부. 재현 기준은 명세 V3에 기록했다.
- 조사 기준은 chore/remove-old-hosting의 21d53ae. 기존 미추적 backend/bin/ 보존. 실서비스 배포본과의 일치 여부 미확인.

## 조사와 결과

git status -sb, git rev-parse --short HEAD, rg 및 sed로 요구사항·App·editor·model·handoff·클라우드 변환·Kotlin 허용 키를 대조했다. P1~P5에 근거 기록. 명세 초안 작성, 요구사항·계획·인수인계 연결. 실행 코드·시안·빌드·시험·외부 전달·Git 게시 없음.

## 재개

| 범위 | 상태 | 입력과 완료 조건 |
| --- | --- | --- |
| EDIT-1 배율 | [PR #83](https://github.com/choise-hun/drawyourhtml/pull/83) 머지 완료(`9745736`) · [결과](../결과/EDIT-1_배율.md) | P1~P2, V1·V7 |
| EDIT-2 그리기 | [PR #84](https://github.com/choise-hun/drawyourhtml/pull/84) 머지 완료(`363b4cd`) · [결과](../결과/EDIT-2_그리기.md) | P3~P4, V2·V5·V7 |
| EDIT-3 AI 표시 | [PR #85](https://github.com/choise-hun/drawyourhtml/pull/85) 머지 완료(`83235ba`) · [결과](../결과/EDIT-3_AI표시.md) | P4~P5, V3~V7 |

EDIT-2는 [PR #84](https://github.com/choise-hun/drawyourhtml/pull/84) 머지 완료. EDIT-3은 `feat/edit-3-ai-annotations`에서 진행한다.

## 후속 요청 — HTML 시안 비교

2026-12-29 ‘다음 단계’에 따라 [EDIT_시안.html](../시안/EDIT_시안.html) 추가, 명세 §6에 두 선택의 후보와 기본값 기록. 위 명세 단독 단계 이후의 작업이다. Playwright Chromium으로 파일을 직접 열어 A+A·B+B·C+C 모두 두 영역과 설명 한 개 생성, 예시 중 속도 제외 시 세 영역, 돋보기 100→125→100%, 수치 137%, 390·768·1150·1280 가로 넘침 없음을 확인했다. 1280×900 캡처 육안 확인. 제품 검수 V1~V7·빌드·저장·외부 AI·게시 미실행.

## A+A 확정 및 게시

사용자 ‘추천 조합 커밋 push PR 게시까지 진행’에 따라 두 A안을 기본 선택으로 확정하고 차선 없이 B·C 비교 기능 유지. 시안·명세·요구사항·계획·인수인계·이 진행 기록을 docs/edit-aa에서 main 대상 PR로 게시한다. 열린 호스팅 PR #79와 분리했다. 제품 구현·배포·머지는 이번 범위에 포함하지 않는다.

[PR #81](https://github.com/choise-hun/drawyourhtml/pull/81) 첫 CI 필수 검사 통과, 자동 리뷰 2건 재현 후 시안 수정. Playwright에서 펜·형광펜 설명 후 지우기와 B 용도 전환(타원·화살표·펜)이 수정 전 실패하고 수정 후 통과했다. 기존 세 조합과 배율·미리보기·4폭 검사도 재통과했다.

## EDIT-1 시니어 · 2026-12-29

PR #82 MERGED 확인, git fetch origin main → merge-base --is-ancestor → main merge --ff-only → feat/edit-1-zoom (707380e). 미추적 backend/bin/ 제외. P1·P2, A+A, V1·V7 중 배율만 적용.

### 배치 약속 (구현 전)

| 상태 | 폭과 열 | 맞춤 그룹 |
| --- | --- | --- |
| 편집기 전체 | 390·768×900 안내 1열, 편집 도구 숨김 | 없음 |
| 빈 화면·로드 중 | 1150·1280×900 레이어·무대·속성 3열, 배율 — 비활성 | 상단 탭·배율 tbRow:center-y@1150 |
| 열린 화면·입력·오류 | 같은 3열, 상단 기존 숫자 자리, 하단 이동 다음 돋보기, 폭 맞춤 유지 | 버튼·입력 tbRow:center-y@1150, 하단 8버튼 editTools:center-y@1150 |

### 변경 및 자체 검토

- frontend/src/App.tsx:237,776,1937,2187,2728–2809 — 상단 숫자 버튼·전체 선택 입력, Enter/blur 정수 적용, 미수정·Esc 실수 유지, IME와 단축키 격리, 오류 Enter 유지·이탈 3초 안내 후 해제. 빈 화면·로딩 비활성, 보기 전용 허용, 미리보기·이력·비교에서 신규 조작 제한. 하단 이동 다음 돋보기와 눌림·설명, 8개 버튼 정렬, 폭 맞춤 빈 화면·로드 차단. 시험 전용 viewState.offset 추가. 새 문구 ‘배율 직접 입력’, ‘배율 (%)’, ‘—’, ‘10~400 사이의 정수를 입력하세요’, ‘돋보기’, ‘좌클릭 확대 · 우클릭 축소’.
- frontend/src/canvas/editor.ts:32–44,90,127–166,186–191,392,730,775–800 — tool/setTool에 zoom 추가. 실제 배율과 13단계를 비교해 포인터 고정, 직접 입력은 중앙 고정. zoomAt으로 수동 10~400% 제한을 휠과 공유. 일반 휠 이동·기존 맞춤 수식 유지. Fabric 기본 메뉴 차단 해제 후 돋보기에서만 차단. 포인터 캡처·더블클릭 격리, Space 이동과 복귀, 키보드 도구 활성화·Esc 선택 복귀, 보기 전용 쓰기 차단 유지. 저장·이력·내보내기 계약 변경 없음.
- frontend/src/styles/app.css:868–888 — 배율 72×28 중앙 정렬·고정폭 숫자, 오류 안내를 파일 선택 버튼 왼쪽에 표시.
- test/e2e/canvas.spec.js:144 — 기존 빈 화면 줌·폭 맞춤 허용 기대를 명세의 ‘—’·비활성·실제 보기 불변으로 변경. 열린 문서 맞춤 복구는 아래 시험에 포함.
- test/e2e/layout/edit-zoom.spec.js 신규 — V1·V7 4폭, 실제 배율·기준점, 선택·이력·저장 상태·장면(생성 시각·동적 파일명 제외), 입력·IME 이벤트·휠·Space, 문맥 메뉴 복귀, 로딩·가짜 클라우드 viewer·오류 가림 검사.
- 개발산출물/진행_EDIT.md — 이 배치 약속·검증·인계. 이상 6개 미커밋. backend/bin/ 보존.

### 검증 기록

1. 기본 Playwright headless shell 1255 부재로 설치된 Chrome 사용. PW_CHANNEL=chrome PW_PORT=3378 npx playwright test test/e2e/layout/edit-zoom.spec.js -g 1150 → 구현 전 돋보기 element(s) not found (실패, /tmp/edit1-red2.log). 구현 후 4폭 통과. 추가 실패에서 Esc 오류 잔류, Space 이동 시 선택 해제 수정. 빈 문서 내부 초기 맞춤값과 내보내기 시각을 고정값으로 가정한 시험 수정. 로딩 시험은 교체 확인창을 수락하도록 수정.
2. 첫 빌드 직접 조작에서 파일 줄이 오류를 가림. elementFromPoint 검사 실패(error-red.log) → 표시 위치·쌓임 수정 후 통과. 최종 명령은 아래와 같고 모두 종료 0. 로그는 test-results/edit-1/ 아래.

```sh
PW_CHANNEL=chrome PW_PORT=3378 npx playwright test test/e2e/layout/edit-zoom.spec.js test/e2e/{canvas,export-view,frames-view,align,groups}.spec.js -g 'EDIT-1|빈 화면 줌|확대·이동|초장형|확대 2배|그룹 만들기|V2 미리보기|V3 비교|진행 중 취소'
npm run build
node test-results/edit-1/operate.cjs
LAYOUT_SHOTS=1 PW_CHANNEL=chrome PW_PORT=3378 npx playwright test test/e2e/layout/edit-zoom.spec.js
git diff --check
```

- target.log 17/17 통과. 100→125→100, 137→150/125, 양 끝·모든 단계와 포인터·중앙 오차 ≤1px, 수치·미수정·잘못된 입력·조합·Esc, Ctrl+휠·일반 휠·Space·폭 맞춤, 메뉴 복귀, PNG 전체 픽셀 동일, 그룹·맞춤선·미리보기·비교 포함.
- build.log tsc 및 Vite 성공. frontend/dist/index.html과 연결된 index-BsHrZ0v8.js(924242 B), index-CvLczMmO.css(52631 B) 확인. 500 kB 초과 청크 경고. operate.log 로컬 Vite preview, Chrome으로 실제 dist 파일 가져오기·입력·좌우 클릭 100→125→100, 137→125, 401 오류·Esc 125 유지, 맞춤 52%, 페이지 예외 0. 임시 조작 스크립트·로그·캡처는 게시 제외.
- shots.log 9/9 통과(타깃 중 EDIT-1 재실행). test-results/layout-shots/edit-zoom-{390,768,1150,1280}.png 각 높이 900 및 test-results/edit-1/invalid.png 육안 확인. 좁은 두 폭 안내 유지, 넓은 두 폭 버튼 정렬·순서·활성·잘림 없음, 오류와 파일 버튼 모두 보임.
- 미실행은 EDIT-2·3, 전체 회귀를 포함하는 원격 verify, 백엔드·렌더 워커·실서비스·실계정·실물 한글 입력기, 커밋·push·PR·CI·배포. 이번 요청은 시니어 작업만 승인. 다음은 사용자 지시로 주니어 EDIT-1 §4(중간 step 끝)에서 전체 회귀 1회, 결과 문서·게시·CI 및 리뷰 확인. 머지는 사용자 담당.

## EDIT-1 주니어 4단계 · 2026-12-29

사용자가 중간 step 종료 회귀 1회와 EDIT-1 커밋·push·main PR·CI 및 리뷰 처리·결과 문서 게시를 승인했다. feat/edit-1-zoom 시작 HEAD 707380e와 origin/main 일치, 인계 6파일 일치, 열린 PR 없음. 미추적 backend/bin/은 제외했다. 제품·시험 5파일은 65087fa, 진행·결과·인수인계는 별도 문서 커밋으로 분리한다.

- 명세·시안과 diff, 공통·React 체크리스트 대조. 원격 verify 종료 0, Chrome 전체 E2E 종료 1, 실패 6건만 지정 Chromium 재검증 종료 0. 기존 단언과 구현 유지.
- 2b767de 게시 후 main 대상 PR #83을 생성했다. bash ~/config/bin/pr-wait.sh 83 종료 3. P2 두 건 중 일반 휠 이동 후 미리보기 클릭 영역 불일치 재현, Space 활성화는 기존 헤더 가드로 통과했다.
- 523879b에서 frontend/src/canvas/editor.ts 일반 휠 이동 후 notify 복원, test/e2e/frames-view.spec.js에 썸네일 갱신 후 버튼·캔버스 이동량 검사, test/e2e/layout/edit-zoom.spec.js에 Space 진입·Esc 복귀 검사를 추가했다. 제품 문구 변경 없음. 타깃 12/12 및 npm run build 성공. 두 답글과 resolve 후 같은 대기 명령 종료 0. [결과](../결과/EDIT-1_배율.md)에 세부 명령·판정 기록, 인수인계 메모 §1·2·7 갱신. 문서 push 후 최종 확인은 세션 보고에 남긴다. 사용자 머지·EDIT-2·3·배포 제외.

## EDIT-2 시니어 · 2026-12-29

gh pr view 83에서 main MERGED(9745736) 확인. git fetch origin main, git switch main, git merge --ff-only origin/main(707380e → 9745736), git switch -c feat/edit-2-drawing. 열린 PR 없음. 기존 미추적 backend/bin/ 보존. 입력은 §재개, 인수인계, EDIT-1 결과, EDIT 명세 P3·P4와 V2·V5·V7, 시안 A+A.

### 배치 약속 (Red 전)

| 상태 | 폭과 열 | 맞춤 그룹 |
| --- | --- | --- |
| 좁은 화면 | 390·768×900 안내 1열 | 기존 도구 숨김 |
| 빈 화면·편집 | 1150·1280×900 레이어·무대·속성 3열, 돋보기 다음 그리기, 빈 화면 비활성 | 상단 tbRow:center-y@1150 유지, 하단 9버튼 editTools:center-y@1150 |
| 그리기 활성 | 같은 3열, 하단 바로 위 시안에 추가 및 9도구 한 줄, 기본 사각형 | drawTools:center-y@1150, 하단과 보조 줄 drawBars:center-x@1150 |

### 계약 대조와 승인 대기

- frontend/src/model.ts:31–55, store/serialize.ts:29–39,85–88은 기존 box·text와 image/icons 외 나머지 키 복제를 지원한다. store/db.ts:9,205–211은 v4로 열고 버전 변경 시 연결을 닫는다. cloud/content.ts:62–72,86,142–152,184–198은 업로드할 때 리프 키를 전달하지만 복원할 때 미등록 키를 버리고 본문 추가 키는 거부한다. store/parts.ts:91–104는 파츠 재배치 때 library로 바꾼다.
- frontend/src/export/download.ts:53–103,110–125의 PNG·오버레이는 objectFor 공유. JSON은 export/scene.mjs:96–133 및 Kotlin dyh/mcp/SceneV1.kt:119 이하에서 필드를 열거하므로 양쪽에 선택 필드 반영 필요.
- backend/src/main/kotlin/dyh/workspace/FrameContent.kt:40,51–70,86–108은 본문 3키 제한, 리프 id와 자산 중심 검사. WorkspaceService.kt:716–759,848–884는 이전 본문 이력 보존 및 복원 시 재검사 후 saveFrame 사용. 구버전 누락과 명시적 구버전 이력 복원은 구별해야 한다.
- dyh/mcp/McpTools.kt:246–270,303–311은 권한 확인한 content 원문과 scene을 읽고 같은 revision 쓰기에서 AiContentValidator.kt:20–22,40–75로 입력 리프만 검사해 기존 리프가 사라져도 감지하지 못한다. mcp/publish/PublishWriter.kt:203–230,252–276의 HTML 재게시도 별도 전체 교체이므로 drawing 누락 방지 필요.
- 승인 요청안(미확정). 기존 box·text 유지, Leaf.drawing에 §3 type·points·padding 및 글자 박스 minHeight, content.drawingVersion=1과 서버 지원 표시, 미지원 서버 그리기 차단, 구버전 누락 저장 거부, IndexedDB v5. 기존 시안 권한과 PNG·JSON·썸네일·오버레이·MCP content/scene에 포함. MCP에서 기존 일반 리프 권한 유지, drawing 리프 원형 보존만 허용. annotations 제외.

### Red 및 재개

- 변경 파일은 개발산출물/진행_EDIT.md(선행 확인·배치·계약·검증 기록), test/e2e/layout/edit-drawing.spec.js(새 4폭 검사, 빈 화면 비활성·돋보기 다음 순서·Enter·시안에 추가·9도구 이름과 기본 선택·두 줄 정렬·공통 검사·선택 캡처). 제품 코드 변경 없음.
- PW_CHANNEL=chrome PW_PORT=3382 npx playwright test test/e2e/layout/edit-drawing.spec.js 종료 1. test-results/edit-2/red.log에서 390·768 통과, 1150·1280은 26행 그리기 버튼 미존재로 실패. 테스트용 Vite preview만 실행.
- 사용자 요청 2 및 명세 §3 계약 승인 대기. 승인 후 같은 EDIT-2 시니어 §0에서 계약 명세 반영과 V2·V5 실패 사례부터 계속한다. 제품 구현·Green·표준 빌드와 산출물·직접 조작과 4폭 캡처·주니어 인계 미실행. 전체 회귀·게시·CI·머지·배포·EDIT-3 제외. 미커밋.

### EDIT-2 §0 재개 · 2026-12-29

사용자 재개 지시로 앞의 계약 승인 대기를 해소했다. feat/edit-2-drawing HEAD 9745736, 기존 진행 파일·배치 spec 및 backend/bin/ 보존. #83 머지·main 동기화·배치 Red 미반복. 시니어 구현과 타깃 확인까지 승인, 게시·전체 회귀 권한은 이번 세션에 없음. 이전 계약 대조의 파일·행과 명세 §2·§3·V2·V5·V7 기준.

#### 변경 파일과 동작·문구 (32개)

- 개발산출물/명세/EDIT_확대와_그리기_AI표시.md — EDIT-2 승인 범위와 EDIT-3 제안 구분, 검수표 시점 정정. 개발산출물/진행_EDIT.md — 재개 상태·실행·인계 갱신.
- frontend/src/model.ts — 선택 Drawing 공용 타입, box/text·drawn·source null 유지. frontend/src/store/db.ts — v5, v4 documents 재생성 방지. 이전 연결 종료 동작 유지.
- frontend/src/App.tsx — 돋보기 다음 ‘그리기’, 보조 ‘시안에 추가’, 9개 버튼 title·눌림·키보드. 빈 화면·로딩·미리보기·이력·비교·읽기 전용·연결 제한·미지원 시 차단. 비활성 안내 ‘편집 가능한 시안과 그리기를 지원하는 저장소가 필요해요’. frontend/src/styles/app.css — 두 번째 도구 줄 중앙 정렬·간격.
- frontend/src/canvas/drawing.ts (신규) — ‘사각형·타원·직선·화살표·글자·글자 박스·펜·형광펜·지우개’, 역방향·Shift, 퇴화 도형 제외, 정규화 점·한 점·화살촉·지우개 선분 판정, 글 폭과 최소 높이 측정. 시안 색 #2452A5, 선 3, 형광펜 16·0.36, 글 16·600, 박스 여백 기본 8.
- frontend/src/canvas/editor.ts — draw 상태, 역좌표·아트보드 제한·실시간 표시·포인터 캡처/취소와 잠금/프레임 전환 정리, 최상단 선택·연속 획·지우개 한 드래그 한 이력, ‘글 입력’ textarea 조합 보호·줄바꿈·확정·취소·더블클릭·재측정, 그린 요소 Ctrl/Cmd+D 복제(+10px)와 기존 편집 이력 연결.
- frontend/src/canvas/objects.ts — 타원·경로와 글자 박스 여백, 그린 글자 그룹 렌더링. 편집·PNG·썸네일·오버레이 공용. frontend/src/Inspector.tsx — ‘시작점 X/Y’, ‘끝점 X/Y’, ‘채움 없음’, ‘안쪽 여백’, ‘글꼴’, 확장 도형 재질 제한. frontend/src/export/scene.mjs — JSON nodes에 있을 때만 drawing 포함.
- frontend/src/cloud/auth.ts 및 frontend/src/cloud/api.ts — CloudUser 선택 버전과 /me 두 읽기에서 1만 전달. frontend/src/cloud/content.ts — 버전·그리기 왕복과 지원/형식 검사, 원본·외부 자산·잘못된 버전·스타일·글자 박스·점 경로 오류. frontend/src/cloud/sync.ts — 문서 생성과 프레임 저장/덮어쓰기에서 지원 검사, 지원 서버 프레임 쓰기는 마지막 삭제에도 버전 전송. ‘그리기 파츠는 서버 업데이트 후 저장해 주세요.’, 용량 초과 시 ‘이미지나 획을 줄인 뒤 다시 저장해 주세요.’ 추가.
- backend/src/main/kotlin/dyh 아래 routes/MeRoutes.kt — /me에 drawingVersion 1. workspace/FrameContent.kt — 선택 버전 및 필수 3키, 중복 id·원본·종류·점·수치·크기·텍스트·외부 자산 검증과 경로별 오류. workspace/WorkspaceService.kt — 권한·revision 확인 뒤 버전 없는 쓰기의 기존 drawing 유실 거부, 명시적 이력 복원 허용. ‘그리기가 포함된 시안입니다. 최신 편집기로 다시 열어 주세요’.
- 같은 경로 mcp/SceneV1.kt — scene 선택 필드. mcp/AiContentValidator.kt — 기존 drawing 리프 목록과 원형 비교, ‘그리기 요소는 원형을 유지해야 해요’, 일반 리프 검증 유지. mcp/publish/PublishWriter.kt — HTML 재게시 대상별 기존 본문 검사. API 경로·HTTP 상태·서버 DB 스키마 불변.
- backend/src/test/resources/edit-drawing.json (신규) 및 test/cloud-content.test.js — 공용 한 점 예제, 버전·미지원·삭제·잘못된 점. backend/src/test/kotlin/dyh 아래 mcp/EditDrawingTest.kt (신규) — scene·MCP 추가/누락·점·버전, auth/AuthApiTest.kt — /me 키·값, workspace/HistoryApiTest.kt — 타인·viewer·회수·충돌·구버전 쓰기·양방향 이력 복원·명시 삭제.
- test/e2e 아래 edit-drawing.spec.js (신규) — 9도구·좌표·재열기·내보내기·취소·재편집·v4 보존. layout/edit-drawing.spec.js (기존 미추적 유지) — 4폭 도구와 정렬. layout/edit-zoom.spec.js — 하단 8→9개. projects.spec.js — v1·v3 이관 목표 v5. cloud.spec.js — 대역 서버 미지원과 마지막 획 삭제. frames-view.spec.js — 기본 획 오버레이 픽셀과 후보·자체 nodes 격리.

#### 실행 근거

로그는 test-results/edit-2/ 아래 로컬 증거다. 전체 회귀가 포함된 RemoteBuild verify/backend 대신 Mac에서 범위 지정 실행했다. .team_docs/rules/backend-kotlin.md는 이 체크아웃에 없어 CLAUDE.md와 실제 Kotlin 계약을 대조했다.

1. V5 node --test --test-name-pattern=EDIT-2 test/cloud-content.test.js 종료 1, v5-red.log 본문 3키 제한. V2 PW_PORT=3382 PW_CHANNEL=chrome npx playwright test '^.*e2e/edit-drawing.spec.js' 종료 1, v2-red.log 그리기 버튼 없음. 구현 전 확인했다.
2. 직접 검토 중 점 한 개는 원으로 명시 렌더링하고 v4 재이관·마지막 삭제·캡처 해제·재편집 높이·미지원 파츠를 점검했다. PNG 기대값은 기존 2배 규칙에 맞춰 780px로 수정. 재열기 뒤 좌표와 클라우드 클릭은 실제 viewport 기준으로, 오버레이는 저장한 점 중심으로 측정. 공유 API가 꺼진 시험 설정은 기존 CollaborationConfig로 수정했다.
3. node --test test/{cloud-content,cloud-api,scene,ai-content-parity}.test.js 종료 0, node.log 25/25.
4. PW_CHANNEL=chrome PW_PORT=3382 LAYOUT_SHOTS=1 npx playwright test 'edit-drawing.spec.js' 'edit-zoom.spec.js' 'layout/editor.spec.js' 'cloud.spec.js' 'frames-view.spec.js' 'projects.spec.js' -g 'EDIT-1 배치|편집기 배치|EDIT-2|S1 실제 v1|F8-2 v3|C4 편집|V4 내보내기' 종료 0, pw.log 22/22. 25·100·400% 이동 후 1px 이내, 한글 문자열·합성 조합 이벤트, Shift·Esc·pointercancel, 실제 PNG/JSON, 오버레이 점 픽셀, v1·v3·v4→5, 구버전 VersionError. test-results/layout-shots/edit-drawing-{390,768,1150,1280}.png 각 높이 900 직접 검토. 좁은 폭 안내, 넓은 폭 3열과 보조 줄 겹침 없음.
5. cd backend && JAVA_HOME=$(/usr/libexec/java_home -v 21) bash gradlew -Pkotlin.incremental=false assemble test --tests '*McpApiTest' --tests '*AuthApiTest' --tests '*PublishQueueTest' --tests '*EditDrawingTest' --tests '*SceneV1Test' --tests '*FrameSyncApiTest' --tests '*HistoryApiTest' --tests '*CollaborationApiTest' 종료 0, gradle.log 및 XML 57/57, 실패·오류·skip 0. 격리 PostgreSQL, 413·동시 수정은 기존 프레임 시험 포함. gradlew 실행 비트 없음으로 bash 사용, 도중 증분 컴파일 TestUser.class 오류 로그를 test-results/edit-2/에 보관하고 최종 증분 비활성. backend/build/libs/drawyourhtml-backend-0.1.0.jar 클래스 확인, distributions ZIP 무결성과 TAR 내 JAR 확인.
6. npm run build 종료 0, build.log. frontend/dist/index.html 참조 index-C7RI5uwa.js와 index-dXaZEcyu.css 실재·비어 있지 않음. 주 JS 936.65 kB 경고. node test-results/edit-2/direct.cjs 종료 0, 빌드본 Chrome에서 훅 없이 직접 사각형·화살표·글자 박스·펜·지우개·실행 취소·재열기 5레이어와 페이지 오류 0 확인. direct.png, direct.log, output.png 확인.
7. git diff --check 통과, staged 없음. 실물 한글 IME·운영 서버·실계정·실제 MCP HTML 재게시 통합·렌더 워커·사용자 UX 판정 미검증. 합성 입력·가짜 클라우드와 Kotlin 격리 API 검증을 구분한다. EDIT-3·전체 회귀·커밋·push·PR·CI·머지·배포 미실행.

다음은 사용자 지시로 EDIT-2 주니어 §4(중간 step 끝). 위 32파일만 대상으로 회귀 1회·결과/인수인계·게시·CI와 리뷰를 확인한다. backend/bin/과 로컬 증거 제외, 머지는 사용자 담당.

## EDIT-2 주니어 4단계 · 2026-12-29

사용자가 EDIT-2 중간 step 종료 회귀 1회와 커밋·push·main 대상 PR·CI 및 리뷰 처리·문서 갱신을 승인했다. `feat/edit-2-drawing` 시작 HEAD `9745736`(`origin/main` 일치), 시니어 인계 32파일 일치, 열린 PR 없음, 미추적 `backend/bin/` 보존.

- 시니어 증거(Node 25/25, Kotlin XML 57/57, Playwright 22/22, `frontend/dist` 산출물, Chrome 직접 조작, 4폭 스크린샷)와 현재 코드를 대조했다.
- 전체 회귀 1회: 원격 `verify` 종료 0(빌드 성공·Node 142/142), 원격 `backend` 종료 0(Kotlin 95/95, 실패 0), 로컬 Chrome 전체 E2E 363/370(EDIT-2 전건 통과, 기존 7건 실패) → Playwright 지정 Chromium v1255(`PW_WORKERS=2`) 재검증 7/7 종료 0. [결과](../결과/EDIT-2_그리기.md) 작성 및 인수인계 메모 §1·§2·§7 갱신.
- `26d19f0`(백엔드)·`2ea72c9`(프론트·테스트)·`9c9ee49`(문서) 게시 후 `main` 대상 [PR #84](https://github.com/choise-hun/drawyourhtml/pull/84) 생성. `bash ~/config/bin/pr-wait.sh 84` 종료 3(CI 20/20 통과, Codex P2 1건: 글자 박스 재편집 시 `minHeight` 덮어쓰기).
- `635ea95`에서 `frontend/src/canvas/editor.ts` `write()`의 기존 요소 재편집이 `{ text }` 패치만 `update()`로 넘기도록 수정하고 `test/e2e/edit-drawing.spec.js`에 회귀 테스트 추가(Red→Green 8/8, `npm run build` 성공). 답글 및 resolve 후 `pr-wait.sh 84` 종료 0(CI 20/20 통과, 미해결 0건). [결과](../결과/EDIT-2_그리기.md)와 인수인계 메모 갱신 후 문서 커밋 push, 최종 확인은 세션 보고에 남긴다. 사용자 머지·EDIT-3·배포 제외.

## EDIT-3 시니어 · 2026-12-29

gh pr view 84에서 MERGED(363b4cd) 확인. git fetch origin main, git switch main, git merge --ff-only origin/main(9745736 → 363b4cd), git switch -c feat/edit-3-ai-annotations. 열린 PR 없음. 미추적 backend/bin/ 보존.

### 계약 대조와 사용자 결정

- backend/src/main/kotlin/dyh/workspace/FrameContent.kt:106은 board·nodes·groups·drawingVersion 밖의 키를 거부한다. frontend/src/cloud/content.ts:216도 같은 키 제한으로 본문 전체를 거부한다. 양쪽 확장 필요.
- mcp/McpTools.kt:255,269의 read_frame은 저장 본문 전체를 content로 돌려준다. PAT로 본문을 읽는 경로는 여기뿐이다(routes/WorkspaceRoutes.kt:91 acceptPat=false, /me는 본문 없음).
- mcp/publish/PublishWriter.kt:233과 workspace/WorkspaceService.kt:688은 FrameContent.requireCompatible로 이전 본문의 그리기만 확인했다. 표시도 확인해야 한다.
- 사용자 결정 4건은 [명세](../명세/EDIT_확대와_그리기_AI표시.md) §3 표. 모두 추천안 채택.

### 배치 약속 (Red 전)

| 상태 | 폭과 열 | 맞춤 그룹 |
| --- | --- | --- |
| 좁은 화면 | 390·768×900 안내 1열 | 기존 도구 숨김 |
| 빈 화면·편집 | 1150·1280×900 레이어·무대·속성 3열, 그리기 다음 AI 표시, 빈 화면 비활성 | 하단 10버튼 editTools:center-y@1150 |
| AI 표시 활성 | 같은 3열, 하단 바로 위 AI에게만 표시 및 9도구 한 줄, 속성 칸은 AI 표시 목록으로 교체 | drawTools:center-y@1150, drawBars:center-x@1150 |
| 표시가 있는 선택 모드 | 속성 아래 AI 표시 목록과 숨기기. 표시가 없으면 기존 속성 칸 그대로 | 기존 xCol |

화면 기본값(AI). 요청 목록은 시안의 오른쪽 목록 자리를 따른다. 숨기기와 표시로 요청은 부가 기능이라 하단 도구 줄 대신 이 목록에 둔다(S-11). 선택은 기존 그룹 조작과 같이 클릭 = 묶음, 더블클릭 = 하나(S-20). 삭제는 확인 창 없이 실행 취소로 되돌린다(S-13).

### 변경 파일 (브랜치 feat/edit-3-ai-annotations, 기준 363b4cd, 전부 미커밋)

| 구역 | 파일 |
| --- | --- |
| 백엔드 | backend/src/main/kotlin/dyh/ 아래 workspace/FrameContent.kt·WorkspaceService.kt, mcp/McpTools.kt, mcp/publish/PublishWriter.kt, routes/MeRoutes.kt |
| 저장·클라우드 | frontend/src/ 아래 model.ts, store/db.ts·session.ts, cloud/api.ts·auth.ts·content.ts·sync.ts |
| 편집기·화면 | frontend/src/ 아래 canvas/editor.ts·drawing.ts, canvas/annotations.ts(신규), Annotations.tsx(신규), App.tsx, styles/app.css·templates.css |
| 전달 | frontend/src/ 아래 templates/handoff.ts·ImplementationRequest.tsx, export/download.ts |
| 새 시험 | backend/src/test/kotlin/dyh/mcp/EditAnnotationTest.kt, backend/src/test/resources/edit-annotations.json·edit-annotation-cases.json, test/e2e/edit-annotations.spec.js, test/e2e/layout/edit-annotations.spec.js, test/e2e/support/annotations.js |
| 고친 시험 | AuthApiTest.kt·EditDrawingTest.kt·PublishQueueTest.kt, test/cloud-content.test.js, test/e2e/projects.spec.js·edit-drawing.spec.js(DB v6), test/e2e/layout/edit-zoom.spec.js(하단 버튼 10개) |
| 문서 | 명세/EDIT_확대와_그리기_AI표시.md, 명세/화면계약_TPL_AI구현요청.md, 요구사항.md, 이 파일 |

backend/bin/은 이 작업과 무관한 미추적 폴더다. 커밋하지 않는다.

### 실행 결과

로그는 test-results/edit-3/, 캡처는 test-results/layout-shots/edit-annotations-*.png에 있다(둘 다 Git 제외).

| 검사 | 명령 | 결과 |
| --- | --- | --- |
| Red | 구현 전 Node EDIT-3 2건, Kotlin EditAnnotationTest | Node 2건 실패, Kotlin은 새 시그니처 부재로 컴파일 실패. E2E는 구현 전 실행하지 않았다 |
| Node | node --test test/{cloud-content,cloud-api,scene,ai-content-parity,design_rules}.test.js | 33/33 |
| Kotlin | gradlew assemble test, EditAnnotation·EditDrawing·McpApi·AuthApi·PublishQueue·SceneV1·FrameSyncApi·HistoryApi·CollaborationApi | 62/62 |
| E2E EDIT-3 | PW_CHANNEL=chrome PW_PORT=3390 npx playwright test, 새 spec 2개 | 16/16 (V3~V6, 4폭 배치) |
| E2E 관련 | edit-drawing, layout/edit-drawing, layout/edit-zoom, templates-request, history, frames-view, projects | 55/55 |
| E2E 클라우드·배치 | cloud, layout/templates-request·editor·history·frames | 88/88 |
| 빌드 | npm run build | 통과. 500kB 초과 묶음 경고만 있음 |
| 빌드본 조작 | vite preview + Chrome, test-results/edit-3/walk.cjs | 표시 2건 작성 → 4파일 저장·복사 → 새로고침 뒤 유지. 일반 JSON에 표시 글 없음. 콘솔에 404 1건(주소 미확인) |
| 캡처 | 390·768·1150·1280×900 | 육안 확인 |

### 구현 중 찾아 고친 결함 (모두 시험으로 재현 뒤 수정)

- 표시 선을 찾는 계산이 글 없는 요청의 표시 순서를 뒤집었다.
- 속성 칸에 적던 요청 글이 캔버스를 누르면 사라졌다.
- 도구를 바꿔도 고른 요청 강조와 나머지 흐림이 화면에 남았다.
- 긴 요청 글이 속성 칸을 가로로 밀어냈다. 이 칸은 G1 예외라 배치 spec에 넘침 검사를 따로 넣었다.

자체 점검으로 고친 것. 지우개로 고른 획을 끌면 지워지지 않고 옮겨지던 동작(시험 추가), 확대 때 글이 흐려질 수 있는 캐시(400% 캡처 확인), 표시 추가 중 안내 문구.

### 미실행 범위

전체 회귀, 커밋·push·PR·CI, 독립 리뷰. 실물 한글 입력기, 실제 클라우드 계정·운영 서버, 외부 AI에 파일을 붙이는 실전달, 실제 MCP 클라이언트, 사용자 UX 판정. E2E의 클라우드는 가짜 서버이고 서버 계약은 Kotlin 시험으로만 확인했다. Playwright 지정 headless shell이 이 PC에 없어 설치된 Chrome으로 실행했다.

### 범위 밖 발견 (고치지 않음)

- 글자 폭이 빠듯한 한 줄 글(예: 40px 0:14)이 캔버스에서 두 줄로 꺾인다. canvas/objects.ts의 글자 처리이며 이번에 바꾸지 않았다.
- MCP 리소스 frame-content.schema.json에 EDIT-2의 drawingVersion이 빠져 있다.

### 배포 순서

백엔드를 먼저 올린다. 새 화면은 GET /api/v1/me의 annotationVersion=1을 받아야 연결 시안에서 AI 표시를 켠다. 새로고침하지 않은 구버전 탭은 새로 저장된 시안을 열지 못한다(승인된 단점).

### 다음 세션

주니어(Gemini) 4단계, 마감 종류는 중간 step 끝. 이 절과 [명세](../명세/EDIT_확대와_그리기_AI표시.md)를 읽고 시작한다. 결과 파일은 결과/EDIT-3_AI표시.md로 만든다. EDIT의 마지막 step이므로 진행 파일의 완료 폴더 이동과 인수인계 정리도 같은 PR에서 한다.

## EDIT-3 시니어 §0 재개 · 2026-12-30

- 시작 시 위 39개 파일이 이미 미커밋 상태였다(수정 31·신규 8). git status --short, git branch --show-current, 인수인계 메모, gh pr list --state open(없음), gh pr view 84(MERGED, main) 확인. git fetch origin main 후 HEAD·main·origin/main 동일 확인, git switch main && git merge --ff-only origin/main(Already up to date) 후 기존 feat/edit-3-ai-annotations 복귀. 기준 363b4cdd04a620b39290e8755e0f6f3e35bc1694. 미추적 backend/bin/ 보존.
- 명세 §3에 기록된 4건의 사용자 승인 적용. 현재 코드 대조는 frontend/src/store/db.ts:9(v6), cloud/content.ts:63–72,296–343(선택 키·지원 확인), cloud/sync.ts:720,1430(프레임 교체), App.tsx:1954,2883–2884(지원·공유 안내), Annotations.tsx:46–61,86(잠금), backend/src/main/kotlin/dyh/ 아래 routes/MeRoutes.kt:35, workspace/FrameContent.kt:64–69,223–226, WorkspaceService.kt:691(누락 차단), mcp/McpTools.kt:270,304,313–317(읽기 제외·직접 입력 거부·저장본 병합), mcp/publish/PublishWriter.kt:235(재게시 차단). 선택 전달은 templates/handoff.ts:39–50, App.tsx:1715–1719,2978–2979, export/download.ts:139–163. 추가 계약 변경 없음.

### 재개 후 변경 전부

- frontend/src/templates/ImplementationRequest.tsx:239 요청 체크 변경 시 저장 정보를 즉시 지워 같은 선택으로 돌아가도 이전 파일명이 복사 전문에 되살아나지 않는다.
- frontend/src/export/download.ts:145–163 장면·요청 JSON을 모두 첫 다운로드 전에 생성한다. 표시 전달에서 JSON 생성 실패 시 해당 파일명을 기존 FileError 문구로 안내한다. 브라우저가 다운로드 시작 후 차단한 파일까지 복구하는 기능은 없다.
- test/e2e/edit-annotations.spec.js:357–361,408–425 선택 복귀 시 파일명 폐기, 마지막 JSON 생성 실패 시 파일명·다운로드 0개·재시도 4개 검증 추가. 제품 문구·프롬프트 변경 없음.
- 개발산출물/진행_EDIT.md에 재개 기록 추가. 위 변경 파일 표의 나머지 35개는 보존했다.

### 검증과 인계

로그는 test-results/edit-3/resume/ 아래. 전체 회귀가 포함된 RemoteBuild verify/backend는 주니어 범위라 Mac에서 타깃만 실행했다.

1. 앞선 구현 당시 누락된 배치 Red는 사후 재현이다. git archive HEAD 임시 사본에 배치 spec과 support/annotations.js를 복사하고 PW_CHANNEL=chrome PW_PORT=3393 npx playwright test layout/edit-annotations.spec.js 종료 1. 390·768 통과, 1150·1280 AI 표시 버튼 부재로 25행 실패(red.log). 현재 작업 트리에서 edit-annotations.spec.js -g '고른 두 요청', -g '일반 진입' 각각 수정 전 종료 1(selection-red.log, json-red.log). 이전 파일명 재노출과 요청 JSON 실패 시 일반 오류 확인.
2. node --test test/{cloud-content,cloud-api,scene,ai-content-parity,design_rules}.test.js 종료 0, 33/33(node-final.log).
3. cd backend && JAVA_HOME=$(/usr/libexec/java_home -v 21) bash gradlew -Pkotlin.incremental=false assemble test --tests '*EditAnnotationTest' --tests '*McpApiTest' --tests '*AuthApiTest' --tests '*PublishQueueTest' --tests '*EditDrawingTest' --tests '*SceneV1Test' --tests '*FrameSyncApiTest' --tests '*HistoryApiTest' --tests '*CollaborationApiTest' 종료 0(kotlin.log), XML 9개 62/62 실패·오류·skip 0. JAR FrameContent.class, ZIP 무결성, TAR 내부 JAR 확인.
4. PW_CHANNEL=chrome PW_WORKERS=4 PW_PORT=3393 LAYOUT_SHOTS=1 npx playwright test 'edit-annotations.spec.js' 'templates-request.spec.js' 종료 0, 29/29(final.log). V3~V7 및 전달 화면. test-results/layout-shots/edit-annotations-{390,768,1150,1280}.png 높이 900. 좁은 폭 안내 및 넓은 폭 3열·두 도구 줄·요청 목록과 1280 요청 창 육안 확인.
5. npm run build 종료 0(build-final.log, 500 kB 경고). frontend/dist/index.html 참조 JS·CSS 비어 있지 않음. vite preview frontend --port 3394 --strictPort 및 node test-results/edit-3/resume/walk.cjs 종료 0(walk.log). Chrome 시험 훅 없이 HTML 열기→사각형·펜 요청 두 건→300%·폭 맞춤→저장과 복사→재열기 두 건 유지. Node로 파일 4개·전문 파일명·요청 글 일치, 일반 JSON 글 제외 확인. 콘솔 404는 /favicon.ico 한 건.
6. git diff --check 통과. staged 없음, 39개 전부 미커밋. 앞 절 미실행 범위 유지(실계정·실기 IME·외부 AI·실제 MCP 클라이언트·사용자 UX 판정·전체 회귀·독립 리뷰·Git 게시·CI·머지·배포 없음). 주니어 §4 중간 step 끝으로 인계. 결과 파일 작성과 진행 파일 이동은 주니어 범위.

## EDIT-3 주니어 4단계 (중간 step 끝) · 2026-12-30

- 시니어 추가 수정 2건(`ImplementationRequest.tsx:239` 선택 복귀 시 이전 저장 파일명 폐기, `download.ts:145–163` 첫 다운로드 전 JSON 생성 완료 및 `FileError` 안내)과 `edit-annotations.spec.js` 회귀 테스트를 승인 명세와 대조했다.
- 전체 회귀 초회 `verify`에서 `test/guardrail_checklist.test.js`가 `test/e2e/edit-annotations.spec.js:42`의 `page.waitForTimeout(200)`을 검출해(143/144), 다운로드 완료(`d.path()`) 대기와 `try/finally` 리스너 정리로 수정했다.
- 원격 `verify` 종료 0 (`tsc --noEmit && vite build frontend` 성공, Node 144/144 통과), 원격 `backend` 종료 0 (`BUILD SUCCESSFUL`, 테스트 100/100 통과).
- 로컬 전체 E2E(`PW_CHANNEL=chrome PW_PORT=3395 npm run test:e2e`): 383 passed / 4 failed(EDIT-3 관련 전원 통과). 수정본 `edit-annotations` E2E 16/16 재통과, 실패 4건(`canvas` DEF-001, `home-tabs` 썸네일 경합, `layout/templates-gallery` 1150·1280)은 Playwright 지정 Chromium v1255(`PW_WORKERS=2 PW_PORT=3397`)에서 4/4 통과.
- 결과 파일 `개발산출물/결과/EDIT-3_AI표시.md` 신규 작성, `인수인계_메모.md` 갱신, EDIT 마지막 step 완료에 따라 이 진행 파일을 `개발산출물/완료/진행_EDIT.md`로 이동.
- [PR #85](https://github.com/choise-hun/drawyourhtml/pull/85) (`623cb0d`) CI 20/20 통과, Codex 자동 리뷰 P2 2건(`editor.ts` redo 시 `current` 초기화, 펜/형광펜 닫힌 루프 클릭 오인) 재현(Red 2/2) → `1c16989` 수정·회귀 테스트 추가(Green 16/16, `npm run build`, 가드레일 3/3) → 답글·resolve 후 `pr-wait.sh 85` 종료 0(CI 20/20, 미해결 스레드 0건). 문서 커밋 push 후 최종 `pr-wait.sh` 확인은 세션 보고에 남긴다. 사용자 머지·관문 적대적 리뷰·배포 제외.

## EDIT 관문 적대적 리뷰 · 2026-12-30

- PR #85 머지(`83235ba`) 확인 후 `main`에서 Claude Opus 5.6이 수행했다. 판정 **조건부 통과**: S1 0건, S2 `DEF-071`~`074` 로컬 수정, S3 `DEF-075` 기록.
- 주니어 4단계(`fix/edit-gate`, [PR #86](https://github.com/choise-hun/drawyourhtml/pull/86))에서 전체 회귀(`RemoteBuild verify` 144/144, `backend` 101/101, Playwright 지정 Chromium v1255 전체 E2E 391/392 + `templates-gallery.spec.js` 대기 보강 후 9/9, `DEF-001` 통과), `~/config` 하네스 단일 파일 커밋(`bdae4ad`), CI 20/20 통과 및 Codex 자동 리뷰 지적 0건(`f9b3802`)을 확인했다. 근거·변이·미검증 범위는 [EDIT 관문 결과](../결과/EDIT_관문.md)에 있다. 사용자 머지 후 백엔드 선배포와 UX 판정으로 이어진다.
