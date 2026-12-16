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
| TPL-1a | 좌측 사이드바·홈/템플릿/편집기 전환·`nonEditor` 가드 | 시니어 직접 구현 | `진행_TPL.md`, `명세/TPL_템플릿_AI_통합_구현명세.md` §2·§7, `시안/TPL_시안.html` | `결과/TPL-1a_사이드바_전환.md` | V1 통과(저장 실패 유지, 숨은 캔버스 `inert`/단축키 차단, 44px 레일+덮개) | 높음 | **시니어 구현·타깃 테스트 완료(2026-12-16), 미커밋 — 주니어 4단계 대기** |
| TPL-1b | 버전 카탈로그·3열 16:9 탐색·검색/필터/정렬·본문 상세 | 시니어 직접 구현 | `진행_TPL.md`, 명세 §2·§3 | `결과/TPL-1b_카탈로그_탐색.md` | V2 통과(1413/1280/1150 정렬, 뒤로 복원, 빈/오류 상태) | 중간 | 대기 |
| TPL-1c | 화면·파츠 원본 적재 및 기존 세션 비파괴 추가(`?deviceFiles=1`) | 시니어 직접 구현 | `진행_TPL.md`, 명세 §3·§6.1 | `결과/TPL-1c_편집기_가져오기.md` | V3·V4·V7 통과(기존 파일 불변, 취소/권한 차단) | 높음 | 대기 |
| TPL-1d | 편집기 `AI 구현 요청` 모달(파일 PNG+JSON / MCP 읽기) | 시니어 직접 구현 | `진행_TPL.md`, 명세 §6.2·§6.3 | `결과/TPL-1d_구현요청.md` | V5·V6·V7 통과(AI 명령 안내, dirty/revision 차단) | 높음 | 대기 |
| TPL-2a~c | 선택함·테마 프리셋·기획/초안 요청(`partial_fit` 3단계)·조립 프리뷰 | 시니어 직접 구현 | `진행_TPL.md`, 명세 §3·§4 | `결과/TPL-2_AI조립.md` | V7~V9·V12 통과(1순위 적재 준수, 미지정 보완 확인) | 높음 | 대기 |
| TPL-3a~c | AI 규칙(4모델·11팩)·컴파일·`builder-config.json`·ZIP 패키지 | 시니어 직접 구현 | `진행_TPL.md`, 명세 §5 | `결과/TPL-3_규칙_패키지.md` | V10~V12 통과(비시안 임의 보완 지침, 설정 왕복·안전 경로) | 높음 | 대기 |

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

## 4. 다음 세션 시작 지시

- **선행 조건:** `TPL-0` PR 머지 완료 및 `main` 최신 동기화(`git checkout main && git pull --ff-only`).
- **권장 Effort / 추천 모델:** `높음` / 시니어 모델(Claude Opus급 또는 시니어 모드)
- **다음 작업:** `TPL-1a` (좌측 사이드바·홈/템플릿/편집기 전환 및 `nonEditor` 가드 구현). 시니어가 구현·타깃 테스트까지 하고, 커밋·push·PR·CI 대기·리뷰 코멘트 대기·결과 파일은 주니어 4단계가 맡는다. 전체 회귀도 주니어가 맡되 `TPL-1a`~`TPL-1c`에서는 하지 않고 `TPL-1d`의 4단계에서 한 번 일괄 실행한다.
- **시작 멘트 1 — 시니어 구현:**

```text
# 시니어 (Claude Opus급·높음) - TPL-1a 구현
AGENTS.md(또는 CLAUDE.md), 개발산출물/진행_TPL.md, 개발산출물/명세/TPL_템플릿_AI_통합_구현명세.md §2·§7, 개발산출물/시안/TPL_시안.html을 읽고 TPL-1a(좌측 사이드바·홈/템플릿/편집기 전환·nonEditor 가드)를 구현한다.
- 이번 세션 범위: 진행_TPL.md TPL-1a 행의 구현과 타깃 테스트까지. 먼저 git status·브랜치를 확인해 사용자 변경을 보존하고, TPL-0 PR #57 머지 확인 후 main을 `git pull --ff-only`로 동기화한 뒤 `step/TPL-1a` 브랜치에서 작업한다.
- 금지 범위: 승인 밖 계약 변경, TPL-1b 이후 구현, 전체 회귀, 커밋·push·PR 생성·CI 대기, 머지·배포.
- 완료 조건: 화면 변경 규칙대로 배치 약속→spec 실패 확인→구현→통과→스크린샷 검토. V1 통과(저장 실패 유지, 숨은 캔버스 inert/단축키 차단, 44px 레일+덮개). 바꾼 코드의 타깃 테스트만 실행. 진행_TPL.md에 변경 파일·명령·실제 결과·미실행 범위·미커밋 상태를 기록한다.
- 다음 담당: 주니어 4단계. 진행_TPL.md의 "시작 멘트 2"에 변경 파일 목록을 채워 코드 블록으로 준다.
```

- **시작 멘트 2 — 주니어 마무리 (시니어 구현이 끝난 뒤):**

```text
# Gemini(주니어) — TPL-1a 4단계 커밋·PR·CI/리뷰 마무리
마감 종류: 최소 step (전체 회귀는 하지 않는다. TPL-1d의 4단계에서 일괄)
.team_docs/프롬프트_템플릿_4단계.md §4와 개발산출물/진행_TPL.md의 TPL-1a 인계 기록을 따른다.
- 이번 세션 범위: 시니어가 `step/TPL-1a` 작업 트리에 남긴 변경 파일 12개(frontend/src/App.tsx, frontend/src/HomeView.tsx, frontend/src/canvas/editor.ts, frontend/src/main.tsx, frontend/src/templates/WorkspaceNav.tsx, frontend/src/styles/templates.css, test/e2e/templates-nav.spec.js, test/e2e/layout/workspace-nav.spec.js, test/e2e/layout/home-tabs.spec.js, test/e2e/layout/frames.spec.js, 개발산출물/명세/화면계약_TPL_작업공간.md, 개발산출물/진행_TPL.md)의 커밋·push, main 대상 PR 생성, CI 종료 대기, 에이전트 리뷰 코멘트 대기·판정, 결과 파일 갱신. 목록 밖 사용자 변경은 보존하고 커밋에서 제외한다.
- CI·리뷰 대기: `bash ~/config/bin/pr-wait.sh <PR 번호>`. CI Completed만 보고 끝내지 않는다. 종료 코드 3이면 지적마다 판정하고, 단순 결함은 직접 수정·타깃 테스트·push 후 다시 실행한다. 복잡한 설계 판단만 시니어에게 넘긴다.
- 금지 범위: 전체 회귀, TPL-1b 구현, 머지·배포.
- 완료 조건: 개발산출물/결과/TPL-1a_사이드바_전환.md·진행_TPL.md·인수인계_메모.md 갱신, PR 링크·최신 커밋 CI·리뷰 판정·미실행 범위 보고, 사용자 머지 확인을 선행 조건으로 넣은 TPL-1b 시니어 시작 멘트 제공.
```
