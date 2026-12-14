# 진행 — MCP-2 계정 단위 단일 MCP 서버(`drawyourhtml`) 전환

> 새 세션은 **이 파일 하나 + §3 표의 입력 파일**만 읽고 이어 간다.
> 끝나면 마지막 step(MCP-2b) PR에서 `git mv 개발산출물/진행_MCP-2.md 개발산출물/완료/` + 제목 아래 `> **완료 YYYY-MM-DD** — 마지막 PR #n`.

- **계획 ID:** MCP-2 (MCP-1·F9 프로젝트 연결 방식 대체)
- **근거:** 사용자 첨부 `mcp.md`(2026-12-11) → 교정·계약 [MCP-2 구현명세](명세/MCP-2_단일서버_전환_구현명세.md)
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
| MCP-2b | 설정 창 재작성·프로젝트 MCP UI/API 삭제·E2E·Swift 삭제·하네스·문서 | 주니어 | 명세 §2·§5·§7.2·§8·§9·이 파일 D-a4 | `개발산출물/결과/MCP-2b_설정창_정리.md` | §7.2 E1~E11, `npm test`·`npm run test:e2e` 녹색, 4개 폭 스크린샷, 로컬 앱 조작 확인 | 중간 / Gemini(4단계) | 4단계 검증 완료(PR #54 갱신·CI 확인) |
| MCP-2 관문 | 대기능 적대적 리뷰(하네스 §5) | 다른 회사 모델(Codex/GPT) | 2a·2b PR | 관문 결과 파일 | S1 0건·S2 처리 | 높음 / Codex | 대기(2b 머지 전) |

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
- 결과 파일 작성: [MCP-2a 결과](결과/MCP-2a_백엔드_단일화.md).
- 미실행: 프런트·E2E·Swift·하네스(`MCP-2b` 범위), `MCP-2` 관문 적대적 리뷰.

### 4.3 MCP-2b 주니어 구현·검증 (2026-12-11 / win / Gemini)

- 한 일: `McpSettings.tsx` 단일 서버 설정 창 재작성(§5·§5.1, U1·U2 추천안 반영), `ProjectMcpSettings.tsx`·`scripts/codex-project-mcp.swift` 삭제, `cloud/api.ts` 티켓·연결 API/타입 삭제, `App.tsx` `mcpUrlOf()` 추가 및 첫 로그인 자동 열기 단일 창 통합, `app.css` 정리, `fake-cloud.js`·`mcp-settings.spec.js`·`layout/mcp-settings.spec.js`·`design-files-cloud.spec.js`·`run-f8-real-cloud.js` 갱신, `H-ARCH-10` 갱신·`H-ARCH-11` 신설, `MCP-1`·`F8` 계약 폐기 표기 및 `진행_MCP-1.md` → `완료/` 이동.
- 검증: `npm run build` 통과, `npm test` 59/59 통과, `LAYOUT_SHOTS=1` MCP E2E·레이아웃 15/15 통과 및 4개 폭(390·768·1150·1280px) 스크린샷 Q 검토 완료, 전체 `npm run test:e2e` 191/191 통과, §8 + D-a4 grep 0건 확인.
- 결과 파일 작성: [MCP-2b 결과](결과/MCP-2b_설정창_정리.md).
- 미실행: 실제 AI 클라이언트(Claude Code 등) 운영 확인(2b 머지·배포 뒤), `MCP-2` 관문 적대적 리뷰.

### 4.4 MCP-2b 시니어 3단계 독립 검증 (2026-12-11 / Windows / Codex)

- PR #53 머지 `b60cba5` 포함, PR #54와 로컬 `step/MCP-2b` head `a39e0a7` 일치, 착수 시 추적 변경 0건. 이후 수정 파일 및 Red/Green·변이 증거는 [MCP-2b 결과 §6](결과/MCP-2b_설정창_정리.md#6-시니어-3단계-독립-검증-2026-12-11--windows--codex)에 기록했다.
- DEF-048~050은 설정 창 포커스·레일·복사 및 T2 취소 수정으로 표적 검증 완료(18/18). DEF-051은 F9 취소 후 미생성 단언을 새 계약으로 복구했고 실서버 실행은 대기한다. DEF-052는 인수인계 문구를 수정했다. `npx tsc --noEmit`과 Legacy 식별자 범위 grep 확인. Claude Code 2.1.335 격리 설정 등록 성공. 전체 프런트 회귀, 실제 운영 호출 및 대기능 관문은 이 기록의 검증 범위 밖이다.
- **Git 범위:** 사용자 3단계 지시에 따라 로컬 수정·표적 테스트·검증 및 인계 기록까지 수행했다. 추적 변경은 미커밋 상태이며 기존 PR #54의 반복 회귀·커밋·push·갱신·최신 CI 대기는 주니어 4단계 담당이다. 머지·배포는 제외한다.

### 4.5 MCP-2b 주니어 4단계 최종 검증 (2026-12-11 / win / Gemini)

- **시니어 수정 검토:** `McpSettings.tsx`·`app.css`·`mcp-settings.spec.js`·`design-files-cloud.spec.js` diff 검토 및 `git diff --check` 통과.
- **최종 검증:** `npm run build` 통과, `npm test` 59/59 통과, MCP E2E·레이아웃 18/18 통과 및 4폭(390·768·1150·1280px) 스크린샷 직접 확인, 전체 `npm run test:e2e` 194/194 통과, §8 + D-a4 grep 0건 확인.
- **미실행·대기:** F9 실서버 테스트(`DYH_F9_PUBLISH` 미설정으로 조건부 미실행), 실제 AI 클라이언트 운영 호출·동시 배포(2b 머지 뒤), `MCP-2` 대기능 관문 적대적 리뷰(대기).
- **결과 파일:** [MCP-2b 결과 §7](결과/MCP-2b_설정창_정리.md#7-주니어-4단계-최종-검증마무리-2026-12-11--windows--gemini).

## 5. 겪은 문제

| 날짜 | 문제 | 원인 | 처리 | DEF·H-ENV 연결 |
| --- | --- | --- | --- | --- |
| 2026-12-11 | KDoc 안 `` `/api/v1/mcp/*` ``가 컴파일 오류(Unclosed comment) | Kotlin은 주석 안 `/*`를 중첩 주석 시작으로 읽는다 | `/api/v1/mcp/…`로 표기 | — |

## 6. 다음 세션 시작 지시

```text
# 적대적 리뷰어 (Codex/GPT) — 대기능 MCP-2 관문 리뷰
.team_docs/하네스_엔지니어링_규칙.md §5·§5.1, .team_docs/프롬프트_템플릿_4단계.md §5를 따른다.
- 선행 조건: PR #54가 머지되었거나 최신 head 기준으로 검토한다(현재 main에 PR #53 머지 완료, PR #54는 머지 대기).
- 대상: 대기능 MCP-2 (PR #53, PR #54), 개발산출물/명세/MCP-2_단일서버_전환_구현명세.md, 개발산출물/진행_MCP-2.md.
- 이번 세션 범위: 하네스 §5 체크리스트 7항목 직접 재실행 및 핵심 가드 최소 3곳 변이 검사, S1~S3 판정 및 DEF 등록, 관문 결과 파일 작성.
- 금지 범위: S1·S2 재현 테스트·최소 수정 외 기능 확대, PR 머지, 배포.
- 완료 조건: S1 0건, S2 처리 및 판정(통과/조건부 통과/차단)을 진행 파일과 관문 결과 파일에 기록한다.
- 권장 effort / 추천 모델: 높음 / Codex
```
