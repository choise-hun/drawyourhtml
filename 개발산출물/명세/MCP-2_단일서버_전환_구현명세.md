# MCP-2 구현 명세 — 계정 단위 단일 MCP 서버(`drawyourhtml`) 전환

> **원천:** 사용자 첨부 `mcp.md`(2026-12-11, "MCP 단일 서버 전환 명세 — 원인 분석·SKILL.md·UX 초안"). 원천 우선순위상 이 첨부가 기존 코드·`MCP-1_구현명세.md`·`F8_프로젝트_에이전트_계약.md`·F9 명세보다 우선한다.
> **이 문서의 역할:** 첨부를 저장소 실제 코드와 대조해 **틀린 근거·잘못된 로직을 교정(§1)**하고, 구현 가능한 세부 계약(§3~§8)과 Step 분할(§2)을 정한다. 첨부의 **절대 가드레일(이전 방식 회귀 금지)**은 이 문서에도 그대로 적용한다.

- **담당:** MCP-2a [시니어 직접 구현] — 판정 ①DB 마이그레이션 ②인증·계약 변경 ③동시성(게시 큐) 모두 "예". MCP-2b [주니어] — 화면·E2E·삭제·문서.
- **선행:** 없음(main `b950ca7` 기준). MCP-2b는 MCP-2a PR 머지 뒤 시작.
- **진행 파일:** `개발산출물/진행_MCP-2.md`(MCP-2a 첫 코드 전에 생성). `진행_MCP-1.md`는 MCP-2b PR에서 `완료/`로 옮기고 "MCP-2로 대체·폐기" 한 줄을 단다.
- **관문:** 대기능 경계 + 고위험 → MCP-2b 머지 전 다른 회사 모델(Codex/GPT) 적대적 리뷰(하네스 §5).

---

## 0. 전제 (직접 열어 확인한 것)

| P# | 전제 | 근거 file:line | 확인 |
| --- | --- | --- | --- |
| P1 | 첨부 §5 표의 파일 26개는 **모두 실재**한다(존재하지 않는 파일 인용 없음) | `ls` 대조 | 확인 |
| P2 | 계정 PAT 도구는 4개뿐: `list_projects`·`get_document`·`read_frame`·`update_frame`. `list_design_files`·`get_design_file`·`publish_design`·`get_publish_status`·`cancel_publish`는 **프로젝트 PAT 전용** | `backend/src/main/kotlin/dyh/mcp/McpTools.kt:81`, `:112`, `:178` | 확인 |
| P3 | 계정 `read_frame`/`update_frame`은 프로젝트 **대표 문서 하나**만 다루고 다른 파일은 `409 DOCUMENT_REPLACED`. 다중 파일 접근은 `documentAccess=true`일 때만 | `McpTools.kt:272-300`, `workspace/WorkspaceService.kt:637-640` | 확인 |
| P4 | 같은 `saveId` 재전송 시 본문 동일성 검사(`ReplayBody`)는 프로젝트 PAT에서만 수행 | `WorkspaceService.kt:698-735` | 확인 |
| P5 | 게시 큐 키는 `(connection_id, operation_id)`이고, 새 프로젝트 생성은 연결 `mode='new'`의 `proposed_project_name`으로만 일어난다 | `mcp/publish/PublishQueue.kt:125-209`, `mcp/publish/PublishWriter.kt:137-181`, `V7__agent_publish.sql` | 확인 |
| P6 | 계정 셋업 티켓(`dyh_tkt_`, `POST /api/v1/mcp/setup-tickets`·`/redeem`)과 테이블 `setup_tickets`(V4)가 별도로 존재한다 | `routes/McpRoutes.kt:119-156`, `mcp/TokenService.kt:104,199,253`, `V4__mcp.sql` | 확인 |
| P7 | `dyh_ppat_` 토큰은 `dyh_pat_`로 시작하지 않으므로, 프로젝트 PAT 허용을 지우면 `/mcp`에서 JWT 분기 → `patOnly` 401로 자연히 거절된다 | `auth/AuthPlugin.kt:62-70` | 확인 |
| P8 | 프런트 `MCP AI 설정`은 계정 메뉴에서 열리며 **기본 화면이 `ProjectMcpSettings`**, 계정 화면은 첫 실행 안내(`intro`)일 때만 바로 열린다 | `frontend/src/McpSettings.tsx:39-46`, `frontend/src/App.tsx:280,382-390,1810` | 확인 |
| P9 | 프런트에는 MCP 주소를 만드는 함수가 없고(티켓 응답 `mcpUrl` 사용), SKILL 주소는 `apiBase`에서 `/api/v1`를 뗀 출처로 만든다 | `App.tsx:125-128`, `cloud/api.ts:137` | 확인 |
| P10 | 첨부 §5 테스트 목록 밖에도 이전 방식 의존이 있다: `test/e2e/design-files-cloud.spec.js:310-313`, `test/e2e/support/run-f8-real-cloud.js:121-126`, `backend/src/test/kotlin/dyh/api/ErrorFormatTest.kt:151` | grep | 확인 |
| P11 | `H-ARCH-10`(조합 도구명 64자·스키마 호환)은 유지 대상이다. 별칭이 `drawyourhtml` 하나가 되면 최장 조합명은 `mcp__drawyourhtml__get_publish_status`(37자) | `.team_docs/하네스_엔지니어링_규칙.md:83` | 확인 |
| P12 | 열린 MCP PR·진행 중 주니어 PR 없음(`git status` clean, main `b950ca7`) | `git log -3` | 확인 |

## 1. 첨부 문서 교정 표 (환각·잘못된 로직)

