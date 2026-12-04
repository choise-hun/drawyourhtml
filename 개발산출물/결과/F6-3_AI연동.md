# F6-3 결과 — AI 연동(MCP)

- **대상:** 브랜치 `step/F6-3` (base `main` `e6a7519`), 시니어 구현 커밋 `4712951`(서버)·`fc8e2bf`(화면·E2E)·`a264ee3`(인계), 주니어 4단계 검증·정리
- **환경:** macOS (arm64), Docker (`postgres:16-alpine`), Gradle/JDK 21, Node.js, Vite, Playwright Chromium
- **수행:** Claude Opus 5.5(시니어 직접 구현·변이 M3/M4/E5·레이아웃 spec·스크린샷 검토), Gemini(주니어 4단계: 서버·단위·타입·빌드·E2E 전체 회귀 확인, 결과·진행·인수인계 문서 정리, PR/CI·리뷰 확인)

## 1. 바꾼 파일 (시니어 구현 확인)

- **서버 (`4712951`):**
  - `backend/src/main/resources/db/migration/V4__mcp.sql` (신규): `setup_tickets` 테이블 DDL.
  - `backend/src/main/kotlin/dyh/db/Tables.kt`, `backend/src/main/kotlin/dyh/Main.kt`, `backend/src/main/kotlin/dyh/auth/AuthPlugin.kt`: `SetupTickets` 테이블, `McpRoutes` 장착, `patOnly` 인증(`PAT`만 허용·토큰 관리 API는 `JWT`만 허용).
  - `backend/src/main/kotlin/dyh/mcp/TokenService.kt` (신규): T1~T5(PAT 발급·목록·폐기·셋업 티켓 `dyh_tkt_` 5분/1회/분당 10개 상한·조건부 `UPDATE … RETURNING` 소비·활성 10개 상한 `FOR NO KEY UPDATE` 직렬화).
  - `backend/src/main/kotlin/dyh/mcp/McpServer.kt` (신규): 무상태 Streamable HTTP JSON-RPC(`MCP-Protocol-Version` 판 협상·에러 코드 `-32020`/`-32022` 등).
  - `backend/src/main/kotlin/dyh/mcp/McpTools.kt` (신규): MCP 도구 4종·리소스 3종+자산 템플릿·프롬프트 2종.
  - `backend/src/main/kotlin/dyh/mcp/AiContentValidator.kt` (신규): AI 쓰기 본문 검증(§4, `content.` 경로·`board` 불변·`origin`/`source` 규칙·자산 참조·중복 id).
  - `backend/src/main/kotlin/dyh/mcp/SceneV1.kt` (신규): `scene/v1` Kotlin 이식.
  - `backend/src/main/kotlin/dyh/routes/McpRoutes.kt` (신규): `/api/v1/mcp/tokens`·`setup-tickets`·`redeem`, `/mcp`, `GET /SKILL.md`.
  - `backend/src/main/kotlin/dyh/workspace/WorkspaceModels.kt`, `backend/src/main/kotlin/dyh/workspace/WorkspaceService.kt`: `getFrame(writer=true)` 권한 검사 및 `saveFrame(source="ai")` 연동.
  - `backend/src/main/resources/mcp/{SKILL.md,spec-v1.md,scene-v1.md,frame-content.schema.json}` (신규): 안내·규격·스키마 리소스.
  - `backend/src/test/kotlin/dyh/mcp/{McpTestSupport.kt,TokenApiTest.kt,McpApiTest.kt,SceneV1Test.kt}` (신규), `backend/src/test/kotlin/dyh/api/ErrorFormatTest.kt` (수정): A1~A10 서버 통합/패리티 테스트 및 T20 마이그레이션 기대값 갱신.
- **화면·공용 픽스처·E2E (`fc8e2bf`):**
  - `frontend/src/McpSettings.tsx` (신규): 첫 실행 안내(예외 7)·MCP 설정 모달(5-D, 3단계·분할 버튼 `Copy setup prompt`/`OPEN IN ▾`·만료 예외 5·연결 확인 폴링·수동 토큰 생성·폐기 확인).
  - `frontend/src/CloudControls.tsx`: 아바타 메뉴 `MCP AI 설정` 항목 추가(만료 시 `aria-disabled`).
  - `frontend/src/cloud/api.ts`: T1~T4 클라이언트 API 추가.
  - `frontend/src/store/session.ts`: `refreshOnReturn`(E5 — 창 복귀 5초 간격 갱신).
  - `frontend/src/App.tsx`: 첫 실행 플래그(`dyh:mcpIntro:<login>`) 및 `McpSettings` 연결.
  - `frontend/src/styles/app.css`: `.mcp-*` 모달·단계·목록 스타일(`tokens.css` 변수만 사용).
  - `test/ai-content-parity.test.js` (신규), `test/fixtures/frame-content/cases.json` (신규), `test/fixtures/scene/{input.json,expected.json}` (신규): A6·A7 클라이언트-서버 패리티 검증.
  - `test/e2e/mcp-settings.spec.js` (신규), `test/e2e/layout/mcp-settings.spec.js` (신규), `test/e2e/support/fake-cloud.js` (수정): A11·A12·L2(6폭) E2E 및 가짜 서버 T1~T4/연결 흉내 지원.

## 2. 확인 명령과 출력 (주니어 4단계 전체 회귀)

### 2.1 서버 전체 회귀 (`cd backend && bash ./gradlew test --no-daemon --rerun-tasks`)

