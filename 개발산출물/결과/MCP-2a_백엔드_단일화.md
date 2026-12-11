# MCP-2a 결과 — 계정 단위 단일 MCP 서버(`drawyourhtml`) 백엔드 전환

- **대상:** 브랜치 `step/MCP-2a` (base `main`), [MCP-2 구현명세](../명세/MCP-2_단일서버_전환_구현명세.md), [진행_MCP-2](../진행_MCP-2.md)
- **환경:** Windows 11, PowerShell, Docker `29.7.2` (`postgres:16-alpine` 임시 컨테이너), Gradle 9.3.0
- **수행:**
  - 시니어 구현(`2486a30`, `577fe7c`, `92d9455`): 명세 §2 Step a 범위(`backend/`) 구현 및 표적 31건·전체 88건 사전 검증 후 `step/MCP-2a` push
  - Gemini 주니어 4단계: `step/MCP-2a` 최신 head 기준 백엔드 전체 Gradle 회귀 재실행(`--rerun-tasks`), JUnit XML 집계, 정적 diff 검사, 결과·진행·인수인계 문서 정리 및 main 대상 PR·CI 마무리

## 1. 확인한 MCP-2a 변경 파일 (`main..step/MCP-2a`)

- **DB 마이그레이션·테이블:**
  - `backend/src/main/resources/db/migration/V10__single_mcp_server.sql` (신규 — `agent_publish_assets`/`agent_publish_jobs` 재정의, `scope='mcp_project'` 정리, `agent_connections`·`setup_tickets` 삭제, V4·V6·V7 무수정)
  - `backend/src/main/kotlin/dyh/db/Tables.kt` (`SetupTicketsTable`·`AgentConnectionsTable` 삭제)
- **인증·토큰·라우트·도구·서버:**
  - `backend/src/main/kotlin/dyh/auth/PatTokens.kt`, `backend/src/main/kotlin/dyh/auth/AuthPlugin.kt`, `backend/src/main/kotlin/dyh/user/UserService.kt` (`dyh_pat_` 단일화, `dyh_ppat_` 거절)
  - `backend/src/main/kotlin/dyh/mcp/TokenService.kt`, `backend/src/main/kotlin/dyh/routes/McpRoutes.kt` (T1~T3·`/mcp`·`/SKILL.md`만 유지, 티켓·프로젝트 연결 5개 경로 삭제)
  - `backend/src/main/kotlin/dyh/mcp/McpTools.kt`, `backend/src/main/kotlin/dyh/mcp/McpServer.kt` (9개 도구 단일 목록·런타임 필드 검사·단일 `INSTRUCTIONS`·`ttlMs` 전체 적용)
  - `backend/src/main/kotlin/dyh/workspace/WorkspaceModels.kt`, `backend/src/main/kotlin/dyh/workspace/WorkspaceService.kt` (연결 함수 삭제, `saveFrame` `strictReplay` 전환)
  - `backend/src/main/kotlin/dyh/mcp/publish/PublishQueue.kt`, `backend/src/main/kotlin/dyh/mcp/publish/PublishWriter.kt` (`(user_id, operation_id)` 키·`projectName` 트랜잭션 생성, PR #53 P2 리뷰 반영: `publish_design` 접수 시 `pg_advisory_xact_lock`으로 사용자 단위 직렬화)
  - `backend/src/main/resources/mcp/SKILL.md` (단일 서버 절차 교체)
- **테스트:**
  - `backend/src/test/kotlin/dyh/api/ErrorFormatTest.kt`, `backend/src/test/kotlin/dyh/mcp/McpApiTest.kt`, `backend/src/test/kotlin/dyh/mcp/TokenApiTest.kt`, `backend/src/test/kotlin/dyh/mcp/publish/PublishQueueTest.kt` (명세 §7.1 B1~B16 반영)
- **문서:**
  - `개발산출물/명세/MCP-2_단일서버_전환_구현명세.md`, `개발산출물/진행_MCP-2.md`, `개발산출물/인수인계_메모.md`, `개발산출물/결과/MCP-2a_백엔드_단일화.md` (신규)

## 2. 검증 명령과 실제 결과

### 2.1 백엔드 전체 Gradle 회귀 (`Set-Location backend; .\gradlew.bat test --no-daemon --rerun-tasks`)

- JUnit XML 16개 파일 **89/89 통과** (`failures=0`, `errors=0`, `skipped=0`).
- 명세 §7.1 B1~B16을 다루는 4개 스위트(`ErrorFormatTest` 5, `McpApiTest` 10, `PublishQueueTest` 9, `TokenApiTest` 8 = 32건)와 `ArchitectureGuardrailTest` 3건, `WorkspaceConcurrencyTest` 3건 등 전 스위트 통과.

```text
WorkspaceConcurrencyTest > documentReadDuringReplacement() PASSED

BUILD SUCCESSFUL in 58s
5 actionable tasks: 5 executed
files=16 tests=89 failures=0 errors=0 skipped=0
```

### 2.2 PR #53 리뷰 코멘트 처리 (`chatgpt-codex-connector` P2)

- **지적([discussion_r4884291252](https://github.com/choise-hun/drawyourhtml/pull/53#discussion_r4884291252)):** `PublishQueue.call()`에서 서로 다른 `operationId`로 `publish_design`을 동시 접수할 때 `READ COMMITTED` 격리 수준에서 활성 작업 수(`<= 2`) 제한이 뚫릴 수 있음.
- **재현(Red):** `PublishQueueTest`에 `B13 concurrent distinct publish_design calls enforce per-user active limit of 2` 추가 후 6개 동시 `Dispatchers.IO` 호출 실행 시 5개 통과로 실패 확인(`expected: <2> but was: <5>`).
- **수정(Green):** `PublishQueue.kt`의 `payload != null` 분기에서 `pg_advisory_xact_lock(hashtext('publish_admission'), hashtext(user.toString()))`로 사용자 단위 접수 직렬화(`PublishWriter`와 교착 없음). `PublishQueueTest` 9건 및 전체 89건 통과 확인.

### 2.3 정적 확인 (`git diff --check main..step/MCP-2a`)

- 출력 없음(공백·충돌 마커 없음, 통과).

## 3. 미실행 범위 및 제한

- **프런트엔드·Playwright E2E·Swift 런처 삭제·하네스·§8 grep 정리:** 후속 `MCP-2b` 범위이므로 이번 PR에서 건드리지 않았고 실행하지 않았다. (프런트는 아직 삭제된 티켓·연결 API를 호출하므로 `MCP-2b` 머지 전 운영 배포 금지)
- **대기능 적대적 리뷰(하네스 §5):** `MCP-2a`·`MCP-2b` 완료 후 `MCP-2` 관문에서 다른 회사 모델(Codex/GPT)이 수행한다.