| C# | 첨부의 내용 | 실제 / 문제 | 교정 |
| --- | --- | --- | --- |
| C1 | §3.2 Codex: `bearer_token_env_var = "DYH_MCP_TOKEN"` + `~/.zshrc`에 `export` 후 재실행 | **Codex 데스크톱 앱(GUI)은 셸 프로필을 읽지 않는다.** MCP-1이 Swift 런처까지 간 원인이 바로 이것이다(`MCP-1_구현명세.md:29` "터미널 export로 GUI 프로세스에 전달됐다고 판정하지 않는다"). 같은 실패를 되풀이한다 | Codex 공식 설정 키 `http_headers`(정적 헤더 맵)를 쓴다: `http_headers = { "Authorization" = "Bearer <TOKEN>" }`. 환경변수 방식은 제공하지 않는다(D5) |
| C2 | §3.2 탭에 `Gemini CLI` + `gemini mcp add …` | Gemini CLI 공식 문서에 "2026-06-18 Antigravity CLI로 대체" 표기. 레거시 도구를 대표 탭으로 둘 근거가 약하다 | 탭에서 뺀다. Antigravity 탭에 공식 CLI `agy mcp add` 1줄을 주고 JSON을 보조로 둔다(D6, 사용자 확인 U2) |
| C3 | §3.2 Antigravity와 Cursor가 **같은 JSON**(`"url"`) 공유 | Antigravity 공식 표준 키는 `serverUrl`(`url`도 허용, `httpUrl` 미지원). 경로 `~/.gemini/config/mcp_config.json`은 맞다. Cursor 키는 이번 조사에서 공식 문서 열람 실패 | 탭별 스니펫을 분리한다. Antigravity는 `serverUrl`. Cursor는 `url`+`headers`로 두되 **MCP-2b 첫 행동에서 공식 문서로 재확인**(§9 미확인 1) |
| C4 | §1.4 "`GET /mcp`·세션 삭제를 405로 막는 무상태 방식이 연결 불가의 원인" | MCP Streamable HTTP 규격은 SSE 스트림을 주지 않는 서버의 GET에 **405 응답을 허용**한다. 현행 판(2026-07-28)은 세션·GET 스트림 자체가 없는 무상태 코어다(`F6-2` 명세 P10). 원인 근거가 아니다 | 전송 계층(`McpServer.kt` 프로토콜 협상·405)은 **바꾸지 않는다.** 공식 SDK 이전도 범위 밖(D9) |
| C5 | §2 SKILL 초안이 `list_design_files({projectId})`·`get_design_file({projectId,…})`·`publish_design({projectName})`을 **이미 있는 것처럼** 기술 | 계정 PAT에는 이 도구들이 없고(P2), 프로젝트 도구에도 `projectId`·`projectName` 인자가 없다. `projectName`으로 새 프로젝트를 만드는 경로는 아예 없다(P5) | §3.3에 9개 도구의 입력 계약을 새로 정의하고, `projectName` 생성 의미(멱등·원자성)를 §3.4에 정한다 |
| C6 | §2 SKILL 초안 "`409 REVISION_CONFLICT`·`DOCUMENT_REPLACED`이면 다시 읽기" | 단일 도구에서 모든 파일을 `documentAccess=true`로 다루면 `DOCUMENT_REPLACED`는 발생하지 않는다(P3) | SKILL에서 `DOCUMENT_REPLACED`를 빼고 `404`(파일·프로젝트 없음)를 넣는다 |
| C7 | §5 "`setup-tickets` 라우트 → 정리"만 언급, 계정 티켓 `dyh_tkt_`·`setup_tickets` 테이블(V4)·`TokenService.issueTicket/redeem`은 표에 없음 | 금지 체크리스트에는 `dyh_tkt_`가 있는데 삭제 대상 목록에서 빠져 있다(P6) | 계정 티켓 경로·서비스·V4 테이블까지 삭제 대상에 넣는다(§2 표, §3.6) |
| C8 | §4 "4단계 · 테스트"를 별도 단계로 분리 | 테스트만 떼면 1~3단계가 깨진 테스트로 커밋된다(가짜 분할, 협업 §1.2 위반) | 테스트는 각 Step에 포함. 백엔드/프런트 2 Step으로 묶는다(§2) |
| C9 | §5 테스트 목록 | P10의 3개 파일 누락 | §2 파일 표에 추가 |
| C10 | §3.3 "10초 폴링 제거" | 제거는 맞지만, 그러면 등록 직후 상태 줄이 갱신되지 않는다 | 창 열림·토큰 생성/폐기 뒤·창 `focus` 복귀 때 T2를 다시 읽는다(요청 순번 가드, 불변식 2) (D8) |
| C11 | §3.2 MCP URL을 `<MCP_URL>`로 채운다고만 기술 | 지금 MCP 주소는 티켓 응답에서만 왔다(P9). 티켓을 없애면 출처가 없다 | 프런트 `mcpUrlOf()` = `skillUrlOf()`와 같은 출처 + `/mcp`. API 응답 필드 추가 없음(D7) |
| C12 | §3.3 `intro`(첫 실행 안내) 미언급 | 기존 첫 실행 안내는 셋업 프롬프트 복사 화면이라 그대로 두면 금지 항목(프롬프트 복사)이 남는다(P8) | 별도 안내 화면을 없애고, 첫 로그인 1회 자동 열기만 유지할지 사용자 확인(U1) |

## 2. Step 분할·파일 목록

