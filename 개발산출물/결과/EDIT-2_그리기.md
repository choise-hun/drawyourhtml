# EDIT-2 그리기 검증 · 2026-12-29

대상은 `feat/edit-2-drawing` 브랜치(기준 `main` `9745736`, PR #83 머지). [명세](../명세/EDIT_확대와_그리기_AI표시.md) P3·P4, §2·§3, V2·V5·V7 및 A+A [시안](../시안/EDIT_시안.html)을 대조했다. 시니어 인계 32개 파일의 세부 변경과 타깃 명령은 [진행 기록](../완료/진행_EDIT.md)에 있다.

## 명세·시니어 증거 대조

- **V2 (9개 그리기 도구·편집·내보내기):** `frontend/src/canvas/drawing.ts`, `frontend/src/canvas/editor.ts`, `frontend/src/canvas/objects.ts`, `frontend/src/Inspector.tsx`, `frontend/src/export/scene.mjs`와 `test/e2e/edit-drawing.spec.js`를 대조했다. 사각형·타원·직선·화살표·글자·글자 박스·펜·형광펜·지우개, 역방향·Shift·한 점·수직선·퇴화 도형 제외, 25·100·400% 역좌표 변환, 한글 조합 보호·줄바꿈·더블클릭 재편집, 실행 취소/재실행, PNG/JSON 내보내기를 확인한다.
- **V5 (저장·호환·클라우드·MCP·보안):** `frontend/src/store/db.ts`(IndexedDB v5), `frontend/src/cloud/{auth,api,content,sync}.ts`, `backend/src/main/kotlin/dyh/routes/MeRoutes.kt`(`drawingVersion=1`), `workspace/{FrameContent,WorkspaceService}.kt`, `mcp/{SceneV1,AiContentValidator,publish/PublishWriter}.kt`와 `test/cloud-content.test.js`, `backend/src/test/kotlin/dyh/mcp/EditDrawingTest.kt`, `auth/AuthApiTest.kt`, `workspace/HistoryApiTest.kt`, `test/e2e/{cloud,projects,frames-view}.spec.js`를 대조했다. 구버전 누락 쓰기 거부, 명시적 이력 복원 허용, MCP drawing 원형 보존, HTML 재게시 유실 방지, 계정 A↔B·viewer·권한 회수·충돌·오버레이 격리를 확인한다.
- **V7 (4폭 배치·접근성·빌드·직접 조작):** `frontend/src/App.tsx`, `frontend/src/styles/app.css`, `test/e2e/layout/edit-drawing.spec.js`, `test/e2e/layout/edit-zoom.spec.js`와 로컬 증거를 대조했다.
  - 시니어 타깃 로그: `test-results/edit-2/node.log` 25/25, `pw.log` 22/22, `gradle.log` 및 `backend/build/test-results/test/TEST-*.xml` 8개 파일 57/57(실패·오류·skip 0), `build.log` 성공(`frontend/dist/assets/index-C7RI5uwa.js` 936,655 B, `index-dXaZEcyu.css` 52,838 B 실재), `direct.log` Chrome 1280×900 직접 조작 5레이어·페이지 오류 0, `test-results/layout-shots/edit-drawing-{390,768,1150,1280}.png` 4장 육안 확인.
  - 정적 대조와 회귀 검증으로, 별도 직접 조작·촬영과 변이 검사는 반복하지 않았다.

## 중간 step 종료 회귀

- **원격 프론트엔드 빌드·Node 전체 테스트:** Mac에서 `~/Documents/RemoteBuild/project drawyourhtml verify` 종료 0. `tsc --noEmit && vite build frontend` 성공(`index-C7RI5uwa.js`, `index-dXaZEcyu.css`, 500 kB 초과 청크 경고 유지), Node `142/142` 통과(fail 0, skip 0). 로그 `test-results/edit-2/verify.log`.
- **원격 백엔드 Kotlin 전체 빌드·테스트:** Mac에서 `~/Documents/RemoteBuild/project drawyourhtml backend` 종료 0. `BUILD SUCCESSFUL` (`:test`, `:check`, `:build` 통과, 테스트 95건 `PASSED`, `FAILED` 0, 테스트 `SKIPPED` 0; Gradle 구성 확인 태스크 `:checkKotlinGradlePluginConfigurationErrors`만 `SKIPPED`). 로그 `test-results/edit-2/backend.log`.
- **로컬 전체 E2E 회귀:** `PW_CHANNEL=chrome PW_PORT=3385 npm run test:e2e` 1회 실행(15 workers, 3.0m). 총 370건 중 **363 passed / 7 failed**. EDIT-2 관련 E2E는 모두 통과했다.
  - 실패 7건: `canvas.spec.js` DEF-001, `home-tabs.spec.js` 썸네일 렌더 경합, `layout/f7.spec.js` F7 공유 창 정렬, `layout/home-tabs.spec.js` 편집기 탭 바 1280, `layout/templates-gallery.spec.js` TPL 표준 시안 상세 배치 1150·1280, `templates-gallery.spec.js` TPL V2 상세에서 돌아오면.
  - 임시 디렉터리에 Playwright 지정 Chromium(`npx playwright install chromium --only-shell`, v1255)을 설치해 실패 7건만 재검증했다(`PW_WORKERS=2 PW_PORT=3386`).

```sh
PLAYWRIGHT_BROWSERS_PATH="$d/browsers" PW_WORKERS=2 PW_PORT=3386 npx playwright test -g 'DEF-001|썸네일 렌더 경합|F7 공유 창 정렬과 닫힌 창에 도착하는 이전 응답|편집기 탭 바·사이드바 헤더·내보내기 자리 1280|TPL 표준 시안 상세 배치 (1150|1280)|TPL V2 상세에서 돌아오면'
```

- **재검증 결과:** 종료 0, **7 passed (8.0s)**. 로그 `test-results/edit-2/e2e-full.log`, `e2e-retry.log`. EDIT-2 변경으로 인한 결함이 아니므로 기존 단언·구현을 유지했다.
- **미실행 범위:** 실물 한글 IME, 운영 서버·실계정, 실제 MCP HTML 재게시 외부 통합, 렌더 워커, 사용자 UX 판정, EDIT-3 구현, 머지·배포.

## PR 검증

[PR #84](https://github.com/choise-hun/drawyourhtml/pull/84) · `feat/edit-2-drawing` → `main`. 결과 문서 커밋 후 같은 명령을 한 번 더 실행하고 최신 판정은 최종 보고에 남긴다.

- `9c9ee49` (`26d19f0` 백엔드 + `2ea72c9` 프론트·테스트 + `9c9ee49` 문서) · `bash ~/config/bin/pr-wait.sh 84` 종료 3. CI 20개 체크 전부 통과(대기 0·실패 0). Codex 자동 리뷰 P2 1건 도착.
- [글자 박스 재편집 시 최소 높이 보존](https://github.com/choise-hun/drawyourhtml/pull/84#discussion_r5086019741) 반영. `frontend/src/canvas/editor.ts`의 `write()`가 기존 요소 재편집 시 `fitText()` 결과 전체(`bbox` 포함)를 `update()`로 넘겨, 자동 확장된 `bbox.h`가 `drawing.minHeight`를 덮어쓰는 문제를 재현했다(`test/e2e/edit-drawing.spec.js` 새 회귀 테스트 `minheight-red.log`에서 기대 `78.63`, 실제 `116`으로 실패).
- `635ea95`에서 `write()`의 기존 요소 수정 경로가 `{ text }` 패치만 `update()`로 전달하도록 수정하고, `test/e2e/edit-drawing.spec.js`에 여러 줄 확장 후 다시 축소할 때 원래 최소 높이 복원 회귀 테스트를 추가했다.
- `PW_CHANNEL=chrome PW_PORT=3387 npx playwright test test/e2e/edit-drawing.spec.js test/e2e/layout/edit-drawing.spec.js` 8/8 통과(`review-green.log`) 및 `npm run build` 성공(`index-DTxi_Zzg.js` 936.66 kB, `index-dXaZEcyu.css` 52.83 kB, `review-build.log`). 리뷰 스레드에 반영 답글 작성 후 GraphQL `resolveReviewThread`로 `isResolved=true` 처리.
- `635ea95` · `bash ~/config/bin/pr-wait.sh 84` 종료 0. CI 20개 체크 전부 통과(대기 0·실패 0), 미해결 리뷰 스레드 0건. 일반 코멘트의 `has_unresolved_findings`는 `9c9ee49` 당시 기록이며 현재 미해결 스레드는 없다.
