# EDIT-3 AI 표시 검증 · 2026-12-30

대상은 `feat/edit-3-ai-annotations` 브랜치(기준 `main` `363b4cd`, PR #84 머지). [명세](../명세/EDIT_확대와_그리기_AI표시.md) P4·P5, §2~§4, V3~V7 및 [AI 구현 요청 화면 계약](../명세/화면계약_TPL_AI구현요청.md)과 A+A [시안](../시안/EDIT_시안.html)을 대조했다. 시니어 인계 39개 파일(수정 31·신규 8)의 세부 변경과 타깃 명령은 [진행 기록](../완료/진행_EDIT.md)에 있다.

## 명세·시니어 증거 대조

- **V3 (AI 표시 작성·묶음·편집·유지):** `frontend/src/canvas/annotations.ts`, `frontend/src/Annotations.tsx`, `frontend/src/canvas/editor.ts`, `frontend/src/canvas/drawing.ts`, `frontend/src/App.tsx`, `test/e2e/edit-annotations.spec.js`를 대조했다. AI 표시 모드에서 연속 드래그로 같은 요청에 여러 영역을 묶고 옆 클릭으로 설명을 입력하는 A+A 기본 경로, 펜·화살표·형광펜·글자 박스·글자 선입력, 글 위치 이동 시 연결 유지, 묶음 이동·표시 추가·분리·재연결·삭제와 실행 취소/재실행, 새로고침 재열기 유지를 확인한다.
- **V4 (선택 전달·일반 내보내기 격리·모드 잠금):** `frontend/src/templates/handoff.ts`, `frontend/src/templates/ImplementationRequest.tsx`, `frontend/src/export/download.ts`, `frontend/src/Annotations.tsx`를 대조했다. 표시 모드에서 아래 시안 잠금, 일반 선택 모드에서 표시 클릭 미가로챔, 표시 숨기기/보이기, 일반 PNG/JSON 내보내기에 표시 미포함, `표시로 요청` 진입 시 글 있는 요청 사전 선택과 선택 항목만 `.requests.png`·`.requests.json`을 포함한 4파일 저장·복사를 확인한다.
- **V5 (저장·호환·클라우드·MCP·보안):** `frontend/src/store/db.ts`(IndexedDB v6), `frontend/src/cloud/{api,auth,content,sync}.ts`, `backend/src/main/kotlin/dyh/routes/MeRoutes.kt`(`annotationVersion=1`), `workspace/{FrameContent,WorkspaceService}.kt`, `mcp/{McpTools,publish/PublishWriter}.kt`와 `backend/src/test/kotlin/dyh/mcp/EditAnnotationTest.kt`, `test/cloud-content.test.js`를 대조했다. `GET /api/v1/me` 지원 확인, 지원 서버의 `annotations` 키 전송 및 기존 표시 누락 쓰기 거부(400 `INVALID_INPUT`), `read_frame`의 `annotations` 제외, `update_frame`의 직접 입력 거부 및 서버 저장본 병합 보존, `publish_design`의 표시 프레임 재게시 차단, 후보·상태·이력·보기 전용 격리를 확인한다.
- **V6 (예외·부분 실패·재개 추가 수정):** 시니어 재개 수정 2건을 코드와 테스트로 대조했다.
  - `frontend/src/templates/ImplementationRequest.tsx:239`: 요청 체크 변경 시 `setSaved(null)`·`setStatus('')`·`setError('')`로 이전 저장 정보를 즉시 폐기해 같은 선택으로 복귀해도 이전 파일명이 복사 전문에 되살아나지 않는다.
  - `frontend/src/export/download.ts:145–163`: `sceneJson`과 `requestJson`을 첫 `save()` 호출 전에 모두 생성해 마지막 JSON 생성 실패 시에도 부분 다운로드 없이 실패 파일명을 기존 `FileError` 문구로 안내한다.
- **V7 (4폭 배치·직접 조작·시니어 타깃 증거):** `test-results/edit-3/resume/` 로그와 `test-results/layout-shots/edit-annotations-{390,768,1150,1280}.png`를 확인했다. 시니어 타깃 검증: Node 33/33(`node-final.log`), Kotlin 62/62(`kotlin.log`, 실패·오류·skip 0), Playwright 29/29(`final.log`), `npm run build` 성공(`build-final.log`), Chrome 빌드본 직접 조작(`walk.log`) 통과.
- **흐름 점검 (F1~F5):**
  - F1 진입·표시: 하단 `그리기` 다음 `AI 표시` 버튼 노출, 빈 화면 비활성, 390·768 안내 1열 유지, 1150·1280 3열과 보조 줄 정렬 통과.
  - F2 주 동작: 연속 표시 → 옆 클릭 글 입력 → `표시로 요청` → 4파일 저장 + 지시 복사 흐름 확인.
  - F3 보조·예외: 글 없는 요청 비활성 안내, 2000자 초과 분할 안내, 합성 PNG/요청 JSON 생성 실패 시 0파일 저장·파일명 안내, 선택 복귀 시 이전 파일명 폐기 확인.
  - F4 격리·권한: 일반 선택 모드·일반 내보내기·`read_frame` 격리, 보기 전용 읽기 전용, 작성 전 공유 안내 확인.
  - F5 복구: 실행 취소/재실행, 새로고침·이력 복원 시점별 표시 유지 확인.

## 중간 step 종료 회귀

- **주니어 단순 결함 수정 (가드레일 테스트 검출):** 초회 원격 `verify` 실행에서 `test/guardrail_checklist.test.js`가 `test/e2e/edit-annotations.spec.js:42`의 `page.waitForTimeout(200)` 사용을 위반으로 검출했다(143/144). `downloads()` 헬퍼의 `waitForTimeout(200)`을 제거하고 다운로드 완료(`d.path()`) 대기 및 `try/finally` 리스너 정리 기반의 결정적 검증으로 수정했다.
- **원격 프론트엔드 빌드·Node 전체 테스트:** Mac에서 `~/Documents/RemoteBuild/project drawyourhtml verify` 종료 0. `tsc --noEmit && vite build frontend` 성공(`index-DDN3VusT.js` 957.20 kB, `index-BgaedoAC.css` 54.29 kB, 500 kB 초과 청크 경고 유지), Node `144/144` 통과(fail 0, skip 0). 로그 `test-results/edit-3/junior/verify.log`.
- **원격 백엔드 Kotlin 전체 빌드·테스트:** Mac에서 `~/Documents/RemoteBuild/project drawyourhtml backend` 종료 0. `BUILD SUCCESSFUL` (`:test`, `:check`, `:build` 통과, 테스트 `100/100` `PASSED`, `FAILED` 0, 테스트 `SKIPPED` 0; Gradle 구성 확인 태스크 `:checkKotlinGradlePluginConfigurationErrors`만 `SKIPPED`). 로그 `test-results/edit-3/junior/backend.log`.
- **로컬 전체 E2E 회귀:** `PW_CHANNEL=chrome PW_PORT=3395 npm run test:e2e` 1회 실행(15 workers, 2.0m). 총 387건 중 **383 passed / 4 failed**. EDIT-3 관련 E2E는 모두 통과했다.
  - 수정본 타깃 재확인: `PW_CHANNEL=chrome PW_PORT=3396 npx playwright test test/e2e/edit-annotations.spec.js test/e2e/layout/edit-annotations.spec.js` 종료 0, **16 passed (20.0s)** (`e2e-annotations-after-fix.log`).
  - 실패 4건(`canvas.spec.js` DEF-001, `home-tabs.spec.js` 썸네일 렌더 경합, `layout/templates-gallery.spec.js` TPL 표준 시안 상세 배치 1150·1280)은 임시 디렉터리에 Playwright 지정 Chromium(`chromium-headless-shell` v1255)을 설치해 `PW_WORKERS=2 PW_PORT=3397`로 재검증했다.
  - **재검증 결과:** 종료 0, **4 passed (7.6s)**. 로그 `test-results/edit-3/junior/e2e-full.log`, `e2e-retry.log`. EDIT-3 변경으로 인한 결함이 아니므로 기존 단언·구현을 유지했다.
- **미실행 범위:** 실물 한글 IME, 운영 서버·실계정(배포 시 백엔드 선배포 필요), 외부 AI 실전달, 실제 MCP 클라이언트, 렌더 워커, 사용자 UX 판정, 대기능 EDIT 관문 적대적 리뷰, 머지·배포.

## PR 검증

[PR #85](https://github.com/choise-hun/drawyourhtml/pull/85) · `feat/edit-3-ai-annotations` → `main`. 결과 문서 커밋 후 같은 명령을 한 번 더 실행하고 최신 판정은 최종 보고에 남긴다.

- `623cb0d` (`e3574ee` 백엔드 + `3ed4959` 프론트·테스트 + `623cb0d` 문서) · `bash ~/config/bin/pr-wait.sh 85` 종료 3. CI 20개 체크 전부 통과(대기 0·실패 0). Codex 자동 리뷰 P2 2건 도착.
  - [글 undo→redo 복원 시 `current` 초기화](https://github.com/choise-hun/drawyourhtml/pull/85#discussion_r5092934987) 반영. 글 확정 → undo → redo 후 다음 드래그가 이전 요청에 붙어 `[3]`이 되는 문제를 재현(`review-red.log`)하고 `frontend/src/canvas/editor.ts` `undo()`에서 복원된 `current` 요청에 이미 `note`가 있으면 `this.current = undefined`로 초기화하도록 수정했다.
  - [자유곡선 닫힌 루프 클릭 오인 방지](https://github.com/choise-hun/drawyourhtml/pull/85#discussion_r5092934993) 반영. 펜으로 시작점 근처로 돌아오는 닫힌 루프를 그릴 때 글 입력창이 열리는 문제를 재현(`review-red.log`)하고 `frontend/src/canvas/editor.ts` `endMark()`에서 `pen`·`highlighter`일 때 `g.path` 전체 점의 최대 이동 거리가 4px 미만인지 확인하도록 수정했다.
- `1c16989`에서 두 수정과 `test/e2e/edit-annotations.spec.js` 회귀 테스트를 커밋·push했다. `PW_CHANNEL=chrome PW_PORT=3398 npx playwright test test/e2e/edit-annotations.spec.js test/e2e/layout/edit-annotations.spec.js` 16/16 통과(`review-green.log`), `npm run build` 성공(`index-B2rdPPGm.js` 957.39 kB, `index-BgaedoAC.css` 54.29 kB, `review-build.log`), `node --test test/guardrail_checklist.test.js` 3/3 통과. 두 리뷰 스레드에 반영 답글 작성 후 GraphQL `resolveReviewThread`로 `isResolved=true` 처리.
- `1c16989` · `bash ~/config/bin/pr-wait.sh 85` 종료 0. CI 20개 체크 전부 통과(대기 0·실패 0), 미해결 리뷰 스레드 0건. 일반 코멘트의 `has_unresolved_findings`는 `623cb0d` 당시 기록이며 현재 미해결 스레드는 없다.