| Step | 담당 | 범위 | 완료 기준 |
| --- | --- | --- | --- |
| **MCP-2a** 백엔드 단일화 | 시니어 직접 구현(핵심+표적 테스트+push) → 주니어 4단계(전체 회귀·PR·CI) | DB V10, 인증·토큰, `/mcp` 도구 9개, 게시 큐, 라우트 삭제, `SKILL.md` 교체, 백엔드 테스트 | §7 B1~B16 통과, `./gradlew test` 녹색 |
| **MCP-2b** 설정 창·정리 | 주니어 | `McpSettings` 재작성, 프로젝트 MCP UI·API 함수 삭제, E2E·가짜 서버, Swift 런처 삭제, 하네스·인수인계·MCP-1 문서 정리 | §7 E1~E11, `npm test`·`npm run test:e2e` 녹색, 4개 폭 스크린샷 검토, 로컬 앱 직접 조작 확인 |

| 경로 | Step | 신규/수정/삭제 | 하는 일 |
| --- | --- | --- | --- |
| `backend/src/main/resources/db/migration/V10__single_mcp_server.sql` | a | 신규 | §3.6 |
| `backend/src/main/kotlin/dyh/db/Tables.kt` | a | 수정 | `AgentConnectionsTable`·`SetupTicketsTable` 삭제 |
| `backend/src/main/kotlin/dyh/auth/PatTokens.kt` | a | 수정 | `PROJECT_PREFIX`·`PROJECT_SCOPE`·`generateProject`·`isWellFormedProject` 삭제 |
| `backend/src/main/kotlin/dyh/auth/AuthPlugin.kt` | a | 수정 | `acceptProjectPat`·`isProjectPat`·`projectTokenId` 삭제, PAT 판정은 `PatTokens.PREFIX` 하나 |
| `backend/src/main/kotlin/dyh/user/UserService.kt` | a | 수정 | `verifyPat(raw)` 단일화, 연결 테이블 조회 삭제 |
| `backend/src/main/kotlin/dyh/mcp/TokenService.kt` | a | 수정 | T1~T3(`create`·`list`·`revoke`)만 남기고 티켓·연결 함수·DTO 전부 삭제 |
| `backend/src/main/kotlin/dyh/routes/McpRoutes.kt` | a | 수정 | `/api/v1/mcp/tokens`·`POST /mcp`·`GET/DELETE /mcp`(405)·`GET /SKILL.md`만 남김 |
| `backend/src/main/kotlin/dyh/mcp/McpTools.kt` | a | 수정 | §3.3 단일 도구 목록, 분기 삭제 |
| `backend/src/main/kotlin/dyh/mcp/McpServer.kt` | a | 수정 | `INSTRUCTIONS` 하나(§3.5), `isProjectPat` 분기 3곳 삭제 |
| `backend/src/main/kotlin/dyh/workspace/WorkspaceService.kt` | a | 수정 | `projectConnection`·`projectConnectionContext` 삭제, `saveFrame(projectTokenId)` → `strictReplay: Boolean` |
| `backend/src/main/kotlin/dyh/workspace/WorkspaceModels.kt` | a | 수정 | 위 프로젝트 연결 전용 응답 DTO 삭제 |
| `backend/src/main/kotlin/dyh/mcp/publish/PublishQueue.kt`·`PublishWriter.kt`·`PublishWorker.kt` | a | 수정 | §3.4 사용자 키 큐 |
| `backend/src/main/resources/mcp/SKILL.md` | a | 교체 | §4 |
| `backend/src/test/kotlin/dyh/mcp/{McpApiTest,TokenApiTest,McpTestSupport}.kt`, `mcp/publish/PublishQueueTest.kt`, `api/ErrorFormatTest.kt` | a | 수정 | §7 B표 |
| `frontend/src/McpSettings.tsx` | b | 재작성 | §5 |
| `frontend/src/ProjectMcpSettings.tsx` | b | 삭제 | — |
| `frontend/src/cloud/api.ts` | b | 수정 | `createTicket`·`createProjectMcpTicket`·`getProjectMcpStatus`·`listProjectMcpConnections`와 `McpTicket`·`ProjectMcp*` 타입 삭제 |
| `frontend/src/App.tsx` | b | 수정 | `mcpUrlOf()` 추가, `intro` 처리(U1 결정대로) |
| `frontend/src/styles/app.css`(MCP 창 규칙) | b | 수정 | 안 쓰는 규칙 삭제, 탭·스니펫 스타일(토큰 안) |
| `test/e2e/mcp-settings.spec.js`, `test/e2e/layout/mcp-settings.spec.js`, `test/e2e/support/fake-cloud.js` | b | 재작성 | §7 E표, 가짜 서버의 티켓·연결 라우트 삭제(호출되면 404) |
| `test/e2e/design-files-cloud.spec.js:310`, `test/e2e/support/run-f8-real-cloud.js:121` | b | 수정 | 티켓 교환 대신 T1 토큰 + `publish_design({projectName})` |
| `scripts/codex-project-mcp.swift` | b | 삭제 | — |
| `.team_docs/하네스_엔지니어링_규칙.md` | b | 수정 | `H-ARCH-10` 별칭 문구를 `drawyourhtml` 하나로, `H-ARCH-11` 신설(§8) |
| `개발산출물/명세/MCP-1_구현명세.md`, `F8_프로젝트_에이전트_계약.md` | b | 수정 | 맨 위에 "폐기 — MCP-2로 대체" 한 줄만 추가(본문 유지) |
| `개발산출물/인수인계_메모.md`, `진행_MCP-1.md` → `완료/` | b | 수정·이동 | 진행 파일 목록 정합 |

## 3. 서버 계약

### 3.1 남는 HTTP 경로 (이 밖의 `/api/v1/mcp/*`는 라우트 미등록 → 404)

