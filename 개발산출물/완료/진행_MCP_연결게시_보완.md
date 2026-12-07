# MCP 연결·게시 장애 보완

- 목표·입력: 2026-12-07 사용자 요청과 첨부 장애 사례 T-1~T-5를 기준으로 배포용 스킬과 MCP 서버를 보완한다.
- 착수 기준: `main` `211ee3a`. 기존 미추적 `.firebase/`를 보존한다. 승인 범위는 로컬 코드·문서 수정과 검증이다.
- 완료 조건: 클라이언트 구별과 재개 절차, 정적 시안 예시와 게시 확인을 스킬에 명시한다. 기대한 문서 종류와 렌더 결과가 다르면 게시를 차단하고 기존 요청의 호환성을 검증한다.
- 반영: `SKILL.md`에 Antigravity IDE 사용자 설정, 도구 미로드 분기, 티켓 교환 제한, 정적 A/B/C 예시, 게시 상태와 파일 구조 검증을 추가했다. 공식 Antigravity MCP 문서의 `serverUrl` 예시와 서버의 무상태 핸드셰이크를 근거로 삼았다.
- 반영: `publish_design`의 도구 설명·입력 스키마 및 워커에 선택 필드 `expectedKind`를 반영했다. 종류가 불일치하면 `RenderOutput`에서 거절하므로 프로젝트를 만들거나 자산·문서를 저장하기 전에 종료된다.
- 검증: 수정 전 신규 회귀 테스트는 기존 입력 정규화가 새 필드를 거절해 실패했다. 수정 후 `backend\gradlew.bat test --tests 'dyh.mcp.*' --no-daemon --console=plain` 및 `backend\gradlew.bat test --no-daemon --console=plain` 통과. 전체 87건 중 MCP 27건이며 실패·건너뜀은 0건이다.
- 검증: 격리 Chromium 렌더에서 스킬 예시는 `spec/1`과 네 프레임, 경고 0건으로 변환됐다. 스크립트 상태 전환을 포함한 일반 HTML은 `single`과 경고로 변환됐다. Windows PowerShell 예시는 로컬 모의 티켓 교환에서 요청 1건, 정상 JSON, 출력 없음으로 확인했다. 스킬 검증기와 `git diff --check`도 통과했다.
- 종료: 로컬 수정과 검증 완료. 실제 Antigravity/Gemini Hydrogen 세션 및 운영 환경 적용 검증은 미실행이다. 운영 확인에는 최신 API와 게시 워커가 함께 반영된 환경이 필요하다.

## MCP `get_project_context` 도구 미노출 적대적 리뷰 및 재발 방지 · 2026-12-07

- **수행 모델·일시:** Antigravity (Gemini 4 Carbon) · 2026-12-07 16:15 KST
- **실제 재현 및 근본 원인:**
  1. **`DEF-045` (S1 차단 — 서버 별칭 길이 초과로 인한 도구 누락):** `SKILL.md`가 프로젝트 연결 별칭을 `drawyourhtml-<connectionId>`(49자)로 지정하고 `ProjectMcpSettings.tsx` 프롬프트가 짧은 별칭을 주지 않아, Antigravity(`mcp_<별칭>_<도구>`)·Claude Code·Codex(`mcp__<별칭>__<도구>`)·Gemini CLI(`<별칭>__<도구>`)의 함수명 제약 `^[a-zA-Z0-9_-]{1,64}$`에서 `read_frame`(64자)만 남고 `get_project_context`(73~75자) 등 7개 도구가 매 세션 기동마다 거절(`parameters: null`)됨(`mcp_client_session_instance.go:257` 로그 직접 확인).
  2. **`DEF-046` (S2 스키마 호환):** `McpTools.kt`의 `get_design_file`·`publish_design` `inputSchema`가 최상위 `oneOf`, `const`, 무타입 빈 속성(`{}`)을 포함하고 `schema(emptyList())`가 빈 `required: []`를, `list_projects`가 `properties` 없는 객체를 내보내 Anthropic·OpenAI·Gemini 함수 스키마 변환기에서 400/변환 실패를 유발할 수 있음.
  3. **`DEF-047` (S2 절차·안내):** `SKILL.md` §① `Gemini` 실행 환경 우선 판별 누락, §② 기존 `drawyourhtml-<UUID>` 무재교환 이름 치유 누락, §③ Antigravity 표준 키 `"url"`·`<mcp_servers>` `Lazy:`(`call_mcp_tool`) 호출법 및 등록 직후 1줄 재개 프롬프트 안내 누락.
- **적용 수정 (`H-ARCH-10` 승격):**
  - `ProjectMcpSettings.tsx`·`SKILL.md`: 프로젝트 연결 별칭을 `dyh-<connectionId 첫 8자>`(12자, 충돌 시 12hex 16자)로 고정하고 셋업 프롬프트에 명시, 과거 긴 별칭 자동 치유·`Lazy:` 호출·1줄 재개 프롬프트 안내 반영. 로컬 `~/.gemini/config/mcp_config.json`의 기존 긴 별칭 3건도 `dyh-7b63be19`·`dyh-7e9e3683`·`dyh-cd845667`로 즉시 치유.
  - `McpTools.kt`: 최상위 `oneOf`·`const`·무타입 `{}`·빈 `required` 제거, `publish_design.intent` `enum` 명시, `list_projects` `properties: {}` 통일(런타임 필수·상호배타 검증 불변).
- **검증 및 변이 검사(3곳):**
  - `backend\gradlew.bat test --no-daemon --console=plain` 전체 통과(신규 `DEF-045 DEF-046` 64자 상한·재귀 JSON Schema 가드레일 및 `A10` 포함).
  - `npm test`(59/59), `npm run build`, `PW_PORT=3217 npx playwright test test/e2e/mcp-settings.spec.js test/e2e/layout/mcp-settings.spec.js`(29/29) 통과.
  - 실제 변이 검사: `M1`(`McpTools.kt` 최상위 `oneOf` 재주입 → `exit=1`), `M2`(`SKILL.md` `"drawyourhtml-<connectionId>":` 재주입 → `exit=1`), `M3`(`ProjectMcpSettings.tsx` 긴 별칭 재주입 → `exit=1`) 모두 실패 확인 후 원복 및 전체 재통과.
- **판정:** **통과** (S1 1건·S2 2건 로컬 수정 및 자동 가드레일 종결. 운영 `/SKILL.md`·API·프런트 반영은 커밋·PR 머지 후 배포 필요).
