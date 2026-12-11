# MCP-2b 결과 — 설정 창 재작성·레거시 삭제·테스트/문서 정리

- **작업 브랜치 / PR:** `step/MCP-2b` / PR #54 (base: `main` `b60cba5`, 선행 PR #53 `MERGED` 확인)
- **참고 (`.team_docs/`):** `.team_docs/하네스_엔지니어링_규칙.md`는 `.gitignore` 대상(`/.team_docs/`)이므로 로컬 수정 완료(`H-ARCH-10` 갱신, `H-ARCH-11` 신설)했으며 중앙 설정 저장소(`~/config`) 동기화 대상이다.
- **담당 / 모델:** Gemini (주니어, 2단계 1차 구현·검증·PR)
- **근거 문서:** [MCP-2 구현 명세](../명세/MCP-2_단일서버_전환_구현명세.md) (§1·§2·§5·§7.2·§8·§9·§10·§11), [진행_MCP-2](../진행_MCP-2.md)

## 1. 필수 사전 확인 — Cursor 공식 문서 (명세 §9 미확인 1번)

- **확인 결과:** Cursor 전역 MCP 설정 경로는 `~/.cursor/mcp.json`(Windows: `%USERPROFILE%\.cursor\mcp.json`, 프로젝트별 `.cursor/mcp.json`)이며, 원격 Streamable HTTP/SSE 서버는 최상위 `mcpServers` 객체 아래 서버 별칭 키에 `"url"`과 `"headers"`(`{ "Authorization": "Bearer <TOKEN>" }`)를 사용한다.
- **출처:** Cursor 공식 문서(`cursor.com/docs`, MCP `mcp.json` 원격 서버 설정) 및 MCP 공식 참조 검색 확인(2026-12-11).
- **결론:** 명세 §5.1의 Cursor 탭 스니펫(`~/.cursor/mcp.json`, `"url"` + `"headers"`)을 그대로 확정 적용했다.

## 2. 변경 파일 목록

| 파일 | 구분 | 요약 |
| --- | --- | --- |
| `frontend/src/McpSettings.tsx` | 재작성 | 계정 단위 단일 `MCP AI 설정` 창(§5·§5.1). 프로젝트 선택·셋업 티켓·10초 폴링·첫 실행 별도 안내 제거. 상태 줄 3종, T1 발급 폼(연타 방지), 발급 직후 경고 배너 + 4개 탭(`Claude Code`·`Codex`·`Antigravity`·`Cursor`, WAI-ARIA APG Tabs + 390px 가로 레일 버튼) + 스니펫·복사·폴백 `textarea`, T2 목록(`발급한 토큰이 없어요` / `아직 사용 안 함`), T3 폐기 확인 다이얼로그(닫힘 시 포커스 복귀), 창 `focus` 재조회(요청 순번 가드), 비로그인 안내 |
| `frontend/src/ProjectMcpSettings.tsx` | 삭제 | 프로젝트별 MCP 연결 화면 삭제 |
| `frontend/src/cloud/api.ts` | 수정 | `createTicket`·`createProjectMcpTicket`·`getProjectMcpStatus`·`listProjectMcpConnections` 및 `McpTicket`·`ProjectMcp*` 타입 삭제 |
| `frontend/src/App.tsx` | 수정 | `mcpUrlOf()` 추가(D7), 첫 로그인 1회 자동 열기에서 별도 안내 없이 동일 `McpSettings` 창 표시(U1 확정안) |
| `frontend/src/styles/app.css` | 수정 | 기존 `.mcp-*`·`.project-mcp-*` 규칙 정리, 새 탭·가로 레일·스니펫·토큰 목록 스타일 추가(토큰·곡률·글자 크기 단계 준수) |
| `test/e2e/support/fake-cloud.js` | 수정 | 티켓·프로젝트 연결 라우트 및 상태(`tickets`·`projectTickets`·`bindProject`) 삭제, `/mcp/tokens` 외 `/mcp/*` 404 반환 |
| `test/e2e/mcp-settings.spec.js` | 재작성 | §7.2 E1~E9·E11 + 기존 창 복귀 갱신(A12 E5) 테스트 |
| `test/e2e/layout/mcp-settings.spec.js` | 재작성 | 프로필 메뉴 배치 유지 + §7.2 E10 4개 폭(390·768·1150·1280px) 발급 전·발급 후·목록 0/10개 G0~G8 검증 |
| `test/e2e/design-files-cloud.spec.js` | 수정 | F9-2 실서버 테스트를 T1 토큰 + `publish_design({ projectName / projectId })` 계약으로 전환 |
| `test/e2e/support/run-f8-real-cloud.js` | 수정 | 재시작 테스트 픽스처를 T1 토큰 + `publish_design({ projectName: '재시작' })`으로 전환 |
| `scripts/codex-project-mcp.swift` | 삭제 | Codex 프로젝트 MCP 키체인 런처 삭제 |
| `.team_docs/하네스_엔지니어링_규칙.md` | 수정 | `H-ARCH-10` 별칭을 `drawyourhtml` 하나로 수정, `H-ARCH-11` 신설 |
| `개발산출물/명세/MCP-1_구현명세.md` | 수정 | 최상단에 `폐기 — MCP-2로 대체` 1줄 추가(본문 유지) |
| `개발산출물/명세/F8_프로젝트_에이전트_계약.md` | 수정 | 최상단에 `폐기 — MCP-2로 대체` 1줄 추가(본문 유지) |
| `개발산출물/완료/진행_MCP-1.md` | 이동·수정 | `진행_MCP-1.md` → `완료/` 이동 및 `폐기 — MCP-2로 대체` 1줄 추가 |
| `개발산출물/진행_MCP-2.md` | 수정 | Cursor 확인 기록, MCP-2a 머지·MCP-2b 상태 및 검증 기록 갱신 |
| `개발산출물/인수인계_메모.md` | 수정 | `진행_MCP-1` 완료·폐기 및 `진행_MCP-2` 최신 상태 반영 |

