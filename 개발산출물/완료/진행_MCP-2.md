# 진행 — MCP-2 계정 단위 단일 MCP 서버(`drawyourhtml`) 전환

> 새 세션은 **이 파일 하나 + §3 표의 입력 파일**만 읽고 이어 간다.
> 완료(2026-12-14, PR #53·#54·#55 머지, 운영 배포·화면 검증·Antigravity `list_projects` 실제 호출 완료).

- **계획 ID:** MCP-2 (MCP-1·F9 프로젝트 연결 방식 대체)
- **근거:** 사용자 첨부 `mcp.md`(2026-12-11) → 교정·계약 [MCP-2 구현명세](../명세/MCP-2_단일서버_전환_구현명세.md)
- **승인 범위:** 명세 §10 U1·U2 추천안 확정(2026-12-11). MCP-2a 구현·커밋·작업 브랜치 push 승인. 범위 밖: 운영 배포(§9-3 — 2a·2b 모두 머지 뒤 백엔드·Hosting 동시 배포), MCP 표준 OAuth(§9-4)
- **담당·충돌 파일:** MCP-2a [시니어 직접 구현] = 백엔드만(`backend/`). MCP-2b [주니어] = 프런트·E2E·Swift 삭제·하네스·문서. 열린 주니어 PR 없음(시작 시 확인)

## 1. 공식 문서·전제 확인

| 항목 | 확인 결과 | 근거 | 날짜 |
| --- | --- | --- | --- |
| V10 FK 의존 순서 | `agent_publish_assets` → `agent_publish_jobs`(FK→`agent_connections(id,user_id)`) → `agent_connections`(FK→`personal_access_tokens(user_id,id)`) → 고유 제약 `personal_access_tokens_user_id_id_key`. `setup_tickets`는 다른 표가 참조하지 않는다(`connection_id`는 FK 아님). V8·V9는 이 표들을 참조하지 않는다 | `V6__agent_connections.sql`, `V7__agent_publish.sql`, B4 테스트(V9 데이터 → V10 적용) | 2026-12-11 |
| PublishWorker의 connection 필드 사용 전수 | `PublishWorker.kt`는 직접 쓰지 않는다(`job.operation` 컨테이너 라벨·`payload`·`attempt`만). 의존은 `PublishQueue.kt`(`OWNED`·`call`·`acquire`·`active`·`finish`)와 `PublishWriter.kt`(자산 삽입·`lockLease`·`setRemainingTimeout`·`write`의 연결 조회/귀속·자산 복사)에 있었고 모두 `(user_id, operation_id)`로 바꿨다 | `git grep connection -- backend/src/main` 0건(V4·V6·V7 제외) | 2026-12-11 |
| Cursor 공식 문서(§9 미확인 1) | 전역 설정 경로 `~/.cursor/mcp.json`(Windows `%USERPROFILE%\.cursor\mcp.json`), 원격 HTTP/SSE 서버는 `mcpServers.<name>` 아래 `url`·`headers` 키 사용 | [Cursor 공식 안내](https://cursor.com/guides/coding-agent-mcp)에서 독립 재확인 | 2026-12-11 |

## 2. 범위와 결정

| ID | 결정 | 이유 | 상태 |
| --- | --- | --- | --- |
| D-a1 | 진행 중 게시 작업의 토큰 폐기 경합(이전 `revoke` 경합 테스트)은 없앤다. 작업은 토큰이 아니라 사용자 소유이고, 인증은 `/mcp` 요청 시점에 끝난다 | 명세 §3.4 큐 키 `(user_id, operation_id)` | 확정(명세 계약에서 도출) |
| D-a2 | `update_frame` 도중 토큰 폐기 재확인(이전 `saveFrame` 안 연결 재잠금)은 없앤다. 폐기는 다음 요청부터 401(B16) | 명세 §3.2·§3.3 | 확정 |
| D-a3 | `get_publish_status`·`cancel_publish`에서 없는 작업은 `404 NOT_FOUND`(이전 `PROJECT_NOT_FOUND` 문구 아님) | 명세 §3.3 "없으면 404" | 기본값(AI) |
| D-a4 | 명세 §8 grep은 MCP-2b에서 **테스트 가드 파일 제외**를 더해야 비어진다: `backend/src/test/kotlin/dyh/mcp/TokenApiTest.kt`(B2·B3·V6 이력 픽스처)·`McpApiTest.kt`(B15 금지 문자열 목록)는 지운 식별자를 단언하려고 일부러 쓴다 | 단언 약화 금지(§11) | MCP-2b에서 명세 §8 명령 보정 |

## 3. 단계 표

| step | 내용 | 담당 | 입력 파일 | 결과 파일 | 완료 기준 | 권장 effort / 모델 | 상태 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MCP-2a | 백엔드 단일화(V10, 인증, 도구 9개, 사용자 키 게시 큐, 라우트 삭제, SKILL.md) | 시니어 직접 구현 → 주니어 4단계(전체 회귀·PR·CI·결과 파일) | 명세 §0~§4·§6·§7.1·§11 | `개발산출물/결과/MCP-2a_백엔드_단일화.md`(주니어 4단계가 작성) | §7.1 B1~B16, `./gradlew test` 녹색, PR CI 통과 | 높음 / Claude(구현), Gemini(4단계) | 완료(머지 — PR #53) |
| MCP-2b | 설정 창 재작성·프로젝트 MCP UI/API 삭제·E2E·Swift 삭제·하네스·문서 | 주니어 | 명세 §2·§5·§7.2·§8·§9·이 파일 D-a4 | `개발산출물/결과/MCP-2b_설정창_정리.md` | §7.2 E1~E11, `npm test`·`npm run test:e2e` 녹색, 4개 폭 스크린샷, 로컬 앱 조작 확인 | 중간 / Gemini(4단계) | 완료(PR #54 머지 `e4cc0b0`) |
| MCP-2 관문 | 대기능 적대적 리뷰(하네스 §5) | 다른 회사 모델(Codex/GPT) | 2a·2b PR | [MCP-2 관문 결과](../결과/MCP-2_관문.md) | S1 0건·S2 처리 | 높음 / Codex | 완료 — PR #55 머지·운영 배포·화면 검증·Antigravity(Gemini) `list_projects` 실제 호출 확인 완료 |

## 4. 실행·검증 기록

### 4.1 MCP-2a 시니어 구현 (2026-12-11 / win / Claude Opus 5.5)

- 한 일: 명세 §2 표의 Step a 파일만 수정. `V10__single_mcp_server.sql` 신규(V4·V6·V7 무수정). `Tables.kt`에서 `SetupTicketsTable`·`AgentConnectionsTable` 삭제. `PatTokens`·`AuthPlugin`·`UserService`는 `dyh_pat_` 하나로 단일화(`dyh_ppat_`는 `/mcp`에서 JWT 분기 → 401). `TokenService`는 T1~T3만. `McpRoutes`는 `tokens`·`POST /mcp`·`GET/DELETE /mcp`(405)·`GET /SKILL.md`만. `McpTools`는 9개 도구 단일 목록 + 모든 도구 런타임 필드 검사, `read_frame`·`update_frame`은 `documentAccess=true`, `update_frame`은 `strictReplay=true`. `McpServer`는 지침 하나·`ttlMs` 전체 적용·프롬프트 전체 노출. `WorkspaceService`에서 연결 함수 삭제, `saveFrame(projectTokenId)` → `strictReplay`. 게시 큐는 `(user_id, operation_id)` 키, `projectId`/`projectName` 정확히 하나, 새 프로젝트는 작업자 쓰기 트랜잭션 안에서 생성. `SKILL.md`는 첨부 §2 초안 + 명세 §4 교정(초안의 설정 파일 경로 2개는 B15 금지 문자열이라 경로 없이 표현).
- 표적 테스트(`cd backend && ./gradlew test --no-daemon --tests 'dyh.mcp.TokenApiTest' --tests 'dyh.mcp.publish.PublishQueueTest' --tests 'dyh.mcp.McpApiTest' --tests 'dyh.api.ErrorFormatTest'`): 31건 통과 `BUILD SUCCESSFUL`. 포함 — B1(DEF-045 테스트), B2·B16, B3, B4, B5·B6·B7, B8·B9, B10·B12, B11, B13, B14, B15(A10).
- 전체 백엔드 회귀(시니어가 push 전 1회 실행): `cd backend && ./gradlew test --no-daemon` → `BUILD SUCCESSFUL`, 테스트 결과 XML 합계 88건·실패 0. 주니어 4단계는 최신 head에서 다시 돌리고 CI로 확인한다.
- 미실행: 프런트·E2E(MCP-2b 범위 — 프런트는 아직 삭제된 티켓·연결 API를 부르므로 2b 머지 전 배포 금지), PR·CI(주니어 4단계).

### 4.2 MCP-2a 주니어 4단계 최종 검증 (2026-12-11 / win / Gemini)

- 전체 백엔드 회귀 재실행(`Set-Location backend; .\gradlew.bat test --no-daemon --rerun-tasks`): `BUILD SUCCESSFUL in 58s`, JUnit XML 16개 파일 `89/89` 통과(`failures=0`, `errors=0`, `skipped=0`).
- PR #53 리뷰 코멘트(`chatgpt-codex-connector` P2 — `PublishQueue.call()` 동시 접수 한도 레이스) 처리: `PublishQueueTest` 동시성 회귀 테스트 추가(Red: 6건 중 5건 통과) → `PublishQueue.kt`에 `pg_advisory_xact_lock(hashtext('publish_admission'), hashtext(user.toString()))` 적용 → Green 및 전체 89/89 재검증 통과.
- 정적 확인(`git diff --check`): 통과(공백·충돌 마커 없음).
- 결과 파일 작성: [MCP-2a 결과](../결과/MCP-2a_백엔드_단일화.md).
- 미실행: 프런트·E2E·Swift·하네스(`MCP-2b` 범위), `MCP-2` 관문 적대적 리뷰.

### 4.3 MCP-2b 주니어 구현·검증 (2026-12-11 / win / Gemini)

- 한 일: `McpSettings.tsx` 단일 서버 설정 창 재작성(§5·§5.1, U1·U2 추천안 반영), `ProjectMcpSettings.tsx`·`scripts/codex-project-mcp.swift` 삭제, `cloud/api.ts` 티켓·연결 API/타입 삭제, `App.tsx` `mcpUrlOf()` 추가 및 첫 로그인 자동 열기 단일 창 통합, `app.css` 정리, `fake-cloud.js`·`mcp-settings.spec.js`·`layout/mcp-settings.spec.js`·`design-files-cloud.spec.js`·`run-f8-real-cloud.js` 갱신, `H-ARCH-10` 갱신·`H-ARCH-11` 신설, `MCP-1`·`F8` 계약 폐기 표기 및 `진행_MCP-1.md` → `완료/` 이동.
- 검증: `npm run build` 통과, `npm test` 59/59 통과, `LAYOUT_SHOTS=1` MCP E2E·레이아웃 15/15 통과 및 4개 폭(390·768·1150·1280px) 스크린샷 Q 검토 완료, 전체 `npm run test:e2e` 191/191 통과, §8 + D-a4 grep 0건 확인.
- 결과 파일 작성: [MCP-2b 결과](../결과/MCP-2b_설정창_정리.md).
- 미실행: 실제 AI 클라이언트(Claude Code 등) 운영 확인(2b 머지·배포 뒤), `MCP-2` 관문 적대적 리뷰.

### 4.4 MCP-2b 시니어 3단계 독립 검증 (2026-12-11 / Windows / Codex)

- PR #53 머지 `b60cba5` 포함, PR #54와 로컬 `step/MCP-2b` head `a39e0a7` 일치, 착수 시 추적 변경 0건. 이후 수정 파일 및 Red/Green·변이 증거는 [MCP-2b 결과 §6](../결과/MCP-2b_설정창_정리.md#6-시니어-3단계-독립-검증-2026-12-11--windows--codex)에 기록했다.
- DEF-048~050은 설정 창 포커스·레일·복사 및 T2 취소 수정으로 표적 검증 완료(18/18). DEF-051은 F9 취소 후 미생성 단언을 새 계약으로 복구했고 실서버 실행은 대기한다. DEF-052는 인수인계 문구를 수정했다. `npx tsc --noEmit`과 Legacy 식별자 범위 grep 확인. Claude Code 2.1.335 격리 설정 등록 성공. 전체 프런트 회귀, 실제 운영 호출 및 대기능 관문은 이 기록의 검증 범위 밖이다.
- **Git 범위:** 사용자 3단계 지시에 따라 로컬 수정·표적 테스트·검증 및 인계 기록까지 수행했다. 추적 변경은 미커밋 상태이며 기존 PR #54의 반복 회귀·커밋·push·갱신·최신 CI 대기는 주니어 4단계 담당이다. 머지·배포는 제외한다.

### 4.5 MCP-2b 주니어 4단계 최종 검증 (2026-12-11 / win / Gemini)

- **시니어 수정 검토:** `McpSettings.tsx`·`app.css`·`mcp-settings.spec.js`·`design-files-cloud.spec.js` diff 검토 및 `git diff --check` 통과.
- **최종 검증:** `npm run build` 통과, `npm test` 59/59 통과, MCP E2E·레이아웃 18/18 통과 및 4폭(390·768·1150·1280px) 스크린샷 직접 확인, 전체 `npm run test:e2e` 194/194 통과, §8 + D-a4 grep 0건 확인.
- **미실행·대기:** F9 실서버 테스트(`DYH_F9_PUBLISH` 미설정으로 조건부 미실행), 실제 AI 클라이언트 운영 호출·동시 배포(2b 머지 뒤), `MCP-2` 대기능 관문 적대적 리뷰(대기).
- **결과 파일:** [MCP-2b 결과 §7](../결과/MCP-2b_설정창_정리.md#7-주니어-4단계-최종-검증마무리-2026-12-11--windows--gemini).

### 4.6 MCP-2 대기능 관문 (2026-12-14 10:09~10:13 KST / Windows / Codex)

- PR #53 `b60cba5` 및 #54 `e4cc0b0` 머지 확인. `git checkout main` 뒤 `git pull --ff-only`, `HEAD...origin/main` 0/0.
- `gradlew.bat test --no-daemon --rerun-tasks` 89/89, `npm test` 59/59, `npm run build` 통과. `npm run test:e2e` 첫 8-worker 실행 193/194, 표적/4폭 21/21, 4-worker 전체 재실행 194/194. 세 독립 변이는 각각 기대 단언에서 실패, 원복 뒤 3/3 통과.
- 격리 PostgreSQL의 V1~V10·V9→V10 및 카탈로그, 실제 로컬 Ktor·MCP SDK·Docker 렌더의 F9 1/1 및 재시작을 검증했다. `DEF-051`의 취소 후 미생성 실서버 검증을 종결했다.
- **조건부 통과.** 확인 범위 S1 0건. `DEF-053`(S2) 두 기기 파일 전환 회귀의 8-worker 실패는 동시 배포 검증 착수 전 원인과 결정적 회귀 확인. `DEF-054`(S3) 현재 문서 정합화. 수정 커밋 없음. [7항목·실행 명령·변이·미검증 범위](../결과/MCP-2_관문.md)

### 4.7 MCP-2-053 마무리 (2026-12-14 / Windows / Codex)

- `git fetch origin`, `git merge --ff-only origin/main`으로 PR #53·#54 머지와 `main`의 `e4cc0b0`, 차이 0/0을 확인했다. 기존 명세·계획·인수인계·진행·관문 문서의 변경을 보존하고 상태·검증 기록을 이어 썼다.
- 백그라운드 파일 갱신의 편집 잠금과 테스트의 이동 키 입력을 겹치게 해 서버 리비전 `2` 및 PUT 0건을 재현했다. E2E가 갱신을 기다린 뒤 화면·서버 좌표와 리비전 `3`을 검증하도록 수정했다. 수정 후 전체 8-worker E2E 194/194, TypeScript 검사 통과. [Red/Green·명령·증거](../결과/MCP-2_관문.md#def-053-마무리-2026-12-14--windows--codex)
- **로컬 관문 통과.** `DEF-053` 로컬 수정·검증 종결. 이번 세션 승인은 로컬 진단·수정·표적 검증·기록까지다. 수정본 게시와 운영 검증은 별도 승인을 기다린다.

### 4.8 MCP-2 운영 검증 마무리 (2026-12-14 / Windows / Codex)

- 사용자 승인: `DEF-053` 수정본 커밋·push·`main` PR·최신 CI 확인. 사용자 머지 확인 후 백엔드·Hosting 동시 배포와 실제 운영 MCP 호출 승인.
- `git fetch --prune origin`, `git merge --ff-only origin/main` → `Already up to date.`. `main`과 `origin/main`은 `e4cc0b08ca1e56ef7550d4e42e0e2db468358ccb`, 차이 0/0. PR #53·#54 머지를 GitHub에서 재확인했다.
- 시작 시 추적 변경 6개와 미추적 관문 문서 1개를 확인했다. 별도 작업 트리에 `frontend/src/App.tsx`와 `test/e2e/design-files-cloud.spec.js` 변경만 옮겨 `a0c75e59285e607399feb2f5115fdf2125cebd48`로 커밋 및 push했다. 기존 변경은 원래 작업 트리에 보존했다.
- `PW_PORT=3261`에서 `npm run test:e2e -- test/e2e/design-files-cloud.spec.js:178 --workers=1 --reporter=line` 1/1, 게시 작업 트리의 `git diff --cached --check` 통과. [DEF-053 PR #55](https://github.com/choise-hun/drawyourhtml/pull/55) · [최신 커밋 CI](https://github.com/choise-hun/drawyourhtml/actions/runs/49191910451).
- `gh run watch 49191910451 --exit-status` 종료 코드 0. `a0c75e5`에서 `CI ok`, Node 22, Playwright 16/16 샤드 통과. 백엔드 무변경으로 PR의 Kotlin 작업은 제외됐다. Codex 자동 코드 리뷰 완료(지적 0), 일반 코멘트는 자동 리뷰 요약 1건, 제출 리뷰·라인 코멘트 0건. 최종 PR 상태 `OPEN`/`CLEAN`으로 사용자 머지 대기. [리뷰 요약](https://github.com/choise-hun/drawyourhtml/pull/55#issuecomment-7684580676)
- 운영 차단: Cloud Run `dyh-api` 삭제 이력(2026-12-10 14:31:50 KST), 기존 API URL 404, `drawhtml-516701` 결제 비활성 및 Secret Manager `BILLING_DISABLED`를 확인했다. 사용자 머지와 결제 복구 또는 새 운영 대상 확정 뒤 배포를 재개한다. 운영 백엔드·Hosting 변경 및 실제 MCP 호출은 미실행이다. [운영 점검 상세](../결과/MCP-2_관문.md#mcp-2-운영-검증-사전-점검-2026-12-14--windows--codex)

### 4.9 MCP-2 운영 배포 및 화면·클라이언트 검증 (2026-12-14 / Windows / Gemini)

- **선행 동기화·CI 확인:** 사용자 PR #55 머지(`273a9b20de53cae8b132d876c36a7ee9f34f7d62`)와 `drawhtml-516701` 결제 복구(`billingEnabled=True`)를 확인했다. 기존 문서·관문 변경을 보존한 채 `main`을 fast-forward(`e4cc0b0..273a9b2`)했고, 머지 커밋 CI(`49192611963`) `CI ok` 통과를 확인했다.
- **DB·백엔드 배포:** `DYH-DATABASE-URL`(`aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres`, 스키마 `dyh`) 읽기 전용 연결 및 `v1`~`v9` 이력을 확인한 뒤 Cloud Run `dyh-api`(`asia-northeast3`)를 배포했다. 리비전 `dyh-api-00001-knj`(트래픽 100%, `https://dyh-api-241128723117.asia-northeast3.run.app`), 환경변수 `APP_ENV=production`·`SUPABASE_URL`·`ALLOWED_ORIGINS`·`PUBLISH_APP_ORIGIN=https://drawhtml-516701.web.app` 및 시크릿 `DATABASE_URL=DYH-DATABASE-URL:latest` 적용. 배포 후 `dyh.flyway_schema_history`에 `v10`(`single mcp server`, `t`) 적용과 `/health` `200`, `/SKILL.md` `200`, `POST /mcp` 무토큰 `401`, `/api/v1/mcp/setup-tickets/redeem` `404`를 확인했다.
- **Hosting 배포·화면 검증:** `firebase-tools@15.38.1`로 Hosting(`https://drawhtml-516701.web.app/`, 번들 `/assets/index-D1wEdsN5.js`)을 배포했다. 원격 디버깅이 활성화된 Chrome에서 로그인 상태(`계정: IO Choi`), 콘솔 에러 0건, 네트워크 4xx/5xx 0건, 계정 메뉴(`MCP AI 설정`·`로그아웃`, `프로젝트별 MCP 설정` 없음), `MCP AI 설정` 창 4개 클라이언트 탭(`Claude Code`, `Codex`, `Antigravity`, `Cursor`)을 확인했다. 새 토큰(`mcp2-prod-verify`, 원문 비노출)을 발급(`201`)하고 `Claude Code` 등록 명령을 복사했다.
- **Claude Code 확인·전환:** `claude mcp add`로 `drawyourhtml` 서버를 `--scope user`에 등록하고 `claude mcp list`에서 `drawyourhtml: https://dyh-api-241128723117.asia-northeast3.run.app/mcp (HTTP) - √ Connected`를 확인했다. 이어 `claude -p`로 `list_projects` 호출을 시도했으나 Claude Code 주간 한도(`You've hit your weekly limit · resets Dec 15, 6pm (Asia/Seoul)`)로 차단되었다. 사용자 지시에 따라 Gemini(Antigravity)로 전환하여 검증을 진행했다(`gemini-cli`는 `IneligibleTierError`로 미지원).
- **Antigravity(Gemini) `list_projects` 실제 호출 및 토큰 폐기:** `~/.gemini/config/mcp_config.json`의 UTF-8 BOM을 제거한 뒤 `agy mcp add --type http ... drawyourhtml`로 등록하고 `agy mcp list`(`drawyourhtml http enabled`)를 확인했다. 이어 `agy -p`로 `drawyourhtml` MCP의 `list_projects({})`를 실제 호출해 **오류 없이 성공, 반환 프로젝트 0개(`projects: []`)**를 확인했다. 이후 운영 UI에서 `mcp2-prod-verify` 토큰의 `최근 사용 1분 전`(`연결됨 · mcp2-prod-verify (1분 전)`) 갱신을 확인한 뒤, CLI 오류 로그에 노출된 해당 테스트 토큰을 `DELETE .../api/v1/mcp/tokens/88bb8489-b48d-4f46-b0db-a581778892dd` (`204`)로 안전하게 폐기하고 목록 제거까지 확인했다. (`dyh-publish-worker` VM은 `TERMINATED` 상태로 이번 세션 범위 밖이라 기동하지 않음.)

## 5. 겪은 문제

| 날짜 | 문제 | 원인 | 처리 | DEF·H-ENV 연결 |
| --- | --- | --- | --- | --- |
| 2026-12-11 | KDoc 안 `` `/api/v1/mcp/*` ``가 컴파일 오류(Unclosed comment) | Kotlin은 주석 안 `/*`를 중첩 주석 시작으로 읽는다 | `/api/v1/mcp/…`로 표기 | — |
| 2026-12-14 | Claude Code `list_projects` 호출 차단 / `agy mcp` JSON 파싱 오류 | Claude Code 주간 한도 도달(`resets Dec 15, 6pm`), `~/.gemini/config/mcp_config.json` UTF-8 BOM 포함 | 사용자 지시로 Antigravity(`agy`)로 전환하고 BOM 제거 후 `list_projects({})` 성공 확인, 테스트 토큰 폐기 완료 | — |

## 6. 다음 세션 시작 지시

완료됨 — 다음 작업 없음.

## 2026-12-29 인증 설정 지원 보완

사용자가 네 클라이언트의 설정 위치 검색·터미널 준비와 커밋·push·PR 게시를 요청했다. 별도 worktree에서 MCP-2 명세 §4, 서버 SKILL.md, McpApiTest B15를 수정했다. 발급과 설정 변경은 사용자에게 맡긴다. [검증 결과](../결과/MCP-2_인증설정지원.md) 참조. 사용자 머지와 운영 반영 후 공개 가이드와 실제 연결을 확인한다.