```text
dyh.ArchitectureGuardrailTest: 3 tests, 0 fail, 0 err, 0 skip
dyh.api.ErrorFormatTest: 5 tests, 0 fail, 0 err, 0 skip
dyh.auth.AuthApiTest: 16 tests, 0 fail, 0 err, 0 skip
dyh.mcp.McpApiTest: 7 tests, 0 fail, 0 err, 0 skip
dyh.mcp.SceneV1Test: 2 tests, 0 fail, 0 err, 0 skip
dyh.mcp.TokenApiTest: 6 tests, 0 fail, 0 err, 0 skip
dyh.workspace.AssetApiTest: 2 tests, 0 fail, 0 err, 0 skip
dyh.workspace.FrameSyncApiTest: 6 tests, 0 fail, 0 err, 0 skip
dyh.workspace.HistoryApiTest: 6 tests, 0 fail, 0 err, 0 skip
dyh.workspace.PartApiTest: 1 tests, 0 fail, 0 err, 0 skip
dyh.workspace.WorkspaceApiTest: 8 tests, 0 fail, 0 err, 0 skip
dyh.workspace.WorkspaceConcurrencyTest: 3 tests, 0 fail, 0 err, 0 skip
TOTAL: 65 tests, passed=65, failed=0, skipped=0
BUILD SUCCESSFUL in 25s
```
- `TokenApiTest`(6건)·`McpApiTest`(7건, PR #32 리뷰 회귀 1건 포함)·`SceneV1Test`(2건) 포함 서버 전체 65/65 통과(실패·skip 0).
- 시니어 변이 M3(`board` 동일 검사 제거 → A6 실패)·M4(작업공간 `acceptPat=true` → A3 실패)·E5(`refreshOnReturn` 무력화 → E5 E2E 실패) 확인 후 원복은 [진행_F6-2](../완료/진행_F6-2.md) §4.4 기록 확인.

### 2.2 단위 테스트 · 타입 검사 · 프로덕션 빌드

```text
$ npm test
ℹ tests 59
ℹ suites 0
ℹ pass 59
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 116.86875

$ npx tsc --noEmit -p .
(exit code 0)

$ npm run build
✓ 251 modules transformed.
frontend/dist/index.html                   0.39 kB │ gzip:   0.27 kB
frontend/dist/assets/index-u4EoN0dH.css   24.37 kB │ gzip:   5.10 kB
frontend/dist/assets/dist-DWT5knWm.js    225.19 kB │ gzip:  59.13 kB
frontend/dist/assets/read-6rVQCb3M.js    386.15 kB │ gzip: 108.91 kB
frontend/dist/assets/index-Bqj3U7QY.js   719.11 kB │ gzip: 222.65 kB
✓ built in 109ms
```
- `test/ai-content-parity.test.js` A6·A7 포함 단위 테스트 59/59 통과, 타입 검사 및 프로덕션 빌드 통과.

### 2.3 E2E 전체 회귀 (`npx playwright test --workers=4`)

```text
Running 171 tests using 4 workers
  171 passed (1.1m)
```
- `test/e2e/mcp-settings.spec.js`(A11·A12·E5 + PR #32 리뷰 회귀 5건) 및 `test/e2e/layout/mcp-settings.spec.js`(L2 6건) 포함 171/171 통과(실패·skip 0).

### 2.4 미실행 범위

- **실제 MCP 클라이언트 1종 연결:** 로컬 Ktor+Supabase 서버 기동 및 사용자 로그인 후 `claude mcp add`로 `list_projects`·`update_frame` 실제 호출 확인 필요(사용자 확인 대기).
- **실제 Ktor+Supabase 연동 화면:** 이번 E2E는 가짜 서버(`fake-cloud.js`) 기반 검증만 수행(Supabase 환경변수·실서버 세션 미보유).
- **운영 환경·Safari 실기:** 운영 미배포(`인수인계_메모.md` 기준) 및 macOS Safari 실기 미확인.
- **추가 변이 검사:** 시니어 기록(M3·M4·E5) 외 변이 M2 등 추가 변이 검사는 F6 관문 적대적 리뷰에서 수행 예정.

## 3. PR · CI · 리뷰 확인

- **PR:** [#32](https://github.com/choise-hun/drawyourhtml/pull/32) (`step/F6-3` → `main`)
- **CI:** `ab40c4e` 기준 20/20 통과(`CI/CI ok`, `CI/Detect code changes`, `CI/Test (Node 22)`, `CI/Kotlin test (JDK 21)`, `CI/E2E (Playwright) (1)~(16)`). 리뷰 수정 후 최신 커밋으로 재검증.
- **Codex 리뷰 후속 (`ab40c4e` 대상 2건 P2 전부 반영):**
  1. `McpTools.kt:188` (`4803919101`): `updateFrame`에서 `base > row.revision`인 미래 revision 요청이 `AiContentValidator`를 건너뛰고 동시 저장 뒤 `saveFrame`에 통과할 수 있던 경로를 선제 `409 REVISION_CONFLICT`로 차단(`McpApiTest` 회귀 1건 추가).
  2. `McpSettings.tsx:126` (`4803919119`): 초기 `GET /mcp/tokens` 응답 전 또는 실패 상태에서 `Copy setup prompt`/`새 프롬프트 복사` 시 `known`이 빈 집합이 되어 기존 사용 토큰을 새 연결로 오판하던 문제를 `issueTicket()`으로 기준 목록 선확보 후 발급하도록 수정(`mcp-settings.spec.js` 회귀 1건 추가).