| 경로 | 인증 | 변화 |
| --- | --- | --- |
| `POST/GET /api/v1/mcp/tokens`, `DELETE /api/v1/mcp/tokens/{id}` | JWT 전용 | 없음(T1~T3, 활성 10개 `TOKEN_LIMIT` 유지) |
| `POST /mcp` | `dyh_pat_` 전용 | 단일 도구·지침 |
| `GET /mcp`, `DELETE /mcp` | `dyh_pat_` 전용 | 인증 후 405 유지(C4) |
| `GET /SKILL.md` | 없음 | 내용 교체 |

삭제: `POST /setup-tickets`, `POST /setup-tickets/redeem`, `POST /project-setup-tickets`, `GET /project-setup-tickets/{id}`, `GET /project-connections`.

### 3.2 인증

- `AuthContext`에서 `isProjectPat`·`projectTokenId` 삭제. `tokenId`는 유지.
- `UserService.verifyPat(raw)`: `isWellFormed` → `scope='mcp'`·미폐기·미만료 조회 → `last_used_at` 60초 갱신(기존 C12 그대로).
- 폐기·이전 형식(`dyh_ppat_…`) 토큰은 모두 `401`, 본문 공통 에러 규격(불변식 8).

### 3.3 MCP 도구 9개 (모든 PAT에 같은 목록)

공통: 모든 도구에 `additionalProperties:false` + 런타임 필드 검사(모르는 필드·필수 누락 → 도구 결과 `isError:true`, `400 INVALID_INPUT`, `detail.path`). 지금은 프로젝트 PAT만 하던 검사(`McpTools.kt:188-193`)를 전체로 넓힌다. 스키마는 `H-ARCH-10` 규칙(최상위 `oneOf`·`const`·무타입 `{}`·빈 `required` 금지)을 지킨다. 상호 배타 조건은 런타임 검사로만 한다. 소유자는 항상 PAT의 `userId`이며 타인·미존재 프로젝트는 같은 404(불변식 7).

| 도구 | 필수 | 선택 | 동작 |
| --- | --- | --- | --- |
| `list_projects` | — | — | 기존 그대로(`properties: {}`) |
| `get_document` | `projectId` | — | 기존 그대로. 설명에 "대표 문서만, 여러 파일은 `list_design_files`" 명시(D3) |
| `list_design_files` | `projectId` | `limit`(1~100, 기본 50), `cursor` | `ws.listDesignFiles(userId, projectId, …)` — 비멤버 404 |
| `get_design_file` | `projectId` | `documentId`, `fileKey` | 둘 중 **정확히 하나**(런타임), 아니면 `400 INVALID_INPUT path=documentId` |
| `read_frame` | `projectId`,`documentId`,`variantId`,`stateId` | — | `getDesignFile`로 프레임 메타, `getFrame(documentAccess=true)`. 응답 모양 기존 그대로 |
| `update_frame` | 위 4개 + `baseRevision`,`saveId`,`content` | — | `saveFrame(source=ai, documentAccess=true, strictReplay=true)`. 같은 `saveId`·다른 본문 → `409 REVISION_CONFLICT`(P4를 모든 AI 쓰기로 확대) |
| `publish_design` | `operationId`,`intent`,`html` | `projectId`,`projectName`,`expectedKind`,`viewportWidth`,`fileKey`,`title`,`documentId`,`baseDocumentRevision`,`frames` | §3.4 |
| `get_publish_status` | `operationId` | — | 이 사용자의 작업만 조회. 없으면 404 |
| `cancel_publish` | `operationId` | — | 같음 |

리소스: `dyh://rules/spec-v1`, `dyh://schema/scene-v1`, `dyh://schema/frame-content` 전부 + 템플릿 `dyh://projects/{projectId}/assets/{sha256}`(비멤버 → `ResourceNotFound`). 프롬프트 `make_spec_html`·`apply_my_edits` 모두 노출.

### 3.4 `publish_design` 대상 프로젝트·게시 큐

입력 검증(접수 시, 큐에 넣기 전):

| 조건 | 결과 |
| --- | --- |
| `projectId`와 `projectName` 둘 다 / 둘 다 없음 | `400 INVALID_INPUT path=projectId` |
| `projectName` + `intent=revise` | `400 INVALID_INPUT path=projectName` (새 프로젝트에는 고칠 파일이 없다) |
| `projectName` 길이 | 앞뒤 공백 제거 후 1~100자(`Requests.name` 규칙 재사용) |
| `projectId` 비멤버·미존재 | `404` |
| `projectId` viewer | `403 READ_ONLY` |
| 같은 사용자 활성 작업(`payload IS NOT NULL`) ≥ 2 | `429 RATE_LIMITED` |
| 같은 `operationId`·다른 요청 해시 | `409 OPERATION_CONFLICT` |
| 결과 보존 7일 경과 | `409 OPERATION_RESULT_EXPIRED` |

- 큐 키를 `(user_id, operation_id)`로 바꾼다. 다른 사용자가 같은 `operationId`를 써도 서로 보이지 않는다.
- **새 프로젝트 생성(`projectName`)은 작업자의 쓰기 트랜잭션 안에서** 한다: 사용자 행 `FOR NO KEY UPDATE`(기존 패턴, 프로젝트 수 한도 직렬화) → `createProjectLocked(user, ProjectCreateRequest(UUID.randomUUID(), projectName))` → 자산 복사 → `insertFile(…, SOURCE_AI)` → `finish`. 중간 실패면 전체 롤백되어 **빈 프로젝트가 남지 않는다.** 재시도(`attempt`)·같은 `operationId` 재호출은 저장된 결과를 돌려주므로 프로젝트는 정확히 1개 생긴다.
- 같은 이름의 프로젝트가 이미 있어도 새로 만든다(이름은 유일 키가 아님). 기존 프로젝트에 넣으려면 `list_projects`로 `projectId`를 쓰라고 SKILL에 적는다.
- `projectId` 경로는 지금처럼 `lockProject(pid)` → `requireWriter` 재확인(접수 뒤 권한 회수 대비).
- 외부 I/O(렌더)는 기존대로 DB 트랜잭션 밖(불변식 6). 결과 응답 모양(`projectId`·`documentId`·`revision`·`openUrl`·`warnings`)은 유지.

