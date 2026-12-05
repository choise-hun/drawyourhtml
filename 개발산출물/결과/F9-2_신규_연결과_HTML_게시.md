# F9-2 및 F9 통합 결과 — 첫 프로젝트 연결과 HTML 게시

- **대상:** 브랜치 `step/F9-1a` (base `main` `531162f`), F9-1a·b·c 및 F9-2 시니어 구현의 주니어 통합 4단계 회귀 검증·정리
- **환경:** macOS (arm64), Node.js, Vite, Playwright Chromium, Docker (`postgres:16-alpine` Gradle 테스트 / `postgres:17.12` `run-f8-real-cloud.js`), Temurin JDK 21
- **수행:**
  - 시니어(F9-2): V7 마이그레이션·신규 프로젝트 티켓·HTML 게시 큐/워커/보상·A안 첫 행 UI 구현 및 P1~P4 표적 검증([진행_F8.md](../진행_F8.md#f9-2-시니어-구현과-표적-검증--2026-12-06))
  - Gemini 주니어 4단계(통합 마무리): F9 통합 작업 트리에서 백엔드 전체 Gradle, 클라이언트 빌드·단위 테스트, Playwright E2E 전체 회귀(`D2` 다중 탭 `dyh:openTabs` 경합 수정 포함), 실제 Ktor·PostgreSQL `run-f8-real-cloud.js` 검증 및 결과·진행·인수인계 문서 정리

## 1. 확인한 F9-2 및 통합 4단계 변경 파일

- **시니어 구현 (`F9-2`):**
  - `backend/build.gradle.kts`, `backend/src/main/kotlin/dyh/Main.kt`, `backend/src/main/kotlin/dyh/db/Tables.kt`, `backend/src/main/resources/db/migration/V7__agent_publish.sql` (신규)
  - `backend/src/main/kotlin/dyh/mcp/TokenService.kt`, `backend/src/main/kotlin/dyh/routes/McpRoutes.kt`, `backend/src/main/kotlin/dyh/mcp/McpServer.kt`, `backend/src/main/kotlin/dyh/mcp/McpTools.kt`, `backend/src/main/kotlin/dyh/workspace/WorkspaceModels.kt`, `backend/src/main/kotlin/dyh/workspace/WorkspaceService.kt`
  - `backend/src/main/kotlin/dyh/mcp/publish/` (신규: `PublishQueue.kt`, `PublishWorker.kt`, `PublishWriter.kt` 등), `backend/src/test/kotlin/dyh/mcp/publish/` (신규: `PublishQueueTest.kt` 등), `backend/src/test/kotlin/dyh/mcp/TokenApiTest.kt`, `backend/src/test/kotlin/dyh/mcp/McpApiTest.kt`, `backend/src/test/kotlin/dyh/api/ErrorFormatTest.kt`
  - `render-worker/` (신규: `convert.ts`, `Dockerfile`, `seccomp.json` 등), `test/e2e/support/check-publish-render.mjs`, `test/e2e/support/publish-baseline.cjs`, `test/e2e/support/publish-baseline.ts`, `test/e2e/support/run-f8-real-cloud.js`
  - `frontend/src/ProjectMcpSettings.tsx` (신규), `frontend/src/cloud/api.ts`, `frontend/src/styles/app.css`, `test/e2e/mcp-settings.spec.js`, `test/e2e/layout/mcp-settings.spec.js`, `test/e2e/support/fake-cloud.js`
  - `개발산출물/명세/F9-2_구현명세.md` (신규), `개발산출물/명세/F8_구현명세.md`, `개발산출물/명세/F8_프로젝트_에이전트_계약.md`, `개발산출물/명세/화면계약_F8_프로젝트_파일과_에이전트.md`, `개발산출물/시안/F9-2_시안.html` (신규), `개발산출물/시안/F9-2_drawyourhtml_가져오기.html` (신규)
- **주니어 4단계 보완:**
  - `test/e2e/cloud.spec.js`: `D2` (`1028~1040`행)에서 `u1` 계정 복귀 시 보조 탭(`other`)이 `u2` 계정 상태의 `dyh:openTabs`(`[home]`)를 `localStorage`에 덮어써 `b.goto('/')` 후 `qid` 탭이 닫히던 레이스를 해소 (`other.close()` 후 `b.goto('/')` 뒤 `qid` 탭 미존재 시 Home에서 `qid`를 먼저 열어 탭 복원 보장).
  - `개발산출물/결과/F9-2_신규_연결과_HTML_게시.md` (신규), `개발산출물/진행_F8.md`, `개발산출물/인수인계_메모.md` 갱신.

## 2. 통합 회귀 검증 명령과 실제 결과

### 2.1 클라이언트 빌드 · 단위 테스트 (`npm run build && npm test`)

```text
> tsc --noEmit && vite build frontend
✓ 252 modules transformed.
✓ built in 99ms

> node --test test/*.test.js
ℹ tests 59
ℹ suites 0
ℹ pass 59
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

### 2.2 백엔드 전체 Gradle 회귀 (`cd backend && JAVA_HOME=$(/usr/libexec/java_home -v 21) bash gradlew test --no-daemon`)

- JUnit XML 14개 파일 **78/78 통과** (`failures=0`, `errors=0`, `skipped=0`).

```text
ErrorFormatTest > T20 빈 DB에 마이그레이션하면 표는 dyh 스키마에만 생긴다() PASSED
...
WorkspaceConcurrencyTest > documentReadDuringReplacement() PASSED
BUILD SUCCESSFUL in 13s
files=14 tests=78 failures=0 errors=0 skipped=0
```

### 2.3 Playwright E2E 전체 회귀 (`npm run test:e2e`)

- 최초 실행에서 `test/e2e/cloud.spec.js:941` (`D2`) 1건 타임아웃(190/191) 발생 → 원인(`u2` 전환용 `other` 탭의 `dyh:openTabs` 덮어쓰기) 수정 후 단독 재실행(3.6s) 및 전체 재실행 통과:

```text
Running 191 tests using 15 workers
  191 passed (1.1m)
```

### 2.4 실제 Ktor·PostgreSQL 통합 검증 (`PW_PORT=3011 node test/e2e/support/run-f8-real-cloud.js`)

- Flyway V1~V7 적용 및 실제 Ktor + Docker PostgreSQL 17.12 환경에서 **3/3 통과 (12.1s)**.

```text
Migrating schema "dyh" to version "7 - agent publish"
Successfully applied 7 migrations to schema "dyh", now at version v7 (execution time 00:00.035s)
Running 3 tests using 1 worker
  ✓  1 … 같은 요청만 재생하고 두 번째 기기는 링크로 선택한 파일과 자산만 읽는다 (1.7s)
  ✓  2 …일의 재시도 대기 중 편집한 파일은 서버 반영 전까지 오프라인으로 표시한다
  ✓  3 …돌과 이력은 파일별로 격리되고 다른 계정은 기존 링크를 열 수 없다 (6.5s)
  3 passed (12.1s)
```

### 2.5 P1 변환 동등성·격리 및 P3 F9-2 실제 SDK·Docker 렌더 통합 재실행

- `node test/e2e/support/check-publish-render.mjs`:
  ```text
  sha256:24d6123f1f06370331f54fbd3a78f9f7c38a7f0c84c7fde743d68e596b611c87
  single 1 frames match including content, actions, warnings and asset hashes
  spec 6 frames match including content, actions, warnings and asset hashes
  HTTP receiver: control 1, import and render 0
  ```
- `PW_PORT=3012 node test/e2e/support/run-f8-real-cloud.js --f9-publish` (Flyway V1~V7, 실제 Ktor + PostgreSQL 17.12 + MCP SDK + `dyh-render:f9-2` Docker 컨테이너):
  ```text
  ✓  1 …:284:33 › F9-2 SDK 두 파일 첫 게시와 사용자 편집·재게시·메타 복원 (6.4s)
  1 passed (7.6s)
  F9-2 API and processor restart: queued → succeeded, identical operation replayed
  ```

### 2.6 정적 확인 (`git diff --check`)

- 통과 (공백/충돌 마커 없음).

## 3. 미실행 범위 및 제한

- 운영 인프라 배포(별도 Linux 처리기 및 렌더 워커 인프라는 F9-2 명세상 미구축·제외이며, 기존 API/Hosting 배포도 `main` PR 머지 후 진행 필요) 및 대기능 경계 적대적 리뷰(하네스 §5)는 이번 범위에 포함되지 않는다.
- `.firebase/` 및 범위 밖 변경은 커밋에서 제외하고 그대로 보존한다.
