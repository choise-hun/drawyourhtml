# TPL · 템플릿과 AI 활용 보조 기능 통합

- **목표:** 사용자가 직접 고른 화면과 AI가 적재 범위 안에서 선택한 화면을 모두 현행 편집기로 가져와 수정한 뒤, 최종 프레임(PNG+JSON 또는 MCP `revision`)으로 외부 AI에게 구현을 요청한다.
- **근거 문서:**
  - [TPL 세부 명세 v1.1 (확정)](명세/TPL_템플릿_AI_통합_구현명세.md)
  - [TPL 확정 시안](시안/TPL_시안.html)
  - [디자인 규칙 (TPL 배치 확정)](../DESIGN.md)
  - [상용 서비스 계획](../계획/상용_서비스_계획.md)
  - [명세 검토·시안 확정 결과](결과/TPL_명세검토_시안확정.md)
- **승인 범위 및 결정 (2026-12-14):**
  - 명세 검토·시안 확정 완료(화면 1~4 전부 후보 A 채택, 차선 없음, 이유: 사용자 결정).
  - 정책 P-1~P-4 전부 추천안 확정 + P-5(미지정 항목 3단계 동작: 1순위 적재 템플릿 준수 → 2순위 미지정 시 시안 확인/비시안은 AI 임의 보완 명시 → 3순위 사용자 추가·수정) 확정.
  - 화면 4(`AI 구현 요청` 창) `목표·범위 입력`에 **AI에게 보내는 구현 명령** 안내 문구 포함 확정.
  - 백엔드/DB 스키마/MCP 도구 신규 추가 없음(기존 계약 유지).

## 1. 단계 표