### 3.5 서버 지침(`initialize`의 `instructions`) — 하나로

> drawyourhtml 프로젝트의 시안을 읽고 고치고 게시하는 서버다. `list_projects` → `list_design_files` → `get_design_file` → `read_frame` 순으로 대상을 찾고, `read_frame.content`를 고쳐 `update_frame`으로 보낸다(baseRevision = 읽은 revision, saveId = 새 UUID). 409면 `read_frame`부터 다시, 400이면 `error.detail.path`를 고친다. 새 시안은 `publish_design`(기존 프로젝트 `projectId` 또는 새 프로젝트 `projectName`) 뒤 `get_publish_status`로 확인한다. 절차는 /SKILL.md.

`ttlMs` 캐시 힌트는 모든 PAT에 적용(`McpServer.kt:159` 분기 삭제).

### 3.6 DB 마이그레이션 `V10__single_mcp_server.sql`

V4·V6·V7 파일은 **수정하지 않는다**(Flyway 체크섬). 순서:

1. `DROP TABLE agent_publish_assets; DROP TABLE agent_publish_jobs;` — 진행 중이던 프로젝트 연결 게시 작업은 폐기(배포 공지 대상, §9).
2. `DELETE FROM personal_access_tokens WHERE scope = 'mcp_project';` — `agent_connections`는 FK `ON DELETE CASCADE`로 함께 지워진다.
3. `DROP TABLE agent_connections; DROP TABLE setup_tickets;`
4. `personal_access_tokens`: `scope` CHECK를 `('mcp')`로 되돌리고 `personal_access_tokens_user_id_id_key`(V6에서 FK용으로 추가) 삭제.
5. 새 `agent_publish_jobs`: V7 정의에서 `connection_id`를 빼고 `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `PRIMARY KEY (user_id, operation_id)`. 나머지 열·CHECK·인덱스(`agent_publish_pending`·`agent_publish_expiry`)는 V7과 같다. 사용자별 활성 수 조회용 `(user_id) WHERE payload IS NOT NULL` 인덱스 추가.
6. 새 `agent_publish_assets`: PK `(user_id, operation_id, attempt, sha256)`, FK `(user_id, operation_id) → agent_publish_jobs ON DELETE CASCADE`.
7. `frame_history.frame_meta`(V7)는 **지우지 않는다**(복원 기능이 쓴다).

계정 토큰(`scope='mcp'`)과 그 `last_used_at`은 그대로 남는다 → 이미 `drawyourhtml`로 등록한 클라이언트는 계속 동작한다.

## 4. `SKILL.md` 교체본 기준

첨부 §2 초안을 본문으로 쓰되 아래만 고친다.

1. "기존 프레임 읽기·수정" 5번: `409 REVISION_CONFLICT`이면 `read_frame`부터 다시, `404`면 `list_design_files`로 대상을 다시 확인(C6). `DOCUMENT_REPLACED` 문구 삭제.
2. "연결 확인"에 한 줄 추가: Antigravity IDE에서는 도구가 `<mcp_servers>`의 `Lazy:` 목록에만 보일 수 있으므로 `call_mcp_tool(ServerName="drawyourhtml", ToolName="list_projects", Arguments={})`로 호출한다(DEF-047 ②의 호출법 유지).
3. 게시 4번: "`projectName`은 `intent: "create"`일 때만. 같은 이름이 있어도 새 프로젝트가 생기므로 기존 프로젝트면 `projectId`를 쓴다."
4. 2026-12-29 사용자 요청 반영. 미등록·401이면 AI는 앱의 MCP AI 설정과 §5의 클라이언트별 편집 위치(내용 노출 없이 행 번호만 조회) 또는 새 터미널을 연다. 파일은 ⌘F/Ctrl+F로 Codex 표 이름 또는 JSON 서버 키를 찾아 본문으로 돌아가고, 명령 방식은 빈 프롬프트에 포커스를 둔다. 안전하게 제어하지 못한 단계는 명시한다. 사용자가 발급·복사·입력·저장·명령 실행을 마치고 클라이언트를 재시작한 뒤 네이티브 `list_projects({})`로 확인한다. AI의 토큰 열람·설정 변경은 금지한다.
5. B15는 Codex·Cursor·Antigravity 설정 파일명을 §4-4에 따른 클라이언트 표에서만 한 번씩 허용한다. Claude Code는 터미널 방식을 쓴다. 이전 일괄 등록 안내와 직접 편집 명령을 금지한다. 금지 문자열 가드(B15): `dyh_tkt_`, `dyh_ptkt_`, `dyh_ppat_`, `redeem`, `setup-tickets`, `curl`, `dyh-<`가 본문에 없어야 한다. (가드레일 문장 "`curl`·PowerShell로 우회하지 않는다"는 남겨야 하므로 `curl` 검사는 "명령 블록 안"으로 한정.)

## 5. 화면 계약 — `MCP AI 설정` 창

첨부 §3을 확정 시안으로 따른다(사용자 첨부 초안 = 최상위 원천, 별도 HTML 시안 불필요). 첨부가 말하지 않는 빈칸만 아래에 정한다.

| 영역 | 내용 | 상태 |
| --- | --- | --- |
| 진입 | 계정 메뉴 `MCP AI 설정` → 이 창 하나. 프로젝트 선택 단계 없음 | 확정(첨부) |
| 헤더 | `MCP AI 설정` 제목 + 닫기 아이콘. 아래 상태 한 줄 + `SKILL.md 보기` 링크(새 탭) | 확정(첨부) |
| 상태 줄 | 가장 최근 `lastUsedAt` 토큰이 있으면 `연결됨 · <이름> (<상대 시각>)`, 토큰은 있으나 모두 미사용이면 `토큰 발급됨 · 클라이언트에서 첫 호출 대기 중`, 토큰 0개면 `연결된 AI 클라이언트가 없어요` | 확정(첨부) |
| 상태 갱신 | 창 열림·토큰 생성/폐기 직후·창(`window`) `focus` 복귀 때 T2 재조회. 주기 폴링 없음. 요청 순번 가드로 늦은 응답 버림 | 기본값(AI) — C10 |
| 1단계 발급 전 | 이름 입력(1~60자, 앞뒤 공백 제거) + `토큰 만들기`. 처리 중 버튼 비활성(연타 방지). `TOKEN_LIMIT`이면 기존 문구 재사용 | 확정(첨부) |
| 1단계 발급 직후 | 경고 배너(첨부 문구) → 클라이언트 탭 → 스니펫 + `복사` → 검증 안내 1줄 → `토큰만 따로 복사` | 확정(첨부) |
| 클라이언트 탭 | `Claude Code` · `Codex` · `Antigravity` · `Cursor` (U2 결정 전 기본). 390px에서 탭 줄이 넘치면 전역 가로 레일 규칙(기본 스크롤바 숨김 + 좌우 원형 버튼) | 기본값(AI) |
| 스니펫 | §5.1 | 교정(C1~C3) |
| 복사 실패 | 읽기 전용 `textarea`에 같은 내용 + 전체 선택 | 확정(첨부) |
| 원문 수명 | 토큰 원문은 컴포넌트 상태에만, 창 닫힘(언마운트) 시 소멸. 재오픈 시 발급 전 폼 | 확정(첨부) |
| 2단계 목록 | 이름·`dyh_pat_<힌트>…`·생성 시각·마지막 사용 시각(없으면 `아직 사용 안 함`)·`폐기`. 0개면 목록 영역에 `발급한 토큰이 없어요` | 빈 상태 문구 기본값(AI) |
| 폐기 | 확인 다이얼로그(`<이름> 토큰을 폐기할까요? 이 토큰으로 등록한 AI는 바로 연결이 끊겨요.` / `취소`·`폐기`) → T3 → 목록 재조회 | 문구 기본값(AI) |
| 오류 | 목록 실패: 목록 자리에 오류 문구 + `다시 시도`. 네트워크·401 문구는 기존 `failText` 재사용 | 기본값(AI) |
| 비로그인 | `api=null`이면 `로그인하면 AI 클라이언트를 연결할 수 있어요` + 닫기 | 기본값(AI) |
| 접근성 | 포커스 트랩(Esc 닫기, Tab 순환), 열릴 때 제목 포커스, 닫힐 때 계정 아바타로 복귀(기존 유지). 탭은 `role="tablist"` + 화살표 키(WAI-ARIA APG Tabs) | 기본값(AI) |
| 첫 실행 | U1 결정대로 | **결정 전** |

### 5.1 클라이언트별 스니펫 (`<MCP_URL>` = `mcpUrlOf()`, `<TOKEN>` = 방금 발급한 원문)

- **Claude Code** — 터미널 1줄: `claude mcp add --transport http --scope user drawyourhtml <MCP_URL> --header "Authorization: Bearer <TOKEN>"` (공식 문서: `--transport http <name> <url>`, `--header`, `--scope user`). URL은 따옴표 없이 둔다(셸 차이 회피, URL에 특수문자 없음).
- **Codex** — `~/.codex/config.toml`에 추가(앱·CLI 공통, 재실행 필요):
  ```toml
  [mcp_servers.drawyourhtml]
  url = "<MCP_URL>"
  http_headers = { "Authorization" = "Bearer <TOKEN>" }
  ```
  `codex mcp add`에는 정적 헤더 플래그가 없으므로(공식 문서) 1줄 명령은 주지 않는다. 같은 이름 표가 이미 있으면 그 표를 교체하라고 한 줄 안내.
- **Antigravity** — 터미널 1줄: `agy mcp add --type http -H "Authorization: Bearer <TOKEN>" drawyourhtml <MCP_URL>`. 보조로 `~/.gemini/config/mcp_config.json`의 `mcpServers`에 `"drawyourhtml": { "serverUrl": "<MCP_URL>", "headers": { "Authorization": "Bearer <TOKEN>" } }`.
- **Cursor** — 사용자 MCP JSON(`~/.cursor/mcp.json`)의 `mcpServers`에 `"drawyourhtml": { "url": "<MCP_URL>", "headers": { "Authorization": "Bearer <TOKEN>" } }` — **경로·키 공식 문서 재확인 후 확정**(§9 미확인 1).
- 서버 별칭은 모든 탭에서 `drawyourhtml` 고정(H-ARCH-10).

## 6. 처리 순서 (핵심 흐름 의사코드)

```text
publish_design 접수(PublishQueue.call, 트랜잭션 1개)
  validate(args)                      # §3.4 표, 실패 = 400
  hash = sha256(normalize(args))
  if projectId: lockProject(pid); requireWriter(pid,user)
  row = SELECT … FROM agent_publish_jobs WHERE user_id=? AND operation_id=? FOR UPDATE
  if row: 만료→409 / 해시 불일치→409 / cancel이면 취소 처리 / 아니면 저장 결과 반환
  if tool != publish_design: 404
  if 활성 작업 수(user) >= 2: 429
  INSERT (user_id, operation_id, …, state='queued')