## 3. 검증 실행 결과

| 검증 | 명령 | 결과 |
| --- | --- | --- |
| 프런트 빌드(`tsc` + `vite build`) | `npm run build` | 통과 (`dist` 빌드 성공, 기존 번들 크기 경고 외 오류 0) |
| 단위·디자인 규칙 테스트 | `npm test` | 통과 (`59/59 passed`, DR-1~DR-7 및 가드레일 테스트 포함) |
| MCP E2E + 4개 폭 레이아웃(스크린샷) | `$env:LAYOUT_SHOTS='1'; $env:PW_PORT='3223'; npx playwright test test/e2e/mcp-settings.spec.js test/e2e/layout/mcp-settings.spec.js --workers=2` | 통과 (`15/15 passed` — E1~E11 + 프로필 메뉴 + A12 E5) |
| 전체 Playwright E2E 회귀 | `$env:PW_PORT='3222'; npm run test:e2e` | 통과 (`191/191 passed`, 1.7m) |
| 이전 방식 식별자 grep (§8 + D-a4) | `git grep -nE "dyh_ppat_\|dyh_ptkt_\|dyh_tkt_\|project-setup-tickets\|project-connections\|setup-tickets\|AgentConnections\|isProjectPat\|ProjectMcpSettings\|codex-project-mcp" -- . ':!backend/src/main/resources/db/migration/V4__mcp.sql' ':!backend/src/main/resources/db/migration/V6__agent_connections.sql' ':!backend/src/main/resources/db/migration/V7__agent_publish.sql' ':!backend/src/main/resources/db/migration/V10__single_mcp_server.sql' ':!backend/src/test/kotlin/dyh/mcp/TokenApiTest.kt' ':!backend/src/test/kotlin/dyh/mcp/McpApiTest.kt' ':!개발산출물' ':!.team_docs'` | 통과 (`exit 1`, **출력 0건**) |

### 구현 중 발견·수정한 결함
- **폐기 확인 다이얼로그 닫힘 시 포커스 이탈:** `E1·E2·E4·E6·E9` 첫 실행에서 폐기 확인 후 `Escape` 키로 설정 창이 닫히지 않는 문제를 발견했다. `.mcp-confirm`이 언마운트되면서 포커스가 `document.body`로 떨어져 모달의 `onKeyDown`이 호출되지 않던 것이 원인이었으며, `revoke()` 완료 및 `cancelRevoke()` 시 `heading.current?.focus()`로 포커스를 모달 내부로 복귀시켜 해결했다.

## 4. 4개 폭 스크린샷 검토 (390 · 768 · 1150 · 1280px, 가짜 토큰)

캡처 대상: `mcp-before-0-{w}.png`, `mcp-created-{w}.png`, `mcp-list-10-{w}.png` (`w ∈ {390, 768, 1150, 1280}`).

| 항목 | 390px | 768px | 1150px | 1280px | 비고 |
| --- | --- | --- | --- | --- | --- |
| Q1~Q2 여백·정렬·겹침 | 통과 | 통과 | 통과 | 통과 | `mcpBody:left`·`mcpWide:left,right` 및 G0~G8 실패 0건 |
| Q3 글자 잘림·줄바꿈 | 통과 | 통과 | 통과 | 통과 | 긴 토큰명·메타 `overflow-wrap: anywhere`, 코드 블록 `overflow-x: auto` |
| Q4 가로 스크롤바 | 통과 | 통과 | 통과 | 통과 | 모달·문서 가로 스크롤 0px, 390px 탭 줄은 기본 스크롤바 숨김 + 원형 `›` 버튼 노출 |
| Q5~Q6 위계·주 행동 버튼 | 통과 | 통과 | 통과 | 통과 | 주 행동 버튼(`토큰 만들기` / `복사`) 1개, 경고 배너 `var(--accent)` 좌측 강조 |
| Q7~Q9 빈 상태·밀집(10개) | 통과 | 통과 | 통과 | 통과 | 0개 안내(`발급한 토큰이 없어요`), 10개 목록 모달 내부 세로 스크롤 자연스러움 |

## 5. 로컬 확인 및 미실행 범위

- **로컬 앱 확인:** Vite preview 로컬 서버 + Playwright 실제 Chromium에서 계정 메뉴 → `MCP AI 설정` → 토큰 발급 → 4개 탭 전환·복사 → 폐기 확인 전 흐름을 실행·검증하고 4개 폭 스크린샷을 검토했다(가짜 토큰만 사용).
- **미실행(운영 확인 / 별도 범위):**
  - 실제 백엔드(`backend/`) 테스트는 MCP-2a(PR #53)에서 89/89 통과 및 머지 완료되었으며 본 Step에서는 `backend/` 무수정.
  - 실제 AI 클라이언트(Claude Code 등)에서의 `--header` + `--scope user` 1회 등록 및 `list_projects` 호출은 운영 배포 후 **운영 확인** 항목(명세 §7.2·§9-2·§9-3).
  - `MCP-2` 대기능 관문 적대적 리뷰(하네스 §5)는 본 PR 머지 전 다른 회사 모델(Codex/GPT)이 수행.