| Step | 작업 내용 | 담당 | 입력 파일 | 결과 파일 | 완료 기준 | 권장 Effort | 상태 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TPL-0 | 명세 검토(P1~P7 대조) 및 화면 시안 확정 | 시니어 | `명세/TPL_템플릿_AI_통합_구현명세.md`, `DESIGN.md` | `결과/TPL_명세검토_시안확정.md`, `시안/TPL_시안.html` | P1~P7 검증, 시안·§8 확정 반영, PR·CI 통과 | 높음 | **완료 (PR #57)** |
| TPL-1a | 좌측 사이드바·홈/템플릿/편집기 전환·`nonEditor` 가드 | 시니어 직접 구현 | `진행_TPL.md`, `명세/TPL_템플릿_AI_통합_구현명세.md` §2·§7, `시안/TPL_시안.html` | `결과/TPL-1a_사이드바_전환.md` | V1 통과(저장 실패 유지, 숨은 캔버스 `inert`/단축키 차단, 44px 레일+덮개) | 높음 | **완료 (PR #58)** |
| TPL-1b | 버전 카탈로그·3열 16:9 탐색·검색/필터/정렬·본문 상세 | 시니어 직접 구현 | `진행_TPL.md`, 명세 §2·§3 | `결과/TPL-1b_카탈로그_탐색.md` | V2 통과(1413/1280/1150 정렬, 뒤로 복원, 빈/오류 상태) | 중간 | **완료 (PR #59)** |
| TPL-1c | 화면·파츠 원본 적재 및 기존 세션 비파괴 추가(`?deviceFiles=1`) | 시니어 직접 구현 | `진행_TPL.md`, 명세 §3·§6.1 | `결과/TPL-1c_편집기_가져오기.md` | V3·V4·V7 통과(기존 파일 불변, 취소/권한 차단) | 높음 | **완료 (PR #60)** |
| TPL-1d | 편집기 `AI 구현 요청` 모달(파일 PNG+JSON / MCP 읽기) | 시니어 직접 구현 | `진행_TPL.md`, 명세 §6.2·§6.3 | `결과/TPL-1d_구현요청.md` | V5·V6·V7 통과(AI 명령 안내, dirty/revision 차단) | 높음 | **완료 (PR #61)** |
| TPL-1 관문 | 적대적 리뷰(Codex)·결함 수정(`DEF-055`~`058`)·전체 회귀·PR | 적대적 리뷰어(Codex) + 주니어 4단계 | `명세/TPL_*`, 화면계약 3종, `진행_TPL.md` §3-5 | `결과/TPL-1_관문.md` | S1 0, S2 수정·전체 회귀 통과, PR CI·리뷰 완료 | 높음 | **조건부 통과 (PR #62 CI·리뷰 완료)** |
| TPL-2a | 후보 체크·선택함(버전 고정·함께 필요함·선택 수 공지)·테마 프리셋 4종·슬롯 계약 | 시니어 직접 구현 | `진행_TPL.md`, 명세 §2.2·§3·§4 | `결과/TPL-2a_선택함_테마.md` | V2 선택 수 복원·V7 계정 교체 폐기 통과, 카탈로그 테마·슬롯 검증 | 높음 | **완료 (PR #63 머지 `1a56a49`)** |
| TPL-2b | 기획·초안 요청(`dyh.brief/v1` 복사)·응답 붙여넣기 검증(`validateChoice`, `selected`/`partial_fit`/`no_fit`·오류 코드·`proposedAdditions`) | 시니어 직접 구현 | `진행_TPL.md` §3-6, 명세 §4 | `결과/TPL-2b_기획_초안_요청.md` | V8 통과(1순위 적재 준수, 미지정 보완 확인, 응답 실패 때 기존 조합 유지), `selection.rev` 변경 시 `STALE_REQUEST` | 높음 | **완료 (PR #64 머지 `9d67e6b`)** |
| TPL-2c | 조립 3분할(좌 계층 요약·중 프리뷰·우 출력)·`compose.ts`·프리뷰·편집기로 가져오기 연결 | 시니어 직접 구현 | `진행_TPL.md` §3-6, 명세 §2.1·§3·§4·§6.1 | `결과/TPL-2c_조립_프리뷰.md` | V9 통과(문구만 반영·화면 교체 거절·같은 폭 프리뷰), TPL-2 중간 step 끝 전체 회귀 | 높음 | **완료 (PR #65 머지 `1a659de`)** |
| TPL-2 관문 | 적대적 리뷰(Codex)·결함 수정(`DEF-060`~`063`, `064`)·전체 회귀·PR | 적대적 리뷰어(Codex) + 주니어 4단계 | `명세/TPL_*`, 화면계약_TPL_선택함, `진행_TPL.md` §3-9 | `결과/TPL-2_관문.md` | S1 0, S2 수정·전체 회귀 통과, PR CI·리뷰 완료 (V12 외부 AI·사용자 판정 별도) | 높음 | **조건부 통과 (PR #66 CI·리뷰 완료)** |
| TPL-3a | AI 규칙 선택(4모델·11팩·3번들)·잠긴 고정 규칙·충돌 판정 | 시니어 직접 구현 | `진행_TPL.md` §3-10, 명세 §5.1, `명세/화면계약_TPL_AI규칙.md` | `결과/TPL-3a_규칙_선택.md` | V10 중 선택·판정 통과(단독·복수·번들·트랙, Local 상한 전파 0) | 높음 | **완료 (PR #67 CI·리뷰 완료)** |
| TPL-3b | 파일별 컴파일·단계 멘트·토큰·압축·복사·설정 저장과 복원 | 시니어 직접 구현 | `진행_TPL.md` §3-10, 명세 §5.2 | `결과/TPL-3b_컴파일_설정.md` | V10 나머지(탭·복사 본문 일치)·V11 | 높음 | **완료 (PR #68 CI·리뷰 완료, P1 2건 반영)** |
| TPL-3c | 사용자 규칙·프리셋 편집·ZIP·통합 내보내기 | 시니어 직접 구현 | `진행_TPL.md`, 명세 §5.2, 계획 `TPL-W4` | `결과/TPL-3c_패키지.md` | V10~V12, TPL-3 끝 전체 회귀 | 높음 | **완료 (PR #69 머지 `05f20dc`)** |
| TPL-3 관문 | 적대적 리뷰(Claude Opus 5.6, 새 세션)·결함 수정(`DEF-065`~`069`, `070` 기록)·전체 회귀·PR | 적대적 리뷰어 + 주니어 4단계 | 명세 §5, 화면계약_TPL_AI규칙, §3-10~12 | `결과/TPL-3_관문.md` | S1 0, S2 수정, 전체 회귀·CI·리뷰 (V12·사용자 화면 판정 별도) | 높음 | **조건부 통과** — 전체 회귀 319/319, PR #70 머지 `e137190`, V12·버튼 후속은 §3-13 |

## 2. 실행·검증 명령

- 문서 전용 단계(`TPL-0`): `git diff --check`, 링크·인코딩(UTF-8/LF)·시안 브라우저 확인.
- 구현 단계(`TPL-1a`~): `npm run build`, `npm test`, `npm run test:e2e -- --grep TPL` (`?deviceFiles=1` 포함), 레이아웃 4폭 스크린샷(`390/768/1150/1280` + `1413`).

## 3. 겪은 문제·주의 사항

- `App.tsx:1502`의 `home` 불리언이 `inert`, `onDragOver`/`onDrop`, `data-canvas-keys`, `shortcut.current`, `TopTabBar` 등에 직접 연결되어 있으므로 `TPL-1a`에서 `nonEditor` 경계로 일괄 분리해야 숨은 캔버스 입력 누수를 막을 수 있다.
- 테스트 모드에서는 `DEVICE_FILES`(`App.tsx:41`)가 기본 `false`이므로 `TPL-1c` E2E는 `?deviceFiles=1`로 신규 파일 추가 경로를 검증해야 한다.

- 캔버스 글자 편집을 코드에서 끝낼 때 Fabric `exitEditing()`을 직접 부르지 않는다. 글자가 바뀌었으면 종료 이벤트 안에서 다시 그려져 예외가 나고 뒤 동작이 멈춘다. `Editor.finishText()`를 쓴다(TPL-1a에서 발견).
- E2E에서 캔버스 글자를 더블클릭하려면 글자를 크게 둔다. 축소 배율에서 작은 글자 상자는 크기 조절 손잡이에 가려 편집에 들어가지 않는다.

## 3-1. TPL-1a 인계 기록 (2026-12-16, win)

**상태:** 브랜치 `step/TPL-1a`(기준 `ca311a9`, PR #57 머지 확인). **전부 미커밋.** 커밋·push·PR·CI·결과 파일은 하지 않았다.

**변경 파일:** `frontend/src/App.tsx`, `frontend/src/HomeView.tsx`, `frontend/src/canvas/editor.ts`, `frontend/src/main.tsx`, `frontend/src/templates/WorkspaceNav.tsx`(신규), `frontend/src/styles/templates.css`(신규), `test/e2e/templates-nav.spec.js`(신규), `test/e2e/layout/workspace-nav.spec.js`(신규), `test/e2e/layout/home-tabs.spec.js`, `test/e2e/layout/frames.spec.js`, `개발산출물/명세/화면계약_TPL_작업공간.md`(신규), `개발산출물/진행_TPL.md`

**동작과 결정**
- `App.tsx`: 화면 값에 `templates`를 더하고 숨은 편집기 차단(`inert`·드롭·단축키·내보내기·상단 상태·협업 연결)을 `nonEditor`로 묶었다. `goHome`은 `goPage('home' | 'templates')`로 바뀌었다.
- 저장 실패면 편집기에 남고 알림에 `다시 시도`를 준다. 저장 충돌은 재시도로 풀리지 않아 기존 안내만 둔다.
- 뒤로·앞으로는 `history.state.dyhPage`로 템플릿과 최근 항목을 가른다. 주소에는 아무것도 더하지 않는다.
- 프로젝트 검색은 Home 도구 줄에서 사이드바로 **옮겼다**(명세 §2.1, 같은 검색을 두 곳에 두지 않음).
- 템플릿 본문은 제목과 빈 상태만 있는 `TODO(stub)`이다. `TPL-1b`의 Gallery가 대신한다.
- **함께 고친 기존 결함:** 캔버스 글자 편집 중에 화면을 옮기면 입력이 사라졌다. 이동 전에 편집을 확정한다(`Editor.finishText()`).
- 명세 §7의 `templates-nav.spec.ts`는 저장소의 다른 spec과 같게 `.js`로 만들었다.

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `PW_PORT=3201 npx playwright test templates-nav layout/workspace-nav` (구현 전) | 8 실패·2 통과. 실패는 사이드바 없음, 통과는 390·768 진입 안내 |
| `npx tsc --noEmit` | 오류 0 |
| `node --test test/design_rules.test.js test/guardrail_checklist.test.js` | 9 통과 |
| `PW_PORT=3201 npx playwright test test/e2e/templates-nav test/e2e/home-tabs test/e2e/layout test/e2e/canvas test/e2e/frames-view test/e2e/design-files-cloud test/e2e/projects` | 107 통과 |
| `PW_PORT=3201 npx playwright test layout/frames cloud.spec -g "배치\|Home\|홈\|계정\|URL\|링크"` | 19 통과(마지막 알림 조건 수정 전 실행) |
| 변이 4종: 드롭·캔버스 키·내보내기 키·`inert` 가드를 하나씩 무력화 | 4종 모두 V1 테스트가 실패로 잡음. 원상 복구함 |
| 로컬 dev 서버(테스트 모드 아님) 1150·1413 조작 | 가져오기 → 저장 실패 → `다시 시도` → 템플릿 → 같은 파일 복귀 → 덮개 확인 |

**기존 테스트 기대값 변경(확정 시안의 결과):** Home 카드 열 수 1150 4→3·1280 5→4(사이드바 폭), 시안 전환 줄 폭과 미리보기 무대의 왼쪽 44px(레일).

**시안 대조 (정할 것 1 후보 A, 구현자 자체 점검 — 최종 판정은 사용자)**

| 요소 | 시안 | 구현 | 판정 |
| --- | --- | --- | --- |
| 탐색 사이드바 | 224px(1150대 192px), 검색·최근 항목·템플릿·구분선·편집기·프로젝트 | 같음 | 같음 |
| 편집기 레일 | 44px, 펼치기·템플릿·편집기 | 같음 | 같음 |
| 덮개 | 캔버스 위, 좌표 불변, `×` | 224px, 무대 좌표·배율 불변 | 같음 |
| 템플릿 본문 | 3열 카드 | 빈 상태 | 다름 — `TPL-1b` 범위 |

스크린샷은 spec이 `test-results/playwright/layout-workspace-nav-*/`에 남긴다(커밋 안 함). 레이아웃 예외: 사이드바 프로젝트명 말줄임 `G3`, 덮개 `G1`.

**흐름 점검(자체):** 편집기→템플릿→같은 파일 2번 누름, 저장 실패 뒤 이동 2번 누름. F1~F5에서 막힌 곳 없음.

**미실행:** 전체 회귀(`TPL-1d`에서 일괄), 전체 `npm test`, `npm run build` 스크립트 자체(`tsc`와 `vite build`는 따로 통과), `cloud.spec` 나머지와 `parts`·`parts-drop`·`editor`·`glass`·`groups`·`history`·`export-view`·`frames-import`·`align`·`mcp-settings`·`local-design` spec, 실제 클라우드 계정, mac·Safari, 다른 모델의 적대적 리뷰.

**4단계 주니어 마감 (2026-12-16, PR #58):**
- `layout/frames`·`cloud.spec` 타깃 19건 재실행 통과 확인 후 시니어 변경 12개 파일 커밋(`dddd735`)·push 및 PR #58 생성.
- CI에서 `align.spec.js`·`groups.spec.js`가 좌측 44px 레일 추가로 인한 무대 폭 감소(`189%`)로 `200%` 단언에 실패 → `setViewportSize` `1272` → `1316`px(`1272+44`) 갱신 후 로컬 7건 통과 및 커밋(`0386fdb`)·push.
- `pr-wait.sh 58` 기준 체크 20/20 통과, `chatgpt-codex-connector[bot]` 리뷰 findings 0건 확인.

## 3-2. TPL-1b 인계 기록 (2026-12-16, win)

**상태:** 브랜치 `step/TPL-1b`(기준 `0a118a2`, PR #58 머지 확인). **전부 미커밋.** 커밋·push·PR·CI·결과 파일은 하지 않았다.

**변경 파일:** `frontend/src/App.tsx`, `frontend/src/styles/templates.css`, `frontend/src/templates/Gallery.tsx`(신규), `frontend/src/templates/catalog.ts`(신규), `frontend/public/templates/catalog.json`·`thumbs/*.svg` 8개(신규), `test/e2e/templates-gallery.spec.js`(신규), `test/e2e/layout/templates-gallery.spec.js`(신규), `test/e2e/support/catalog.js`(신규), `test/e2e/templates-nav.spec.js`, `개발산출물/명세/화면계약_TPL_템플릿_탐색.md`(신규), `개발산출물/진행_TPL.md`

**동작과 결정**
- 카탈로그는 `/templates/catalog.json`(화면 5·부품 3·동작 3, 모두 자체 제작). 그림은 리소스 키로만 찾는다. 목록 형식이 다르면 `템플릿을 열 수 없어요`, 손상·중복·누락 참조·순환 항목만 뺀다. 10초가 지나면 읽기를 중단한다.
- 상세는 본문 전환. 검색·분류·필터·정렬·스크롤·초점은 탭 메모리에 두고 `history.state`에는 항목 ID(`dyhTpl`)만 남긴다. 계정이 바뀌면 버린다. 상세·분류는 기록을 더하고 검색·필터·정렬은 지금 항목을 갱신한다.
- `App.tsx` 뒤로/앞으로: 템플릿 안 이동은 Gallery가 맡고, 새 기록에는 `dyhTpl`을 넘기지 않는다.
- 사이드바로 돌아오면 마지막에 보던 상태, 새로고침은 처음 목록이다.

**승인 경계에 따라 넣지 않은 것**
- 카드 `+/✓` 체크·`선택함`(시안 정할 것 2): 단계 표에 따라 `TPL-2a`. 그래서 V2의 `선택 수` 복원은 `TPL-2a`에서 검사한다.
- `편집기로 가져오기`, 원본 HTML, 상세의 상태·폭·테마 전환 미리보기: `TPL-1c`(지금은 대표 그림 한 장과 지원 폭·상태 목록).
- 테마(preset) 4종·슬롯: `TPL-2`. 화면의 `presetRefs`·`slots`는 비어 있고 `defaultPreset`은 `null`이다. 명세 §3.1의 필수 조건 검증도 그때 더한다.
- 표준 A/B/C는 `mobile-checkout` 항목(`spec-v1`)만 있고 원본 파일은 `TPL-1c`에서 만든다.

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `PW_PORT=3201 npx playwright test templates-gallery` (구현 전) | 12 실패 |
| `PW_PORT=3201 npx playwright test test/e2e/templates-gallery test/e2e/layout test/e2e/templates-nav test/e2e/home-tabs test/e2e/design-files-cloud test/e2e/projects test/e2e/frames-view` | 114 통과 |
| 맞춤 그룹 이름 변경 뒤 `playwright test templates-gallery` · `npx tsc --noEmit` | 12 통과 · 오류 0 |
| `npm run build` | 성공(기존 500kB 청크 경고), `dist/templates` 포함 확인 |
| `node --test test/design_rules.test.js test/guardrail_checklist.test.js` | 9 통과 |
| 로컬 dev 서버(테스트 모드 아님) 1280 조작 | 분류 → 한글 검색 → 상세 → 브라우저 뒤로(카드 초점) → 편집기 → 템플릿 → 동작 상세, 콘솔 오류 0 |

**기존 테스트 기대값 변경:** `templates-nav.spec.js`의 템플릿 화면 검색칸 수 단언을 `프로젝트 검색` 하나로 좁혔다(확정 시안의 `템플릿 검색`이 더해짐).

**화면 검토(자체 점검 — 최종 판정은 사용자):** 시안 대비 3열 16:9·경로·검색·분류 칩·필터·정렬·본문 상세는 같음. 카드 체크·선택함은 다름(위 경계). 레이아웃 예외: 카드 제목·정보 말줄임 `G3`, 본문 세로 스크롤 `G1`, 필터 덮개 `G1 G2 G7a`.

**미실행:** 전체 회귀(`TPL-1d`에서 일괄), 전체 `npm test`, `canvas`·`cloud`·`parts`·`editor` 등 나머지 E2E, 배포 호스팅에서의 `/templates/` 응답, 실제 클라우드 계정 전환, mac·Safari, 변이 검사, 다른 모델의 적대적 리뷰. 동작 상세의 그림 제거·적용 대상 한글 표기는 114건 실행에 포함됐다.

**4단계 주니어 마감 (2026-12-16, PR #59):**
- `feat`(`7968dda`)·`test`(`8275b8f`)·`docs`(`88cb1e8`) 커밋 분리·push 후 PR #59 생성.
- `pr-wait.sh 59` 기준 체크 20/20 통과, `chatgpt-codex-connector[bot]` P2 지적 4건 확인(선택 필드 검증 누락, 덮어쓴 히스토리 슬롯 화살표, 제목 포커스 스크롤 덮어쓰기, 전량 손상 시 경고 배너 누락) → 4건 모두 수정·회귀 테스트 추가 후 `tsc`/`design_rules`·`guardrail_checklist`(9건)/`build`/타깃 E2E(19 passed, 8.8s) 통과.

## 3-3. TPL-1c 인계 기록 (2026-12-16, win)

**상태:** 브랜치 `step/TPL-1c`(기준 `d4f57dc`, PR #59 머지 확인 뒤 `main` fast-forward). **전부 미커밋.** 커밋·push·PR·CI·결과 파일은 하지 않았다.

**변경 파일:** `frontend/src/App.tsx`, `frontend/src/styles/templates.css`, `frontend/src/templates/Gallery.tsx`, `frontend/src/templates/catalog.ts`, `frontend/src/templates/importTemplate.ts`(신규), `frontend/src/templates/ImportTarget.tsx`(신규), `frontend/src/templates/SourcePreview.tsx`(신규), `frontend/public/templates/sources/*.html` 8개(신규), `test/e2e/templates-import.spec.js`(신규), `test/e2e/layout/templates-gallery.spec.js`, `개발산출물/명세/화면계약_TPL_템플릿_탐색.md`, `개발산출물/진행_TPL.md`

**동작과 결정**
- 원본은 `/templates/sources/<sourceKey>.html`(자체 제작 화면 5·부품 3)이고 `data-dyh-template="키@버전"`이 목록과 같아야 읽는다. 없는 파일에 앱 화면이 200으로 와도 원본으로 쓰지 않는다.
- 상세: 폭·후보(A/B/C)·상태 전환 미리보기(정제 뒤 `sandbox=""` iframe), 화면은 `편집기로 가져오기`, 부품은 `파츠로 추가`, 동작(설명)은 둘 다 없음. 모바일 폭은 390×844 한 장이 16:9 틀에 다 보이게 줄인다.
- 가져올 폭은 미리보기에서 고른 폭이다. 대상 창은 편집 가능한 설치 프로젝트(최근순)와 `새 프로젝트`를 보여 준다. 원본 준비 → 대상 진입 → 권한·파일 추가 가능 확인 → `addImportedDocument` 또는 `addPart` 순서이고, 취소·뒤로·계정 교체는 커밋 전 추가 0건이다. 기존 문서 교체 경로는 쓰지 않는다.
- 파츠를 더하면 편집기의 `파츠` 탭을 열고 알림을 띄운다.
- 정제·렌더 도구와 미리보기는 지연 로드한다(주 번들 808.77 kB).
- **구현 중 찾아 고친 결함:** 같은 iframe의 `srcDoc`을 바꾸면 브라우저 기록이 쌓여 `뒤로`·`전체`가 먹지 않았다. 문서마다 iframe을 새로 만든다(회귀 테스트 있음).
- **원본 작성 주의(기존 가져오기의 특성, 고치지 않음):** 안쪽 여백만 있는 글자 칸(`td`)은 편집기에서 왼쪽·위로 붙고, 글자 폭에 딱 맞는 버튼은 두 줄로 꺾인다. 원본은 칸 글자를 `span`으로 감싸고 버튼에 여유 폭을 줘서 피했다. 사용자가 올린 HTML에도 같은 일이 생길 수 있어 별도 확인이 필요하다.

**넣지 않은 것:** `조합에 추가`·후보 체크·선택함(`TPL-2a`), 테마 전환(`TPL-2`), 이 기기에 설치되지 않은 원격 전용 프로젝트를 대상 목록에 넣기(최근 항목에서 한 번 열면 나온다).

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `PW_PORT=3201 npx playwright test templates-import` (V3·V4·V7) | 8 통과 |
| `PW_PORT=3201 npx playwright test test/e2e/templates-import test/e2e/templates-gallery test/e2e/layout test/e2e/templates-nav test/e2e/home-tabs test/e2e/design-files-cloud test/e2e/projects test/e2e/frames-view test/e2e/parts` | 135 통과 |
| `npm run build` | 성공(기존 500kB 청크 경고), `frontend/dist/templates/sources` 8개 |
| `node --test test/design_rules.test.js test/guardrail_checklist.test.js` | 9 통과 |
| `git diff --check` | 출력 없음 |
| 변이 3종: iframe 키, 진입 뒤 쓰기 권한 재확인, 파일 추가 가능 확인을 무력화 | 3종 모두 테스트 실패로 잡음. 원상 복구함 |
| 로컬 dev 서버(테스트 모드 아님) 1280 조작 | 표준 시안 미리보기 → 가져오기 → 주문 목록 가져오기 → 검색 바 파츠 추가, 파일 2개, 콘솔 오류 0 |

- 흔들림 1건: 24건 실행(워커 3)에서 `TPL V2 상세에서 돌아오면…`의 스크롤 복원이 400 대신 0으로 한 번 실패했다. 그 spec 5회 반복 40건과 135건 2회에서는 재현되지 않았다. 원인은 확인하지 못했다.

**흐름 점검(자체):** 카드 → `편집기로 가져오기` → 프로젝트 선택(3번 누름)으로 새 파일이 열린다. 실패·취소는 템플릿 상세에 남고 창을 닫으면 누른 버튼으로 초점이 돌아온다.

**미실행:** 전체 회귀(`TPL-1d` 4단계에서 일괄), 전체 `npm test`, `canvas`·`cloud`·`editor` 등 나머지 E2E, 로그인 상태의 표준 시안 동기화와 협업(editor 역할) 대상, 배포 호스팅의 `/templates/sources/` 응답, 실제 클라우드 계정, mac·Safari, 다른 모델의 적대적 리뷰.

**4단계 주니어 마감 (2026-12-16, PR #60):**
- `feat`(`901465e`)·`test`(`13a85d1`)·`docs`(`2ec0118`) 커밋 분리·push 후 PR #60 생성.
- 초기 CI(`2ec0118`)에서 `E2E (Playwright) (15)`(`templates-gallery.spec.js:95` 스크롤 복원 400 vs 0 레이스) 실패 및 `chatgpt-codex-connector[bot]` P2 지적 1건(`App.tsx:1329`, `addPart` 트랜잭션 취소 시그널 미전달) 확인.
- `Gallery.tsx` `openItem`에서 `box.current?.scrollTop` 즉시 저장 및 `App.tsx`→`Session.addPart`→`Sync.addPart`/`DB.putPart` 취소 시그널 전파 수정 + 회귀 테스트 추가 후 `tsc`/`design_rules`·`guardrail_checklist`(9건)/`build`/타깃 E2E(23 passed, 21.8s) 통과.
- 수정 커밋(`9c49929`) push 후 `pr-wait.sh 60` 기준 체크 20/20 통과, 미해결 리뷰 지적 판정 완료.

## 3-4. TPL-1d 인계 기록 (2026-12-16, win)

**상태:** 브랜치 `step/TPL-1d`(기준 `64d3bc5`, PR #60 머지 확인 뒤 `main` fast-forward). **전부 미커밋.** 커밋·push·PR·CI·결과 파일·전체 회귀는 하지 않았다.

**변경 파일:** `frontend/src/App.tsx`, `frontend/src/export/download.ts`, `frontend/src/styles/app.css`, `frontend/src/styles/templates.css`, `frontend/src/templates/ImplementationRequest.tsx`(신규), `frontend/src/templates/handoff.ts`(신규), `test/e2e/templates-request.spec.js`(신규), `test/e2e/layout/templates-request.spec.js`(신규), `개발산출물/명세/화면계약_TPL_AI구현요청.md`(신규), `개발산출물/진행_TPL.md`, `개발산출물/인수인계_메모.md`

**동작과 결정**
- 속성 패널 머리의 `내보내기` **아래** 36px `AI 구현 요청`. 시안 후보 A는 `옆`이지만, 옆에 두면 `내보내기`가 전폭 224px(D10, `layout/home-tabs.spec.js` 단언)를 잃는다. 기존 단언을 지키려고 아래에 두었다. **사용자 확인 대상.**
- 명령 입력은 `구현 목표`·`대상 저장소 내 범위` 두 칸(각 공백 제외 1~2000자, 명세 §6.2). 시안 그림의 한 칸과 다르다.
- 입력은 창 안에만 있다. 계정·프로젝트·파일·프레임이 바뀌거나 보기 전용·이력·비교·미리보기·연결 차단이 되면 창을 닫고 버린다.
- 파일 전달은 기존 내보내기 경로(`exportSnapshot`)를 같이 쓴다. `download()`는 이제 저장한 장면을 돌려준다. 저장 중 창을 닫으면 파일도 복사문도 만들지 않는다.
- MCP는 `historyTarget()` + 동기화 상태 `synced`일 때만 만든다. 복사 직전에 `refreshHistoryTarget()`으로 다시 읽고 revision이 달라졌으면 복사하지 않는다. 서버·DB·MCP 도구 변경은 없다.
- 조립 규격(프리셋·패턴) 연결은 `TPL-2` 범위라 본문에 언급하지 않는다.

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `PW_PORT=3201 npx playwright test templates-request` (V5·V6·V7·배치) | 10 통과 |
| `PW_PORT=3201 npx playwright test templates-request test/e2e/export-view test/e2e/layout test/e2e/frames-view test/e2e/history test/e2e/templates-nav test/e2e/editor test/e2e/cloud.spec test/e2e/design-files-cloud` | 157 통과 |
| `npx tsc --noEmit` · `npm run build` | 오류 0 · 성공 |
| `node --test test/design_rules.test.js test/guardrail_checklist.test.js` | 9 통과 |
| `git diff --check` | 출력 없음 |
| 변이 5종: revision 비교·dirty/sync 차단·늦은 응답 폐기·보기 전용 차단·내보내기 화면 확인 제거 | 5종 모두 테스트 실패로 잡음. 원상 복구함 |
| 로컬 dev 서버(테스트 모드 아님) 1280 조작 | 가져오기 → 창 → 파일 2개 저장·복사 → MCP 탭(게시 전 안내) → Esc로 버튼에 초점 복귀, 콘솔 오류 0 |

- 157건 실행 뒤 `.impl-dialog .share-feedback .invite-actions` 여백 1줄만 더했다(그 뒤 재실행 없음).

**흐름 점검(자체 — 최종 판정은 사용자):** 편집 → `AI 구현 요청` → 두 칸 입력 → `파일 저장 + 지시 복사`(입력 외 2번 누름). 실패·변경은 창 안에 남고 입력이 유지된다. 배치 예외 없음.

**미실행:** 실제 외부 AI·MCP 클라이언트 전달(V12 성격), 실제 클라우드 계정의 MCP 경로, 1280 외 폭의 로컬 수동 조작, mac·Safari(클립보드 사용자 동작 만료 포함), 다른 모델의 적대적 리뷰.

**4단계 주니어 마감 (2026-12-16, PR #61):**
- 전체 회귀 실행: `npm run build` 성공, `npm test` 59/59 통과, `npm run test:e2e` 238/239 통과(실패 1건 `design-files-cloud.spec.js:178` 8 workers 부하 timeout → 단독 재실행 3/3, 7.7s 통과).
- `feat`(`a1bf52e`)·`test`(`032d34c`)·`docs`(`a3567a5`) 커밋·push 후 PR #61 생성.
- `pr-wait.sh 61` 기준 CI 20/20 통과, `chatgpt-codex-connector[bot]` P2 지적 2건(`App.tsx:1641` MCP revision 갱신 실패 시 fail-closed, `ImplementationRequest.tsx:160` busy 중 입력 비활성화) 확인 → 수정·회귀 테스트 추가 후 `build`/`npm test`(59/59)/`templates-request.spec.js`(8/8) 통과, 수정 커밋(`adef750`) push 후 `pr-wait.sh 61` CI 20/20 통과 및 지적 2건 `outdated` 확인.

## 3-5. TPL-1 관문 (2026-12-17 10:08 KST, Windows, Codex/GPT)

**조건부 통과** — S1 0, S2 4건 로컬 수정, S3 1건 기록. 사용자 지시로 S1·S2 재현과 최소 수정까지 진행했다. 미커밋이며 관문 PR 검증·실제 외부 전달·사용자 화면 판정은 남아 있다.

1. 계약 대조. gh pr view 61 --json state,mergeCommit,baseRefName → MERGED/main. 깨끗한 step/TPL-1d에서 git checkout main, git pull --ff-only 후 main = origin/main = 9cf95ab. ca311a9..HEAD의 git log --first-parent와 비머지 18개 git show --stat 대조. #58 0a118a2 → #59 d4f57dc → #60 64d3bc5 → #61 9cf95ab. 명세 §7 예상 경로 외 HomeView·editor·main·저장/동기화·download 연결과 기존 layout·align·groups 테스트 조정 포함. 신규 API·DTO·인증·scene 변경 없음. MCP 필드·순서는 McpTools.kt:72-117, session.ts:1036, handoff.ts 대조.
2. 동시성. V1 저장 실패 후 복귀, V3 기존 파일 보존, V4 중복·quota·저장 직전 취소·파츠 IDB 취소, V5 지연 PNG 폐기, V6 revision 변경 차단 재실행. 커밋 직후 강제 이동만 따로 주입하지 않음.
3. 격리. V7 가짜 서버 viewer·권한 강등·파일 변경 및 A 문서 조회 보류 → B 로그인 콜백 → 해제, B 화면·클립보드·A 대상 요청 검사. 첫 임시 실험에서 임의 GET 대기 후 A 복사문 관측. /parts도 먼저 잡혀 문서 조회 대기를 보장하지 못하므로 실제 문서 경로를 고정해 재검증했다. 같은 페이지 내 실계정 교체는 미검증.
4. 스키마 왕복은 해당 없음. DB 버전·마이그레이션 변경 없음. IDB 저장 경계는 2번에서 검증.
5. 무결성. 정적 대조는 App.tsx:1303-1359,1590-1655의 취소·대상·revision과 V4~7. 실제 변이는 각각 npx playwright test templates- -g 로 실행 후 원복. M1 loadSource 표식 검사 무력화 → V4 손상 원본 실패, M2 same의 revision 비교 제거 → V6 동기화 전 실패, M3 addPart signal 제거 → V4 파츠 저장 취소 후 검색 바 잔존 실패. 기존 파츠 테스트의 keepalive용 빈 catch는 별도 잔존 단언과 M3로 확인했다.
6. 문서. 계획 §TPL, 진행 단계 표, 화면계약 3종과 이력 대조. DEF-059. 시안 TPL_시안.html:912의 옆과 화면계약_TPL_AI구현요청.md:15의 아래는 사용자 확인 전 그대로 둔다.
7. 불변식. H-ARCH-01~04는 저장 경계·계정·지연·기존 API, 05~09는 디자인 검사·배치·격리 iframe·시안·숨은 캔버스 입력 검사. 10~11은 기존 도구·별칭 유지. 390/768 안내 및 1150/1280/1413 목록·대상·요청 캡처 검토. Q1~4 주요 행동·간격·기준선·위계, Q5 초기화, Q6 진입 안내, Q7~8 색·테두리에 대표 캡처상 추가 차단점 없음. Q9 다크 및 같은 폭 시안 대조 최종 판정 미검증.

**명령과 변경**

- PW_PORT=4179. npx playwright test templates- workspace-nav 최초 45/46, V5:133 버튼 활성화 대기 만료. 신규 V2·V4·V6 각각 Red. 중간 48/50(V5 재발 및 위 임시 계정 실험). V5 진단 5회는 통과해 최초 지연의 근본 원인은 확정하지 못했다. 최종 npx playwright test templates- workspace-nav --output=test-results/tpl-final --reporter=list 50/50. npx tsc --noEmit 통과, node --test test/design_rules.test.js 6/6.
- DEF-055 모순·중복 참조 제외, DEF-056 주석의 가짜 버전 거부, DEF-057 MCP 재선택 시 대상 유지. frontend/src/templates/{catalog.ts,importTemplate.ts,ImplementationRequest.tsx} 및 test/e2e/templates-{gallery,import,request}.spec.js. DEF-058 같은 request 테스트에 PNG 실제 인코딩 콜백 완료, 특정 문서 조회 보류와 A→B 추가. 기록은 .team_docs/하네스_엔지니어링_규칙.md 및 이 파일. 신규 의존성·공개 계약 변경 없음.
- 전체 회귀·결과 파일·Git 게시·CI/리뷰는 주니어 담당. 실제 클라우드·MCP 클라이언트·외부 AI·Safari·배포 미실행. 모의 V6를 실제 전달로 세지 않는다.

**4단계 주니어 마감 (2026-12-17, PR #62):**
- `fix/tpl1-gate` 브랜치 생성 및 시니어 미커밋 변경 7개 보존 확인(`.team_docs/` Git 제외 유지).
- 전체 회귀 1회 실행: `npx tsc --noEmit` 오류 0, `npm run build` 성공(`362ms`), `npm test` 59/59 통과, `PW_PORT=3205 npm run test:e2e` **244/244 통과(1.5m)**.
- `fix`(`82640e6`)·`test`(`448dfb2`)·`docs`(`8e094f3`) 커밋·push 후 `main` 대상 PR [#62](https://github.com/choise-hun/drawyourhtml/pull/62) 생성.
- `pr-wait.sh 62` 기준 체크 **20/20 통과**, `chatgpt-codex-connector[bot]` 리뷰 findings **0건** 확인. [TPL-1 관문 결과](결과/TPL-1_관문.md) 반영 완료.

## 3-6. TPL-2a 인계 기록 (2026-12-17, win)

**상태:** 브랜치 `step/TPL-2a`(기준 `6094a28`, PR #62 머지 확인 뒤 `main` fast-forward). **전부 미커밋.** 커밋·push·PR·CI·결과 파일·전체 회귀는 하지 않았다.

**TPL-2a~c 분할 경계(이번 단계 근거)**
- **2a(이번):** 선택함(버전 고정·함께 필요함·선택 수 공지)·테마 4종·슬롯 계약·카탈로그 검증. 요청·프리뷰 없음.
- **2b:** `brief.ts`·`ChoiceDialog.tsx` — 기획·초안 요청 복사와 응답 붙여넣기 검증. 입력은 2a의 `Selection`(`picks`·`theme`·`rev`). `rev`가 달라지면 이전 응답·복사본을 `STALE_REQUEST`로 막는다(명세 §2.2 마지막 행). 폭 선택·유효 조합 0개 차단(명세 §3.2-2 뒤 두 조건)도 여기서 한다.
- **2c:** `compose.ts`·`Preview.tsx`·3분할 틀(좌 계층 요약·중 프리뷰·우 출력)과 사이드바 하위 항목, 응답 통과 뒤 `편집기로 가져오기`. 2a의 선택함 본문을 이어받아 확장한다. TPL-2 중간 step 끝이라 전체 회귀는 2c 4단계에서 1회.

**변경 파일:** `frontend/src/templates/selection.ts`(신규), `SelectionPanel.tsx`(신규), `Gallery.tsx`, `catalog.ts`, `frontend/public/templates/catalog.json`, `frontend/src/styles/templates.css`, `test/templates-selection.test.js`(신규), `test/e2e/templates-selection.spec.js`(신규), `test/e2e/layout/templates-selection.spec.js`(신규), `개발산출물/명세/화면계약_TPL_선택함.md`(신규), `개발산출물/명세/화면계약_TPL_템플릿_탐색.md`, `개발산출물/진행_TPL.md`

**동작과 결정**
- 카드의 후보 체크는 카드 열기와 **별도 버튼**(`role="checkbox"`, 썸네일 오른쪽 위 32px). 체크를 `button`이 아닌 `checkbox` 역할로 둔 것은 접근성 의미(켜짐/꺼짐)와 기존 `카드.getByRole('button')` 선택자 보존을 함께 위한 것이다.
- 선택은 `GalleryMemory.selection`(계정별 탭 메모리)에만 둔다. `App.tsx`는 이미 계정이 바뀌면 메모리를 새로 만들어 별도 수정이 없다. URL·`history.state`에는 기록 ID만 남는다. 새로고침 시 비워진다(명세 §3.2-3).
- 담기는 `{id, version}` 고정. 카탈로그에서 사라지거나 버전이 달라진 담은 항목은 자동으로 바꾸거나 지우지 않고 선택함에 `지금 목록에 없어서 열 수 없어요`로 남기며 `빼기`만 준다.
- 함께 필요함은 담은 후보의 `requires`를 끝까지 따라간 닫힘(closure)에서 직접 담지 않은 것. 함께 필요함으로만 있는 항목은 체크를 눌러도 바뀌지 않고 이유만 알린다(명세 §3.2-1 `부모를 해제해야 제거`). 직접 담은 항목은 빼도 다른 후보가 필요로 하면 함께 필요함으로 남는다.
- 선택 수는 `.tpl-sr`(`aria-live=polite`, `role=status`는 쓰지 않음 — 기존 `getByRole('status')` 선택자와 충돌 방지)로 공지한다. 칩 이름은 `선택함 n개`.
- 선택함은 **본문 전환**(`View.bag`)이며 템플릿 기록에 쌓인다. 상세와 같은 방식이라 브라우저 뒤로·앞으로, 이전·다음이 동작한다. 경로 `템플릿 / 전체 / 선택함`.
- 테마는 선택함의 라디오로만 고른다(카드로 나열하지 않음). 처음 담는 화면의 기본 테마가 빈 자리를 한 번 채운다. 바꿔도 후보는 그대로이고, 지원하지 않는 후보는 이름·개수만 경고한다(`명세 §3.2-2` 자동 대체 금지).
- 카탈로그: 테마 4종(`preset`) 추가 — 색 값은 6자리 hex만, 밝은·어두운 같은 역할 키, 폰트·그림자 등록값(`sans`/`serif`/`mono`, `none`/`soft`/`raised`), 눌러 쓰는 값은 유한 수. 화면 5개·부품 3개가 네 테마를 지원하고 주문·예약 목록에 슬롯 `search`·`list`를 선언. 슬롯은 `allowed`가 같은 `slotType` 부품이어야 하고 필수는 기본 부품이 있어야 하며 테마·동작 참조 종류를 `sound()`가 교차 검증한다. 이전 `TODO(stub)`(화면 슬롯·테마 필수 조건, preset 본문)는 해소.
- **넣지 않은 것:** 기획 요청 복사·응답 붙여넣기(2b), 3분할 조립·프리뷰·사이드바 하위 항목(2c), 선택 JSON 저장·불러오기(3의 `config.ts`), 테마를 적용한 화면 변환(2c의 `compose`), 폭 선택·유효 조합 0개 차단(2b).
- **시안과의 차이(사용자 확인 대상):** 시안 정할 것 3은 `선택함 클릭 → 디자인 조립 3분할`이다. 이번 단계는 요청·프리뷰·출력이 없어 3분할이 비게 되므로 본문 한 열로 두었다. 상세의 후보 버튼은 시안 `후보 적재됨 ✓` 칩 대신 상태 토글 버튼이다.
- 선택 변경으로 `Selection.rev`가 오른다(2b의 요청 무효화 입력).

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `node --test test/templates-selection.test.js` (9건: 카탈로그 테마·슬롯 검증, 선택·테마 규칙) | 9 통과 |
| `PW_PORT=3211 npx playwright test templates-selection` (V2 선택 수·복원, 함께 필요함, 상세 토글, 선택함, 테마, 버전 고정, V7 로그아웃 시 폐기) | 10 통과 |
| `PW_PORT=3211 npx playwright test layout/templates-selection` (1150·1280·1413, 겹침·중앙선·32px·빈·긴 제목·경고) | 6 통과 |
| `PW_PORT=3211 npx playwright test templates- layout/templates workspace-nav home-tabs` | 84 통과 |
| `npx tsc --noEmit` · `npm run build` | 오류 0 · 성공(기존 500kB 청크 경고), `dist/templates` 포함 |
| `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-selection.test.js` | 18 통과 |
| `git diff --check` · CRLF 검사 | 출력 없음 |
| 변이 3종: 함께 필요함 가드 제거, 계정 교체 시 메모리 폐기 제거(`useMemo` 키), 테마 변경 시 미지원 후보 자동 제거 | 3종 모두 단위 또는 E2E 실패로 잡음. 원상 복구함 |
| 로컬 dev 서버(테스트 모드 아님, 5199) 1150·1280 조작 | 담기 → 선택함 → 테마 → 상세 → 뒤로, 콘솔 오류 0 |

- **순서 위반 기록:** 배치 spec을 구현 뒤에 썼다(`spec 실패 확인 → 구현` 순서 미준수). 대신 변이 3종으로 단언이 실제로 실패함을 확인했다.
- 기존 테스트 기대값 변경 없음(체크를 `checkbox` 역할로 둬서 `카드.getByRole('button')` 선택자가 그대로 맞는다).
- 5199 dev 서버는 이전 세션(12-16)에 시작된 프로세스라 종료하지 않았다.

**흐름 점검(자체 — 최종 판정은 사용자):** 화면 하나 담기 1번 누름, 담은 것 확인 1번, 테마 바꾸기 2번, 빼기 1~2번. 사용자가 담은 항목 이름으로 상세를 열고 이전으로 돌아오면 선택함이 복원된다. F5(이상 상태): 사라진 버전은 열 수 없다고 알리고 직접 뺄 수 있다.

**미실행:** 전체 회귀(TPL-2 중간 step 끝 = 2c 4단계에서 일괄), 전체 `npm test`·`npm run test:e2e`, 배포 호스팅의 `/templates/catalog.json` 응답, 같은 페이지에서 계정 A→B 직접 교체(가짜 인증이 `?code=` 재진입이라 로그아웃 경로만 검사), mac·Safari, 다크 모드(Q9), 다른 모델의 적대적 리뷰, 사용자의 선택함 화면 판정.

**4단계 주니어 마감 (2026-12-17, PR #63):**
- 마감 종류: 최소 step(전체 회귀 미실행 — `TPL-2c` 4단계에서 일괄).
- 타깃 재검증: `git diff --check` 출력 없음, `npx tsc --noEmit` 오류 0, `npm run build` 성공(357ms), `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-selection.test.js` 18/18 통과, `PW_PORT=3213 npx playwright test templates- layout/templates workspace-nav home-tabs` 84/84 통과(26.0s).
- `feat`(`3350c70`)·`test`(`e3e5197`)·`docs`(`07f5c21`) 커밋 분리·push 후 `main` 대상 PR [#63](https://github.com/choise-hun/drawyourhtml/pull/63) 생성.
- `pr-wait.sh 63` 기준 체크 20/20 통과([Run 49967994097](https://github.com/choise-hun/drawyourhtml/actions/runs/49967994097)), `chatgpt-codex-connector[bot]` 리뷰 지적 0건 확인. [TPL-2a 결과](결과/TPL-2a_선택함_테마.md) 반영 완료.

## 3-7. TPL-2b 인계 기록 (2026-12-17, win)

**상태:** 브랜치 `step/TPL-2b`(기준 `1a56a49` = PR #63 머지 `main`, 머지 확인 `gh pr view 63` MERGED). **전부 미커밋.** 커밋·push·PR·CI·결과 파일·전체 회귀는 하지 않았다. 작업 트리의 `analyze_telline.py`(미추적)는 이 작업과 무관해서 건드리지 않았다.

**변경 파일:** `frontend/src/templates/brief.ts`(신규), `ChoiceDialog.tsx`(신규), `Gallery.tsx`, `SelectionPanel.tsx`, `frontend/src/styles/templates.css`, `test/templates-brief.test.js`(신규), `test/e2e/templates-brief.spec.js`(신규), `test/e2e/layout/templates-brief.spec.js`(신규), `개발산출물/명세/화면계약_TPL_선택함.md`, `개발산출물/진행_TPL.md`, `개발산출물/인수인계_메모.md`

**동작과 결정**
- **진입:** 선택함 제목 줄 오른쪽 `AI 요청` 버튼(담은 후보가 있을 때만) → 모달 `AI 요청`(복사와 붙여넣기를 한 창에). 시안의 `기획 요청 복사`·`응답 붙여넣기` 두 버튼은 3분할 우측 출력 칸의 것이라 2c에서 그 틀로 옮길 수 있다(사용자 확인 대상).
- **`brief.ts`(순수 함수):** `candidatesOf`·`blockers`·`widthsOf`·`inputProblems`·`buildBrief`(dyh.brief/v1)·`validateChoice`(dyh.choice/v1)·`lockFor`·`freshRequest`와 `BriefMemory`. 선택함의 `Resolved`·`Selection.rev`가 입력이다. 카탈로그·API·DB 계약 변경 없음.
- **요청 차단(명세 §3.2-2):** 사라진 후보(`lost`) · 화면 후보 0 · 테마 미선택 · 폭 미선택 · **유효 조합 0개**(화면이 폭·테마를 지원하지 않거나, 화면이 함께 필요로 하는 부품이 폭을 지원하지 않거나, 슬롯에 쓸 수 있는 부품이 후보에 없음)이면 복사 버튼이 꺼지고 화면별 이유를 보여 준다. 한 화면이라도 조합이 되면 막지 않는다.
- **일부를 조용히 빼지 않음:** 요청의 `candidates`에 담은 후보와 함께 필요함을 모두 넣고, 폭·테마를 지원하지 않는 것은 `usable: false` + `unusableReason`으로 표시한다. 슬롯 `allowed`는 후보 안의 쓸 수 있는 부품만이다.
- **검증 순서(`validateChoice`):** 256KiB·빈 응답 → 엄격한 JSON(중복 키·후행 글자·깊이 24 거절, 코드 펜스 한 겹만 벗김) → 키·타입·길이(알 수 없는 키·빠진 키 거절, 마크업·`javascript:` 거절) → `schema` → **요청ID·`rev` 일치 아니면 `STALE_REQUEST`** → `phase`·`catalogVersion`(`INVALID_RESPONSE`) → `no_fit` 분기 → 테마·화면(`OUTSIDE_SET`) → 슬롯(없는 키·허용 밖 `SLOT_MISMATCH`, 필수·기본 부품 누락 `REQUIRED_MISSING`) → 동작 → 의존(`REQUIRED_MISSING`)·배제(`RULE_CONFLICT`) → 확정 기획 일치(`LOCKED_CHOICE`) → 대안(후보 화면이고 고른 화면과 겹치지 않음) → 문구 → `proposedAdditions`(`selected`는 비어야 하고 `partial_fit`은 1개 이상).
- **"필수 UX 세트"의 구현 해석(사용자 확인 대상):** 카탈로그에 UX 세트 필드가 없어, 고른 항목의 `requires` 닫힘이 모두 선택(화면·슬롯 부품·동작)에 들어 있어야 한다고 보았다. 주문 목록은 `error-retry`가 `requires`에 있어 응답의 `patterns`에 없으면 `REQUIRED_MISSING`이다. 이 때문에 주문 목록의 `list` 슬롯을 `card-list`로 바꾸는 응답은 `data-table`이 빠져 통과하지 못한다(카탈로그의 `requires` 데이터를 그대로 따른 결과).
- **`rev`·복사본 유효 표시:** 복사본은 `rev`·폭·단계가 모두 같을 때만 유효(`freshRequest`)하고, 아니면 `선택이 바뀌었어요. 요청을 다시 복사해 주세요`를 보이며 전문 칸을 숨긴다. 같은 폭·단계로 돌아오면 같은 요청이라 다시 유효하다(`rev`는 되돌아가지 않아 선택 변경은 되살리지 못함). 통과한 조합은 단계별(`plan`/`draft`)로 저장하고 `rev`가 현재와 다르면 선택함의 `기획 응답 통과` 표시가 사라진다. 새로 복사하면 이전 요청ID의 응답은 계속 `STALE_REQUEST`다.
- **실패해도 기존 조합 유지(V8):** 검증 실패·`no_fit`은 `memory.accepted`를 건드리지 않는다. 통과한 조합과 입력·응답 붙여넣은 글은 탭 메모리(`GalleryMemory.brief`)에 둬서 창을 닫았다 열어도 남고, 계정이 바뀌어 메모리를 새로 만들면 선택과 함께 버려진다(명세 §3.2-4). 잘못된 응답으로 파일·조합이 만들어지는 경로는 없다(2b는 파일을 만들지 않는다).
- **초안:** 같은 `rev`의 기획 통과본이 있으면 요청의 `lockedSelection`에 넣고 응답이 다르면 `LOCKED_CHOICE`. 없으면 같은 선택 검사를 먼저 한다.
- **고정 규칙:** `FIXED_RULES` 4개(허용 목록만·임의 보완은 `proposedAdditions`로 선언·마크업 금지·`no_fit`). 명세 §4.1 P-5 2순위의 "임의로 만든 내용은 명시하고 사용자 확인을 구하라" 지침을 요청 본문에 포함한다. `TODO(stub)`: TPL-3의 규칙 카탈로그(`kind: rule`)가 이 목록을 대신한다.
- **`TODO(stub)`:** 초안 문구 키는 형식·길이만 검사한다. 원본이 선언한 편집 가능 문구 키 대조는 `compose.ts`(TPL-2c)가 맡는다(카탈로그에 문구 키 필드가 아직 없다).
- **넣지 않은 것:** 응답 통과 뒤 프리뷰·`편집기로 가져오기`·3분할(2c), 선택 JSON 저장·불러오기(3), 실제 외부 AI 호출(없음, 복사·붙여넣기만), 응답 통과 뒤 파일 생성(2c의 사용자 적용).

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `node --test test/templates-brief.test.js` (12건: 요청 생성·차단·정상/partial/no_fit·형식 오류 17종·STALE·OUTSIDE_SET 8종·SLOT/REQUIRED·RULE_CONFLICT·초안 잠금·대안) | 12 통과 |
| `PW_PORT=3221 npx playwright test templates-brief` (복사·차단·통과·실패 유지·partial/no_fit·STALE·폭 무효·초안 잠금·Esc 초점·빈 선택함) | 8 통과 |
| `PW_PORT=3221 npx playwright test layout/templates-brief` (1150·1280·1413: 버튼 정렬·대화상자 범위·차단·실패 결과) | 3 통과 |
| `PW_PORT=3224 npx playwright test templates- layout/templates workspace-nav home-tabs` | 95 통과(기존 84 + 신규 11) |
| `npx tsc --noEmit` · `npm run build` | 오류 0 · 성공(기존 500kB 청크 경고) |
| `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-selection.test.js test/templates-brief.test.js` | 30 통과 |
| `git diff --check` | 출력 없음 |
| 변이(단위): STALE `rev` 가드·슬롯 허용 목록 가드·확정 기획 고정 블록·`partial_fit` 보완 요구·함께 필요 누락 가드·배제 가드·마크업 거절·중복 키 거절·필수 부품 폭 미지원 판정·슬롯 사용 가능 부품 판정 | 전부 단위 실패로 잡음. 처음에 살아남은 2건(슬롯 판정·중복 키)은 테스트를 보강한 뒤 잡힘 |
| 변이(E2E): 실패 시 통과한 조합 지움·복사본 유효 판정에서 `rev` 제외 | 둘 다 E2E 실패로 잡음. 전부 원상 복구 |

**순서 위반 기록:** 배치 spec을 구현 뒤에 썼다(`spec 실패 확인 → 구현` 미준수, TPL-2a와 같음). 변이 검사로 단언이 실제로 실패함을 확인했다.

**흐름 점검(자체 — 최종 판정은 사용자):** 담은 뒤 `AI 요청`까지 선택함 칩 1 + 버튼 1(2번), 세 칸과 폭을 채워 복사 1번, 응답 붙여넣고 확인 1번. F5(이상 상태): 폭·테마·조합 0개는 이유를 보여 주고 복사를 막고, 응답 오류는 코드·위반 경로·받은 ID·허용 ID와 `기존에 통과한 조합은 그대로 두었어요`를 알린다. 복사 실패 시 전문을 직접 복사하라는 안내가 뜬다.

**미실행:** 전체 회귀(TPL-2 중간 step 끝 = 2c 4단계에서 일괄), 전체 `npm test`·`npm run test:e2e`, 계정 A→B 직접 교체(가짜 인증은 로그아웃 경로만 — 메모리를 새로 만드는 `App.tsx` 경로는 2a의 V7 E2E가 커버하고 `brief`는 같은 메모리에 있다), 다크 모드(Q9), mac·Safari, 실제 외부 AI 응답으로의 왕복, 다른 모델의 적대적 리뷰, 사용자의 `AI 요청` 화면 판정.

**4단계 주니어 마감 (2026-12-17, PR #64):**
- 마감 종류: 최소 step(전체 회귀 미실행 — `TPL-2c` 4단계에서 일괄).
- 커밋·PR: `feat`(`20f1ad6`)·`test`(`fede03f`)·`docs`(`0e010ba`) 커밋 분리·push 후 `main` 대상 PR [#64](https://github.com/choise-hun/drawyourhtml/pull/64) 생성.
- 리뷰 반영: `chatgpt-codex-connector[bot]` P2 2건(폭 변경 시 이전 폭 기획 잠금 유지, 필수·기본 부품 없는 선택적 슬롯의 조합 차단) 모두 타당 판정 후 `brief.ts`·`ChoiceDialog.tsx` 수정 및 단위·E2E 회귀 테스트 추가(`642e3d4`).
- 타깃 재검증(`642e3d4`): `git diff --check` 출력 없음, `npx tsc --noEmit` 오류 0, `npm run build` 성공(282ms), `node --test test/templates-brief.test.js` 12/12 통과, `PW_PORT=3232 npx playwright test templates-brief layout/templates-brief` 11/11 통과(8.6s).
- CI: `pr-wait.sh 64` 기준 `642e3d4` 체크 20/20 통과([Run 49976656700](https://github.com/choise-hun/drawyourhtml/actions/runs/49976656700)), 지적 2건 모두 반영·해소(outdated). [TPL-2b 결과](결과/TPL-2b_기획_초안_요청.md) 반영 완료.

## 3-8. TPL-2c 인계 기록 (2026-12-17, win)

**상태:** 브랜치 `step/TPL-2c`(기준 `9d67e6b` = PR #64 머지 `main`, `gh pr view 64` MERGED 확인). **전부 미커밋.** 커밋·push·PR·CI·결과 파일·전체 회귀는 하지 않았다. 작업 트리의 `analyze_telline.py`(미추적)는 이 작업과 무관하다 — **커밋하지 않는다.**

**변경 파일**
- 신규: `frontend/src/templates/compose.ts`, `Preview.tsx`, `useKit.ts`, `test/templates-compose.test.js`, `test/e2e/templates-assembly.spec.js`, `test/e2e/layout/templates-assembly.spec.js`
- 수정: `frontend/src/templates/{brief.ts,importTemplate.ts,ChoiceDialog.tsx,Gallery.tsx,SelectionPanel.tsx,SourcePreview.tsx}`, `frontend/src/App.tsx`, `frontend/src/styles/templates.css`, `frontend/public/templates/sources/*.html` 8개, `test/templates-brief.test.js`
- 문서: `개발산출물/명세/화면계약_TPL_선택함.md`(§8 신설, §1·§2·§5 갱신), `개발산출물/진행_TPL.md`, `개발산출물/인수인계_메모.md`

**동작과 결정**
- **원본 표식:** 원본 HTML에 `data-tpl-slot`(자리)·`data-tpl-part`(담긴 기본 부품)·`data-tpl-copy`(편집 가능 문구)와 `var(--tpl-*, 기존값)`을 넣었다. 대체값이 기존 값이라 카드·상세의 모습은 그대로다. 카탈로그 JSON·버전·API·DB 계약 변경 없음.
- **`compose.ts`(순수 함수):** 표시한 자리만 바꾼다. 기본 부품이면 원본 내용을 유지하고, 대체 부품이면 그 자리만 바꾸며 부품에 없는 상태(로딩·오류)는 원본 안내를 남긴다. 선언하지 않은 키·슬롯·허용 밖 부품·필수 누락은 던진다. 목록에 없는 버전을 최신판으로 바꾸지 않는다.
- **2b의 `TODO(stub)` 해소:** 초안 요청에 원본의 문구 키를 담고, 화면에 없는 키는 허용 키와 함께 `INVALID_RESPONSE`로 거절한다(`ValidateContext.copyKeys`).
- **미리보기·가져오기:** 같은 `Combo` 값을 쓴다. 통과 전에는 미리보기만, 통과 후에는 그 폭으로 고정하고 `편집기로 가져오기`가 나온다. 가져올 때 원본을 다시 읽어 버전을 재확인하고 1c의 대상 선택·비파괴 추가 경로를 그대로 쓴다. 보고 있던 밝기로 가져온다.
- **무효화:** 선택·테마가 바뀌면(`rev`) 통과한 조합·가져오기가 사라진다(`activeChoice`).
- **간격(`spacing`)·굵은 선(`border.thick`)** 은 원본의 고정 골격으로 보아 테마를 적용하지 않는다.
- parse5·정제 도구는 선택함을 열 때만 읽는다(주 번들 분리 유지).

**사용자 확인 대상**
- 오른쪽 칸은 결과 보기 전용이고 복사·붙여넣기는 `AI 요청` 창에 남겼다(명세 §2.2). 시안의 두 버튼 배치와 다르다.
- `partial_fit`의 보완 항목은 미리보기·파일에 넣지 않고 그렇게 안내한다.
- 주문·예약 목록의 `requires`에 `data-table`이 있어 `list` 슬롯을 `card-list`로 바꾸는 응답은 여전히 `REQUIRED_MISSING`이다(카탈로그 데이터 그대로, 2b와 같음). 그래서 부품 치환은 **단위 테스트로만** 확인했고 화면에서는 도달할 수 없다.

**넣지 않은 것:** 사이드바 하위 항목·출력 칸의 `DESIGN.md` 등 파일 탭(`TODO(stub)`)은 갈 곳이 TPL-3이다. 명세 §3.2-3의 "조합 ↔ 파일 ID 메모리 연결"은 쓰는 곳이 아직 없어 만들지 않았다. 단일 화면의 로딩·빈 결과·오류 상태는 편집기로 가지 않는다(정상 한 장, 화면에 안내).

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-*.test.js` | 42 통과(신규 compose 11·brief 1 포함) |
| `PW_PORT=3241 npx playwright test templates- layout/templates workspace-nav home-tabs` | 105 통과(기존 95 + 신규 E2E 7·배치 3) |
| `npm run build`(`tsc --noEmit` 포함) | 성공, 오류 0(기존 500kB 청크 경고) |
| `git diff --check` | 출력 없음 |
| 변이(단위 9): 미선언 문구 키·허용 부품·필수 슬롯·버전 고정·원본 상태 유지·강조 글자 대비·응답 문구 키 대조·`rev` 가드·기획 요청의 문구 제외 | 전부 잡힘 |
| 변이(E2E·배치 9): 가져오기의 조합 무시·밝기 누락·통과 전 가져오기 노출·폭 고정 해제·원본 실패 때 요청 허용·가져올 때 버전 재확인 제거·1150 출력 칸 접기·가운데 칸 넘침·묶음 제목 간격 | 전부 잡힘, 원상 복구 확인 |
| dev 서버(테스트 모드 아님, 1280) 직접 조작: 담기 → 테마 변경 → 기획·초안 왕복 → 어둡게 → 가져오기 | 편집기에 바꾼 문구·테마·밝기 반영, 콘솔 오류 0 |

**검토하며 고친 것:** 스크린샷에서 `함께 필요함` 제목이 앞 목록에 붙은 것을 고쳤다. `가운데 칸 넘침` 변이가 처음에는 살아남았다 — `.templates`가 스크롤 상자라 `G1`이 밀려난 칸을 못 본다. 출력 칸 오른쪽 끝·가로 스크롤 단언을 더해 잡았다.

**순서 위반 기록:** 배치 spec을 이번에도 구현 뒤에 썼다(`spec 실패 확인 → 구현` 미준수). 변이 검사로 보완했다.

**흐름 점검(자체 — 최종 판정은 사용자):** 응답 통과 뒤 `조합 미리보기` → `편집기로 가져오기` → 프로젝트 선택으로 3번. 취소하면 조합이 남고 누른 버튼으로 초점이 돌아온다. 원본 실패는 `다시 읽기`, 만들 수 없는 폭은 이유를 보여 준다.

**미실행:** 전체 회귀(`npm test`·`npm run test:e2e`, 주니어 4단계에서 TPL-2 묶음 1회), 실제 외부 AI와의 왕복(테스트는 만든 응답 사용), 배포 호스팅, mac·Safari, 앱 다크 모드(Q9), 다른 모델의 적대적 리뷰(TPL-2 관문), 사용자 화면 판정.

**4단계 주니어 마감 (2026-12-17, PR #65):**
- 마감 종류: 중간 step 끝(TPL-2 전체 회귀 1회 일괄 실행).
- 전체 회귀(`b1d9268` 기준): `git diff --check` 출력 없음, `npm run build` 성공(317ms, `tsc` 오류 0), `npm test` 92/92 통과, `PW_PORT=3245 npm run test:e2e` **281/281 통과(1.5m)**.
- 커밋·PR: `feat`(`cf262de`)·`test`(`34db62a`)·`docs`(`b1d9268`) 커밋 분리·push 후 `main` 대상 PR [#65](https://github.com/choise-hun/drawyourhtml/pull/65) 생성(`analyze_telline.py` 제외).
- 리뷰 반영: `chatgpt-codex-connector[bot]` P2 1건(원본 일부만 실패 시 미리보기 `다시 읽기` 미노출) 타당 판정 후 `Preview.tsx` 수정 및 `templates-assembly.spec.js` 회귀 테스트 추가(`b707d00`), `build`(378ms)·`npm test`(92/92)·`templates-assembly`+`layout/templates-assembly`(10/10, 11.4s) 통과.
- CI: `pr-wait.sh 65` 기준 `b707d00` 체크 20/20 통과([Run 49991172370](https://github.com/choise-hun/drawyourhtml/actions/runs/49991172370) — 초기 shard 6 `home-tabs.spec.js:119` 일시적 Escape 실패는 로컬 3회 반복 통과 및 실패 잡 재실행으로 통과 확인), 지적 1건 `outdated` 해소. [TPL-2c 결과](결과/TPL-2c_조립_프리뷰.md) 반영 완료.

## 3-9. TPL-2 관문 (2026-12-17 15:29~15:38 KST, Windows, OpenAI Codex/GPT)

**조건부 통과.** #63 1a56a49 → #64 9d67e6b → #65 1a659de. `gh pr view 65 --json state,mergeCommit` MERGED 확인 후 `git checkout main`, `git pull --ff-only`. [관문 결과](결과/TPL-2_관문.md)에 하네스 7항목·변이·수정 diff·검수 공백 기록.

- DEF-060 S1 복사 역순·연타, DEF-061 S2 원본 일부 실패, DEF-062 S2 회수 제한 안내를 frontend/src/templates/ChoiceDialog.tsx에서 수정. DEF-063 S2 §3-8의 미구현 파일 연결을 frontend/src/App.tsx에서 보완. test/e2e/templates-brief.spec.js와 templates-assembly.spec.js에서 실패 재현 후 통과. 미해결 S1·S2 0건. DEF-064 S3 머지·V12 기록 정합.
- `git show --stat` 17개, 실제 변이 5/5 실패 후 복원 33/33. `npm run build` 성공(청크 경고), `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-*.test.js` 42/42, `PW_PORT=3276 npx playwright test templates- layout/templates workspace-nav home-tabs layout/f7 --output=test-results/gateverified` 110/110.
- 계획 31·46행 V12 두 여정 실제 외부 AI 왕복, §3-8 사용자 확인·DEF-059·필수 UX 해석, 앱 다크·Safari, 연결된 공유 파일의 실환경 철회 미검증. 주니어 4단계에 제품 변경 후 전체 회귀·게시·최신 CI와 리뷰를 인계. 현재 로컬 미커밋, analyze_telline.py 보존.

**4단계 주니어 마감 (2026-12-17, PR [#66](https://github.com/choise-hun/drawyourhtml/pull/66)):**
- 마감 종류: 중간 step 끝 관문 수정 후 전체 회귀 1회.
- 결함별 커밋: `DEF-060`(`02ea864`), `DEF-061`(`3b8f90a`), `DEF-062`(`51f4494`), `DEF-063`(`0aba666`) (로컬 전용 하네스·`analyze_telline.py` 제외).
- 전체 회귀(`0aba666` 기준): `git diff --check` 출력 없음, `npm run build` 성공(495ms, `tsc` 오류 0, 500kB 청크 경고), `npm test` **92/92 통과**, `PW_PORT=3277 npm run test:e2e` **284/284 통과(1.5m)**.
- CI·리뷰(`40a3bfe` 기준): `pr-wait.sh 66` 기준 체크 **20/20 통과**, 미해결 리뷰 스레드 0건, `chatgpt-codex-connector[bot]` 자동 리뷰 완료(`has_any_findings: false`).
- 미실행(조건부 통과 사유 유지): 실제 외부 AI 두 여정 V12 왕복(모의 응답으로 대체 판정하지 않음), 사용자 화면 판정(§3-8·`DEF-059`·필수 UX 세트 `requires` 해석·배치 차이), 앱 다크 모드(Q9), mac·Safari, 연결된 공유 프로젝트의 실환경 철회, 운영·배포.

## 3-10. TPL-3a 인계 기록 (2026-12-17, win)

**상태:** 브랜치 `step/TPL-3a`(기준 `5fb1ef2` = PR #66 머지 `main`, `gh pr view 66` MERGED 확인). **전부 미커밋.** 커밋·push·PR·CI·결과 파일은 하지 않았다. `analyze_telline.py`(미추적)는 이 작업과 무관하다 — **커밋하지 않는다.**

**변경 파일**
- 신규: `frontend/src/templates/rules.ts`, `RulesPanel.tsx`, `test/templates-rules.test.js`, `test/e2e/templates-rules.spec.js`, `test/e2e/layout/templates-rules.spec.js`, `개발산출물/명세/화면계약_TPL_AI규칙.md`
- 수정: `frontend/public/templates/catalog.json`(규칙 29개 추가), `frontend/src/templates/{catalog.ts,Gallery.tsx,brief.ts(주석)}`, `frontend/src/styles/templates.css`
- 문서: `개발산출물/명세/화면계약_TPL_선택함.md`, `개발산출물/명세/TPL_템플릿_AI_통합_구현명세.md`(§5.1 링크), `개발산출물/진행_TPL.md`, `개발산출물/인수인계_메모.md`

**동작과 결정** (판정 코드·기본값 전체는 [화면계약](명세/화면계약_TPL_AI규칙.md) §4·§5)
- **원문은 카탈로그**(`kind: rule`, `group` base 8·design 6·model 4·pack 11). 팩만 잠금이 풀려 있고, 잠긴 규칙은 늘 필수다. 손상된 항목은 빠지고, 고정 규칙이 빠지면 `FIXED_MISSING`으로 출력을 막는다.
- **`resolveRules(set, items, theme)`** → `issues`·`blocked`(트랙별)·`files`(모델별 규칙 줄과 상한)·`design`. `TPL-3b`의 컴파일은 이 결과를 입력으로 쓴다. 상한 숫자는 팩 본문이 아니라 `RuleFile.limit`에 있으니 **컴파일할 때 반드시 함께 출력한다.**
- **`RuleSet`** 은 명세 §5.2-4의 `tracks`·`targets`·`packs`·`stage`·`compact`·`budget`에 대응한다. `GalleryMemory.rules`(계정별 탭 메모리)에만 있다.
- 번들은 `planBundle`로 바뀔 내용을 먼저 보이고 한 번에 적용한다. 테마·후보가 바뀌면 `selection.rev`가 올라 이전 AI 응답이 무효가 된다.
- `brief.ts`의 `FIXED_RULES`는 카탈로그로 옮기지 않았다(2b의 `TODO(stub)` 해소). 요청·응답 필드(`candidates`·`proposedAdditions`)를 가리키는 형식 규칙이라 작업 규칙과 성격이 다르다.
- 카탈로그 `version`은 1 그대로다(2a에서 테마를 더할 때와 같음). 설정 파일이 버전을 저장하기 시작하는 `TPL-3b`부터는 항목을 바꿀 때 올려야 한다.

**사용자 확인 대상**
- 조립 안 이동을 시안(정할 것 3 후보 A)대로 본문 위 `디자인 조립`·`AI 규칙` 두 버튼으로 두었다. 명세 §2.1 글은 사이드바 하위 항목이라고 적어 서로 다르다. 규칙만 쓰려면 `선택함`을 거쳐야 한다.
- 명세 §5.1의 정렬 `G0~G10` 중 `G10`은 정의가 없다(저장소 규격은 `G0~G9`). 번호 대신 검사 내용을 적었다.
- 번들 3종이 모두 디자인 규격을 켠다. 고신뢰형·로컬 경량형은 테마를 정하지 않아, 고른 테마가 없으면 디자인 쪽이 막히고 테마를 고르라고 알린다.

**넣지 않은 것:** 파일 본문·토큰·복사·`짧게 쓰기`의 실제 효과·단계 멘트·설정 저장(3b), `통합 내보내기`·사용자 규칙·ZIP(3c). 지금 화면은 파일마다 들어갈 규칙만 보여 주고 **복사할 수 없다.**

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `PW_PORT=3301 npx playwright test templates-rules layout/templates-rules` (화면 구현 전) | 11 실패(계약·배치 spec을 먼저 쓰고 실패 확인) |
| `node --test test/*.test.js` | 105 통과(기존 92 + 신규 13) |
| `PW_PORT=3315 npx playwright test templates- layout/templates workspace-nav home-tabs` | 120 통과(신규 E2E 9·배치 3 포함) |
| `npm run build`(`tsc --noEmit` 포함) · `git diff --check` | 성공(기존 500kB 청크 경고) · 출력 없음 |
| 변이 14종(잠금 2·카탈로그 잠금·Local 상한 전파·고정 누락·0단계·단계 의존·본문·트랙 분리·정렬 순서·번들 편집 유지·모델 대상·번들 취소·세 칸 제목 줄) | 전부 잡힘. `번들 취소`는 처음에 살아남아 `취소` 버튼 검사를 더한 뒤 잡힘. 원상 복구 확인 |
| dev 서버(테스트 모드 아님, 1280) 직접 조작 | 키보드 선택 → 번들 적용 → 단계 충돌 → 해소 → 테마 변경 → 최근 항목 왕복, 콘솔 오류 0 |

**조작하며 고친 것:** 후보가 없으면 선택함에 테마가 나오지 않아 `테마 고르기`로 보내도 막혔다 → `디자인 규격` 아래에서 바로 고르게 했다(회귀 테스트 있음). 전역 `aside` 여백 때문에 오른쪽 칸 제목이 16px 처졌다 → 이 화면만 고쳤다. **2c의 디자인 조립 출력 칸에는 같은 처짐이 남아 있다.**

**미실행:** 전체 E2E 회귀(TPL-3 중간 step 끝 = 3c 4단계에서 일괄), 계정 A→B 직접 교체(로그아웃 경로만 확인), 앱 다크 모드, mac·Safari, 다른 모델의 적대적 리뷰, 사용자 화면 판정, V12 실제 외부 AI 왕복.

**4단계 주니어 마감 (2026-12-17, PR [#67](https://github.com/choise-hun/drawyourhtml/pull/67)):**
- 마감 종류: 최소 step(전체 회귀 미실행 — `TPL-3c` 4단계에서 일괄).
- 커밋·PR: `feat`(`dcda0b0`)·`test`(`bcc10a8`)·`docs`(`fc8d60a`) 커밋 분리·push(`analyze_telline.py` 제외) 후 `main` 대상 PR [#67](https://github.com/choise-hun/drawyourhtml/pull/67) 생성.
- 리뷰 반영: `chatgpt-codex-connector[bot]` P2 1건(`rules.ts:161` 모델별 적용 팩 기준 단계 의존·충돌 판정) 타당 판정 후 `rules.ts` 수정 및 `test/templates-rules.test.js` 회귀 테스트 추가(`6e7c734`).
- 타깃 재검증(`6e7c734`): `git diff --check` 출력 없음, `node --test test/templates-*.test.js` 46/46 통과, `npm run build` 성공(280ms, `tsc` 오류 0), `PW_PORT=3317 npx playwright test templates-rules layout/templates-rules` 12/12 통과(7.6s).
- CI: `pr-wait.sh 67` 기준 `6e7c734` 체크 20/20 통과([Run 50006078896](https://github.com/choise-hun/drawyourhtml/actions/runs/50006078896)), 지적 1건 `outdated` 해소. [TPL-3a 결과](결과/TPL-3a_규칙_선택.md) 반영 완료.

## 3-11. TPL-3b 인계 기록 (2026-12-17, win)

**상태:** 브랜치 `step/TPL-3b`(기준 `2146863` = PR #67 머지 `main`, `gh pr view 67` MERGED 확인 후 `git pull --ff-only`). **전부 미커밋.** 커밋·push·PR·CI·결과 파일·전체 회귀는 하지 않았다. `analyze_telline.py`(미추적)와 `result.md`(미추적, 이 작업이 만들지 않음)는 이 작업과 무관하다 — **커밋하지 않는다.**

**변경 파일**
- 신규: `frontend/src/templates/compile.ts`, `frontend/src/templates/config.ts`, `test/templates-compile.test.js`, `test/templates-config.test.js`, `test/e2e/templates-output.spec.js`
- 수정: `frontend/src/templates/{RulesPanel.tsx,rules.ts(Line.group 추가),Gallery.tsx(catalogVersion 전달)}`, `frontend/src/styles/templates.css`, `test/templates-rules.test.js`(Line에 `group` 추가분 1줄), `test/e2e/templates-rules.spec.js`·`test/e2e/layout/templates-rules.spec.js`(파일이 탭으로 바뀐 것에 맞춤, 단언 약화 없음)
- 문서: `개발산출물/명세/화면계약_TPL_AI규칙.md`(§2·3·6 보강, §7 컴파일·설정 계약, §8 기본값), `개발산출물/명세/화면계약_TPL_선택함.md`(머리 한 줄), `개발산출물/진행_TPL.md`, `개발산출물/인수인계_메모.md`

**동작과 결정** (상세는 [화면계약](명세/화면계약_TPL_AI규칙.md) §7·§8)
- **`compileAll(set, res, theme, catalogVersion)`** → 모델마다 파일 하나 + `DESIGN.md`(디자인 트랙이 막히지 않고 테마가 있을 때). 같은 입력은 같은 본문, 탭에 보이는 글 = 복사하는 글. **`RuleFile.limit`는 본문 `## 단계 상한`에 반드시 출력**하고 짧게 써도 남긴다(Local 3개·300줄, 골디락스 7개·700줄, 번짐 없음).
- 토큰 추정 = UTF-8 바이트 ÷ 3 올림, `짧게 쓰기 전 → 후`를 늘 보임. Local 예산(기본 3000)을 넘으면 막지 않고 `확인할 점`에 압축 전후와 함께 경고(Local 파일만). 예산 입력은 Local을 고른 때만 나온다.
- 단계 멘트는 규칙 파일 끝에 들어간다(작업 ID·목표·범위·선행 조건·모델·effort·검증·금지 사항 + 단계별 칸). 필요한 팩이 없으면 3a의 `STAGE_PACK_MISSING`이 막는다.
- **`builder-config.json`** = 명세 §5.2-4 필드 12개만. `readConfig`는 임시 값으로 전부 검사하고 현재 작업을 바꾸지 않는다(당시 1MiB, 관문에서 2MiB로 상향, 프로토타입 오염 이름, 버전 불일치 거부, 잠긴·없는·다른 버전 팩, 본문 검증, 후보·테마 종류, 알 수 없는 필드). 후보·테마가 바뀌면 `rev` +1.
- 카탈로그는 바꾸지 않았다(`version` 1 그대로). 서버·DB·MCP 변경 없음.

**사용자 확인 대상(기본값(AI)로 정함)**
- 설정의 `selection`(통과한 AI 조합)은 항상 `null`이고 `null`이 아니면 읽기를 거부한다. 복원하면 허용 집합 검사 없이 프리뷰에 조합이 들어가서다(`TODO(stub)` — 조합 저장·복원 여부 결정 필요).
- 설정의 `custom`은 항상 빈 목록(사용자 규칙은 `TPL-3c`). 충돌하는 선택을 담은 설정도 읽히고 적용 전에 `확인할 점`으로 알린다.
- 파일 탭·복사는 `AI 규칙` 화면 오른쪽 칸에만 있다. **디자인 조립 화면 출력 칸의 `DESIGN.md` 탭은 `TPL-3c`(통합 내보내기)로 미뤘다.** 화면계약 선택함 머리글이 3b라고 적어 둔 것을 바꿨다.
- `Local 토큰 예산` 입력과 `설정 파일`(접힘) 영역은 명세·시안에 위치가 없어 정한 배치다.
- 짧게 쓰기의 압축 범위(예시 문장·중복 문장만 + 장식 제거), 멘트 칸의 이름.

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `PW_PORT=3330 npx playwright test templates-output` (화면 구현 전) | 구현 전 시간 초과로 전부 실패(출력 탭이 없음) — 결과 전에 중단 |
| `node --test test/*.test.js` | 124 통과(기존 105 + 신규 compile 10·config 9) |
| `PW_PORT=3331 npx playwright test templates- layout/templates workspace-nav home-tabs` | 130 통과(신규 출력 E2E 10·배치 확장 포함) |
| `npm run build`(`tsc --noEmit` 포함) · `git diff --check` | 성공(기존 500kB 청크 경고) · 출력 없음(CRLF→LF 안내만) |
| 변이 12종(상한 미출력·토큰 /2·오염 키·잠긴 팩 허용·크기 검사·본문 검사·고정 규칙 문장 손실·읽기 순번 가드·복사 본문 불일치·낡은 확인 유지·복사 순번 가드·설정에 요청 ID) | 12/12 잡힘. `복사 순번 가드`는 처음에 살아남아 같은 파일 연속 복사 시나리오를 더한 뒤 잡힘. 원상 복구 확인 |
| vite dev 서버(테스트 모드 아님, 1280)를 직접 조작 | 로컬 경량형 적용 → 테마 → 4단계 팩 → 단계 2 → 복사(클립보드 = 탭 본문) → `DESIGN.md` 탭 → 설정 내려받기, 콘솔 오류 0, 스크린샷 확인 |

**미실행:** 전체 E2E 회귀(TPL-3 중간 step 끝 = 3c 4단계에서 일괄), 390·768 화면(기존 진입 안내), 앱 다크 모드, mac·Safari(Windows 클립보드는 줄바꿈을 CRLF로 돌려줘 테스트는 LF로 맞춰 비교함), 다른 모델의 적대적 리뷰, 사용자 화면 판정, V12 실제 외부 AI 왕복, 실제 디스크 저장 위치(내려받기 요청까지만 확인).

**다음 담당:** 주니어 4단계. 아래 시작 멘트.

## 3-12. TPL-3c 인계 기록 (2026-12-21, win)

**상태:** 브랜치 `step/TPL-3c`(기준 `fe38796` = PR #68 머지 `main`, `git pull --ff-only` 뒤 생성). **전부 미커밋.** 커밋·push·PR·CI·결과 파일·전체 회귀는 하지 않았다. 작업 트리의 `UX1-1_HTML_게시_트러블슈팅.md` 삭제 표시는 이 작업 전부터 있던 것으로 **커밋하지 않고 그대로 둔다.**

**사용자 확정 (2026-12-21)**
- "DB 마이그레이션 V10~V12"의 `V10~V12`는 명세 §7의 검증 시나리오 ID다. **DB·백엔드·API·MCP 변경 없음**, 서버 테스트 대상 없음. 내 규칙·내 테마는 계정별 탭 메모리(`GalleryMemory`)와 `builder-config.json`에만 둔다(P-2). A↔B 분리는 계정이 바뀔 때 버려지는지로 검증한다.
- 설정의 `selection`(AI 조합)은 계속 `null`, `null`이 아니면 거부. `DESIGN.md` 탭은 디자인 조립 오른쪽 출력 칸(1279px 이하는 `출력 보기`).
- [시안](시안/TPL-3c_시안.html): 내 규칙 = **B 창(모달)**, 테마 고치기 = **A 왼쪽 테마 아래**, 통합 내보내기 = **A 3칸**. 차선 없음.

**변경 파일**
- 신규(코드): `frontend/src/templates/{userThemes.ts,package.ts,FileViews.tsx,CustomRuleDialog.tsx,ThemeEditor.tsx,ExportPanel.tsx}`
- 신규(테스트·시안): `test/templates-custom.test.js`, `test/e2e/templates-export.spec.js`, `test/e2e/layout/templates-export.spec.js`, `개발산출물/시안/TPL-3c_시안.html`
- 수정(코드): `frontend/src/templates/{catalog.ts,rules.ts,compile.ts,config.ts,Gallery.tsx,RulesPanel.tsx,SelectionPanel.tsx}`, `frontend/src/styles/templates.css`
- 수정(기존 테스트 기대값, **계약 변경 때문**): `test/templates-config.test.js`, `test/e2e/templates-output.spec.js` — `custom`의 잘못된 항목을 거부하는 이유 문장이 `사용자 규칙은 아직`에서 `내 규칙이 올바르지 않아요`로 바뀜(거부 자체는 그대로)
- 문서: `명세/화면계약_TPL_AI규칙.md`(§2·§7 갱신, §9 신설), `명세/화면계약_TPL_선택함.md`(머리글 3b→3c 정정, §9 신설), `진행_TPL.md`, `인수인계_메모.md`

**동작** (상세는 화면계약 §9)
- 내 규칙: 팩 목록 아래 `+ 규칙 추가`·`고치기` → 창. 50개, 제목 1~60자, 본문 평문 1~8000자. 출력은 팩 뒤 `## 내 규칙`, 대상 모델 파일에만.
- 내 테마: `복사해 고치기` → `user-theme-n`. 원본 불변, 20개, 원본을 지원하는 화면·부품이 그대로 지원. 값이 바뀌면 `rev` +1(이전 AI 조합 폐기).
- `builder-config.json`의 `custom`: `kind: rule | preset`. 3b의 빈 목록 파일은 그대로 읽힌다.
- 통합 내보내기: 명세 §5.2-3 파일 구조의 무압축 ZIP을 직접 생성(새 의존성 없음). 막힌 트랙이 있으면 다운로드만 끈다.

**검증 (Git Bash, 실제 결과)**

| 명령 | 결과 |
| --- | --- |
| `PW_PORT=3461 npx playwright test templates-export` (화면 구현 전) | 8/8 실패(버튼·탭 없음) |
| `node --test test/*.test.js` | 136/136 통과(신규 `templates-custom` 10) |
| `npm run build`(`tsc --noEmit` 포함) · `git diff --check` | 성공 · 출력 없음 |
| `PW_PORT=3461 npx playwright test templates workspace-nav home-tabs` | 141/141 통과(신규 E2E 6·배치 3 포함) |
| 변이 4종(테마 수정 때 `rev` 미증가·내 테마를 지원 목록에 안 더함·설정 가져오기가 내 테마를 버림·막힌 트랙 다운로드 허용) | 4/4 잡힘, 원상 복구 |
| vite dev 서버(1413)를 직접 조작 | 테마 복사·수정 → `DESIGN.md` 탭 → 내 규칙 추가 → ZIP 내려받기 → 뒤로·앞으로. 콘솔 오류 0, ZIP은 Python `zipfile.testzip`·`Expand-Archive`로 풀림(10개 파일) |
| 1150·1280·1413 배치 스크린샷 | 시니어 자체 확인(최종 판정 아님) |

**미실행:** 전체 E2E 회귀(이 4단계에서 1회), V12 실제 외부 AI 왕복, mac·Safari, 390·768(기존 진입 안내), 앱 다크 모드, 계정 A→B 직접 교체(로그아웃 경로만 확인), 다른 모델의 적대적 리뷰, 사용자 화면 판정, 화면 읽기 프로그램 확인.

**남은 것·알고 있는 한계**
- 후속(이번 범위 밖): 설정의 `selection`(통과한 AI 조합) 저장·복원.
- 디자인 조립 출력 칸은 2c부터 전역 `aside` 여백 때문에 다른 칸보다 16px 아래에서 시작한다. 이번에 더한 탭도 같다.
- 50번째 내 규칙을 저장하면 `+ 규칙 추가` 버튼이 사라져 초점이 돌아갈 곳이 없다.
- 기본값(AI): 출력 탭 기본은 `요청`, 삭제는 한 번 더 확인, 내 테마는 `고치기`만(내 테마의 재복사 버튼 없음), 다른 테마를 고르면 편집 칸 닫힘, `prompt-templates.md`는 고른 단계(없으면 전부).

**4단계 주니어 마감 (2026-12-21, 브랜치 `step/TPL-3c`):**
- 마감 종류: 중간 step `TPL-3` 끝(전체 회귀 1회 일괄 실행). `UX1-1_HTML_게시_트러블슈팅.md` 삭제 표시는 제외하고 유지.
- `git status`와 §3-12 파일 목록 1:1 일치 확인(수정 14, 미추적 10).
- 전체 회귀: `git diff --check` 출력 없음, `npm run build` 성공(380ms, `tsc` 오류 0, 기존 500kB 청크 경고), `npm test` **136/136 통과(455ms)**, `PW_PORT=3475 npm run test:e2e` **317/317 통과(1.5m)**.
- 미확인: **V12 실제 외부 AI 왕복**(모의 응답으로 대체하지 않음), mac·Safari, 390·768, 앱 다크 모드(Q9), 계정 A→B 직접 교체(로그아웃 경로만), 화면 읽기 프로그램, 다른 모델 적대적 리뷰, 사용자 최종 화면 판정.
- 결과 파일: [TPL-3c 결과](결과/TPL-3c_패키지.md). PR·CI·리뷰 결과는 PR 생성 후 결과 파일 §4에 반영.

## 3-13. TPL-3 관문 (2026-12-23, win, Claude Opus 5.6 새 세션)

**잔여 확인(2026-12-23, `fix/tpl3-verdict`):** PR #70 머지(`e137190`). `DEF-070`의 진한 버튼 2개는 사용자 결정으로 통합 내보내기의 두 버튼을 아이콘으로 바꿔 해결(타깃 테스트 통과). V12의 `선택 위임`·`직접 선택` 두 여정 모두 실제 왕복 완료. 4단계 전체 회귀 통과(단위 141/141, E2E 319/319), 게시 결과는 [TPL-3 관문 결과](결과/TPL-3_관문.md) §10. 남은 것은 PR 머지와 `DEF-070` 밖의 사용자 화면 판정 항목. 기록은 [V12 결과](결과/TPL-3_V12/결과.md).

**조건부 통과.** 대상 PR #67·#68·#69, `main` `05f20dc`. S1 0건, S2 5건 수정(`DEF-065`~`069`), S3 1건 기록(`DEF-070`). 근거·변이 표·미검증 범위는 [TPL-3 관문 결과](결과/TPL-3_관문.md).

- **상태:** `main` 작업 트리에 **전부 미커밋.** 제품 5개(`compile`·`config`·`userThemes`·`RulesPanel`·`ExportPanel`), 테스트 5개, 문서.
- **검증:** 단위 141/141, 관련 E2E·배치 145/145, 빌드 성공, `git diff --check` 이상 없음. 변이 18곳(9개 파일) 원복 확인.
- **사용자 결정(2026-12-23):** `DEF-067` 설정 파일 읽기 한도 1MiB → **2MiB**. 가장 큰 정상 입력 2,012,693바이트가 다시 읽힘을 단위 테스트로 고정.
- **4단계(Claude Sonnet 5.6):** `fix/tpl3-gate`에 DEF별 커밋, 빌드 성공·단위 141/141·전체 E2E 319/319. 위의 "전부 미커밋"은 관문 시점 상태다.
- **미검증:** V12 실제 외부 AI 왕복, 사용자 화면 판정, 앱 다크 모드, mac·Safari, 화면 읽기 프로그램, 운영·배포.
- **커밋 제외:** `UX1-1_HTML_게시_트러블슈팅.md` 삭제 표시. **포함:** `결과/MCP-2_관문.md` 보충 기록(별도 `docs` 커밋).

## 4. 다음 세션 시작 지시

**현재: `TPL-3` 잔여분 PR [#71](https://github.com/choise-hun/drawyourhtml/pull/71)의 사용자 머지 대기.** CI 통과, Codex 리뷰는 사용량 한도로 미실행. 게시 결과는 [TPL-3 관문 결과](결과/TPL-3_관문.md) §10. 머지 뒤 TPL에 남는 것은 사용자 화면 판정이다(목록은 [인수인계 메모](인수인계_메모.md) §2-1).

**이전 기록 (`TPL-3b`)**

`TPL-3b`는 구현·타깃 테스트·4단계 마감이 끝났고 PR [#68](https://github.com/choise-hun/drawyourhtml/pull/68)은 머지됐다(`fe38796`). 결과: [TPL-3b 결과](결과/TPL-3b_컴파일_설정.md).

**4단계 주니어 마감 (2026-12-17, PR #68):** 최소 step이라 전체 회귀 미실행(TPL-3c 4단계에서 일괄). 타깃 재검증: `node --test test/templates-*.test.js` 65/65, `npm run build` 성공, `PW_PORT=3341 npx playwright test templates-output templates-rules layout/templates-rules` 22/22. `feat`(`bebc054`)·`test`(`f861645`)·`docs` 커밋 분리 후 main 대상 PR 생성. CI·리뷰 결과는 결과 파일 §4.

**PR #68 추가 리뷰 (2026-12-18, Codex):** `step/TPL-3b`의 `1ffaf44`를 검토했다. 사용자 요청에 따라 경미한 결함만 수정해 같은 PR에 커밋을 추가하고 P1 두 건의 설명은 PR 리뷰 코멘트에 남긴다. `RulesPanel.tsx`에서 본문이 바뀐 뒤 도착한 복사 결과를 폐기하고 파일 읽기 실패 후 같은 파일을 다시 고를 수 있게 했다. `templates-output.spec.js`의 두 회귀는 수정 전 실패, 수정 후 통과했다. TPL 단위 테스트 65/65, 출력·규칙·배치 Playwright 24/24, `npm run build`, `git diff --check` 통과. 전체 회귀는 TPL-3c 4단계에서 일괄한다.

다음 구현은 `TPL-3c`(사용자 규칙·프리셋 편집·ZIP·통합 내보내기, 중간 step `TPL-3` 끝 전체 회귀)다. PR이 머지된 뒤 시니어 시작 멘트를 만든다. 시작 전 사용자 결정: 설정의 `selection`(AI 조합) 저장·복원 여부, 디자인 조립 출력 칸의 `DESIGN.md` 탭 위치.