작업자 쓰기(PublishWriter.write, 렌더 뒤 트랜잭션 1개)
  if payload.projectId: lockProject(pid); requireWriter(pid,user)   # 권한 회수 시 404/403로 failed
  else: SELECT users FOR NO KEY UPDATE; pid = createProjectLocked(user, newUUID, payload.projectName)
  lockLease(job)                       # 리스 만료·취소 시 false → 롤백
  자산 복사 → insertFile/revise(SOURCE_AI) → finish(succeeded, pid, …)
  # 어느 단계든 예외 → 롤백(새 프로젝트 포함) → 기존 재시도 규칙
```

## 7. 테스트 표

### 7.1 백엔드 (MCP-2a, `cd backend && ./gradlew test --no-daemon`)

| # | 준비 | 실행 | 기대 | 잡을 버그 |
| --- | --- | --- | --- | --- |
| B1 | 계정 PAT | `tools/list` | 정확히 9개, 이름 순서 고정, `mcp__drawyourhtml__<도구>` ≤ 64자, H-ARCH-10 재귀 스키마 가드 통과 | 도구 누락·분기 잔존 |
| B2 | `dyh_ppat_`+43자 형식 문자열 | `POST /mcp` | 401 공통 에러 | 프로젝트 PAT 허용 잔존 |
| B3 | JWT | 삭제한 5개 경로 호출 | 404 | 라우트 잔존 |
| B4 | V9 상태에 계정 토큰·프로젝트 토큰·연결·게시 작업 행 삽입 | V10 적용 | 계정 토큰·`last_used_at` 유지, 프로젝트 토큰·연결·티켓 0행, `scope='mcp_project'` INSERT 거절 | 마이그레이션 손실·잔존 |
| B5 | 파일 2개 프로젝트(대표 아님 파일 포함) | `read_frame`·`update_frame`(비대표 파일) | 성공, `DOCUMENT_REPLACED` 없음 | 다중 파일 미지원 |
| B6 | 사용자 A 프로젝트 | 사용자 B PAT로 9개 도구 각각 | 미존재 id와 같은 404 | 소유권 누수(불변식 7) |
| B7 | 계정 PAT | 같은 `saveId`, 다른 본문 재전송 | 409 | 재생 검사 축소 |
| B8 | — | `publish_design` `projectName` create → 완료 대기 | `succeeded`, 프로젝트 1개·파일 1개, 응답 `projectId`로 `get_design_file` 성공 | 생성 경로 부재 |
| B9 | B8 직후 | 같은 `operationId` 같은 본문 / 다른 본문 | 같은 결과 / `OPERATION_CONFLICT`, 프로젝트 수 변화 없음 | 중복 생성 |
| B10 | — | `projectId`+`projectName`, 둘 다 없음, `projectName`+revise | 각각 400 + `detail.path` | 검증 누락 |
| B11 | viewer 멤버 | `publish_design(projectId)` | 403 `READ_ONLY` | 권한 |
| B12 | 사용자 A 작업 | 사용자 B가 같은 `operationId`로 `get_publish_status` | 404 | 큐 키 혼선 |
| B13 | 활성 작업 2개 | 3번째 접수 | 429 | 사용자 단위 한도 |
| B14 | `projectName` 작업, `insertFile` 직전 예외 주입 | 작업자 1회 실행 → 재시도 | 실패 시 프로젝트 0개, 재시도 성공 시 정확히 1개 | 빈 프로젝트 잔존 |
| B15 | — | `GET /SKILL.md` | 200, §4-5 금지 문자열 0건, `{{BASE_URL}}` 치환됨 | 이전 절차 회귀 |
| B16 | 토큰 폐기 | `POST /mcp` | 401 | 폐기 미반영 |

### 7.2 프런트 (MCP-2b, `npm test`, `npm run test:e2e`)

| # | 실행 | 기대 | 잡을 버그 |
| --- | --- | --- | --- |
| E1 | 계정 메뉴 → MCP AI 설정 | 프로젝트 선택 화면 없이 단일 창, 토큰 수·사용 여부별 상태 줄 3종 | 분기 잔존 |
| E2 | 토큰 만들기 → 탭 4개 각각 | 스니펫에 `<MCP_URL>`·원문 포함, §5.1 문법과 문자 단위 일치, 별칭 `drawyourhtml` | 스니펫 오타·C1~C3 회귀 |
| E3 | 클립보드 거부 | 읽기 전용 `textarea` 표시·내용 동일 | 폴백 |
| E4 | 발급 → 닫기 → 다시 열기 | DOM 어디에도 원문 없음, 발급 전 폼 | 원문 잔존 |
| E5 | 가짜 서버 `TOKEN_LIMIT` | 제한 문구 | — |
| E6 | 폐기 → 취소 / 폐기 → 확인 | 목록 유지 / 항목 제거·상태 줄 갱신 | — |
| E7 | T2 응답 붙잡기 → 창 닫기 → 응답 풀기 | 오류·상태 변화 없음 | 늦은 응답 덮어쓰기(불변식 2) |
| E8 | 생성 응답 붙잡은 채 버튼 연타 | T1 호출 1회 | 중복 발급 |
| E9 | 전체 시나리오 동안 요청 기록 | 삭제된 엔드포인트 호출 0회 | 죽은 호출 |
| E10 | `layout/mcp-settings.spec.js` 390·768·1150·1280px, 발급 전·발급 후·목록 0/10개 | G0~G8 통과, 가로 스크롤바 없음, 스크린샷 Q 검토 | 정렬·넘침 |
| E11 | 첫 로그인(U1) | U1 결정대로 | — |

로컬 확인(전역 규칙): MCP-2b 담당이 도커/dev 서버로 실제 앱을 열어 발급→복사→폐기를 직접 조작하고 스크린샷을 결과 파일에 남긴다. 실제 AI 클라이언트 1종(Claude Code)으로 `list_projects` 호출까지는 **운영 확인**으로 분리해 기록한다(PR/CI 통과로 대체하지 않음).

## 8. 체크리스트·하네스

- [ ] 이전 방식 식별자 0건 — `git grep -nE "dyh_ppat_|dyh_ptkt_|dyh_tkt_|project-setup-tickets|project-connections|setup-tickets|AgentConnections|isProjectPat|ProjectMcpSettings|codex-project-mcp" -- . ':!backend/src/main/resources/db/migration/V4__mcp.sql' ':!backend/src/main/resources/db/migration/V6__agent_connections.sql' ':!backend/src/main/resources/db/migration/V7__agent_publish.sql' ':!backend/src/main/resources/db/migration/V10__single_mcp_server.sql' ':!backend/src/test/kotlin/dyh/mcp/TokenApiTest.kt' ':!backend/src/test/kotlin/dyh/mcp/McpApiTest.kt' ':!개발산출물' ':!.team_docs'` — 기대: 출력 없음. 두 테스트 파일은 이력 픽스처와 삭제 여부 단언에서 해당 식별자를 의도적으로 사용한다.
- [ ] 백엔드 — `cd backend && ./gradlew test --no-daemon` — 기대 `BUILD SUCCESSFUL`
- [ ] 프런트 — `npm test`, `npm run test:e2e` — 기대 실패 0
- [ ] `H-ARCH-10` 문구: 별칭 `drawyourhtml` 하나로 수정
- [ ] `H-ARCH-11` 신설: "MCP 연결은 계정 PAT + 단일 별칭 `drawyourhtml`만. 프로젝트별 별칭·셋업 티켓·AI의 사용자 홈 설정 편집 안내·GUI 환경변수 주입을 다시 만들지 않는다" — 근거 테스트 B2·B3·B15·E9·위 grep

## 9. 미확인·운영 주의

1. **Cursor 공식 문서 미열람**(조사 시 문서 주소가 다른 호스트로 넘어감). MCP-2b 첫 행동에서 전역 설정 경로와 원격 서버 키(`url`·`headers`)를 공식 문서로 확인하고 결과 파일에 출처를 적는다. 확인 못 하면 Cursor 탭을 빼고 사용자에게 묻는다.
2. Claude Code `--header`와 `--scope user` 조합 예시는 공식 문서에 각각만 있다 → MCP-2b 로컬 확인에서 실제 1회 등록해 본다.
3. 배포는 **MCP-2a·2b 모두 머지 뒤 백엔드·Hosting 동시 배포**. 배포 공지: 프로젝트별로 등록한 `dyh-xxxxxxxx` 서버는 동작하지 않으니 클라이언트 설정에서 지우고 새 창에서 다시 등록, 진행 중이던 프로젝트 연결 게시 작업은 사라짐. 계정 `drawyourhtml` 등록은 그대로 동작.
4. MCP 표준 OAuth(첨부 §1.1의 Tavily 방식)는 이번 범위 밖. 필요하면 `계획/상용_서비스_계획.md` 대기 목록에 별도 ID로 올린다.

## 10. 사용자 결정 필요

| U# | 질문 | 추천 | 차선 |
| --- | --- | --- | --- |
| U1 | 첫 실행 안내(로그인 후 토큰 0개면 1회 자동으로 뜨는 창)를 어떻게 할까 | 별도 안내 화면은 없애고, 첫 로그인 1회 **같은 `MCP AI 설정` 창을 자동으로 연다**(기존 `dyh:mcpIntro:` 플래그 재사용) | 자동 열기도 없앤다(계정 메뉴로만 진입) |
| U2 | 클라이언트 탭에서 `Gemini CLI`를 뺄까 (공식 문서상 Antigravity CLI로 대체됨) | 뺀다 — `Claude Code`·`Codex`·`Antigravity`·`Cursor` 4개 | 레거시로 5번째 탭에 남긴다(`gemini mcp add --transport http -s user -H … drawyourhtml <URL>`) |

사용자 입력 (2026-12-11) : U1, U2 둘 다 추천안으로 결정 완료.

## 11. 금지 사항

- 첨부 가드레일 4개 항목 전부(프로젝트 별칭, 티켓·교환 프롬프트, AI의 사용자 홈 설정 편집 유도, 키체인 런처·환경변수 주입).
- V4·V6·V7 마이그레이션 파일 수정(새 V10만).
- 기존 테스트 통과를 위해 이전 방식 코드를 되살리는 것 — 테스트를 이 명세 계약으로 고친다.
- 단언 약화(`testing-security.md`): 지운 경로는 "404"를, 스니펫은 문자 단위 일치를 단언한다.
- `McpServer.kt` 전송 계층·프로토콜 협상 변경, 공식 SDK 도입(범위 밖, C4).
- 토큰 원문을 로그·스냅샷·스크린샷·결과 파일에 남기는 것(E2E 스크린샷은 가짜 토큰만).
