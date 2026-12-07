---
name: drawyourhtml-mcp
description: drawyourhtml 클라우드 프로젝트를 이 AI 클라이언트에 원격 MCP 서버로 연결한다(셋업 티켓 → 개인 토큰 → 등록 → 확인).
---

# drawyourhtml MCP 연결

이 문서는 사용자가 drawyourhtml 앱의 `MCP AI 설정`에서 복사한 셋업 프롬프트로 시작한다.
프롬프트에는 이 문서 주소와 **연결 티켓**(`dyh_tkt_…` 또는 `dyh_ptkt_…`, 5분 안에 1회만 유효)이 들어 있다.

- 프로젝트용 `dyh_ptkt_…` 프롬프트에는 연결 ID와 프로젝트 ID가 함께 들어 있다. 두 ID를 ②·④ 단계에서 확인한다.
- MCP 주소: `{{BASE_URL}}/mcp` (Streamable HTTP, `Authorization: Bearer <개인 토큰>`)
- 티켓 교환: `POST {{BASE_URL}}/api/v1/mcp/setup-tickets/redeem`

## 가드레일 (반드시 지킨다)

- 계정용 및 프로젝트용 티켓·토큰(`dyh_tkt_…`, `dyh_pat_…`, `dyh_ptkt_…`, `dyh_ppat_…`)을 채팅 답변·로그·커밋·저장소 파일에 **출력하거나 적지 않는다**. 명령 결과에서도 가린다.
- 토큰은 사용자 홈의 클라이언트 설정이나 환경 변수에만 둔다. 프로젝트 저장소(`.mcp.json`·`.codex/config.toml`·`.gemini/settings.json` 등 커밋되는 파일)에 원문을 넣지 않는다.
- Codex는 토큰을 **환경 변수**로 넣는다(설정 파일에 원문 금지).
- 티켓 교환은 한 번만 한다. 실패하면 다시 시도하지 말고 사용자에게 "앱에서 새 프롬프트를 복사해 달라"고 한다.

## 절차 (상태 머신)

### ① 대상 에이전트 확인
지금 이 문서를 읽는 클라이언트가 무엇인지 정한다: `Claude Code` · `Codex` · `Cursor` · `Gemini` · 그 밖. 모르면 사용자에게 한 줄로 묻는다.

### ② 기존 등록 확인 또는 티켓 교환
1. 계정용 티켓은 이미 등록한 `drawyourhtml` 서버의 `list_projects`가 성공하면 ④로 간다.
2. 프로젝트용 티켓은 연결마다 `drawyourhtml-<connectionId>` 별칭을 사용한다. 기존 계정용 서버와 다른 연결의 별칭에 프로젝트 토큰을 덮어쓰지 않는다. 해당 별칭이 이미 등록되어 있으면 ④에서 두 ID를 확인한다.
3. 새로 등록할 때는 티켓을 교환한다. `clientName`은 클라이언트 이름(1~60자)이다. 응답의 `token`은 변수에만 담고 화면에 출력하지 않는다. 프로젝트용 응답은 `connectionId`를 추가로 반환한다. 프롬프트의 연결 ID와 일치하는지 확인한 뒤 계속한다.

```bash
DYH_RES=$(curl -sS -X POST '{{BASE_URL}}/api/v1/mcp/setup-tickets/redeem' \
  -H 'Content-Type: application/json' \
  -d '{"ticket":"<연결 티켓>","clientName":"Claude Code"}')
# 201 {"token":"dyh_pat_…","tokenId":"…","name":"Claude Code","mcpUrl":"{{BASE_URL}}/mcp"}
# 401 INVALID_TICKET = 만료·이미 사용 → 사용자에게 새 프롬프트를 요청. 409 TOKEN_LIMIT = 토큰 10개 → 앱에서 안 쓰는 토큰 폐기 요청
DYH_TOKEN=$(printf '%s' "$DYH_RES" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
```

### ③ 클라이언트별 원격 MCP 등록

아래 예시의 `drawyourhtml`은 계정용 등록 이름이다. 프로젝트 연결에는 ②의 연결별 별칭을 쓴다.
Codex 프로젝트 연결은 `DYH_MCP_TOKEN_<대문자 연결 ID의 하이픈을 제거한 값>`처럼 연결마다 별도 환경 변수 이름을 정하고,
`bearer_token_env_var`에도 그 이름을 적는다. 교환 응답의 토큰은 해당 환경 변수에만 담는다.

**Claude Code** (사용자 범위 — 저장소 파일에 남지 않음):
```bash
claude mcp add --transport http --scope user drawyourhtml '{{BASE_URL}}/mcp' \
  --header "Authorization: Bearer $DYH_TOKEN"
```
헤더를 직접 넣으면 401일 때 OAuth로 넘어가지 않고 연결 실패로 보인다(토큰 폐기·오타 확인).

**Codex** (`~/.codex/config.toml`, 토큰은 환경 변수 `DYH_MCP_TOKEN`):
```toml
[mcp_servers.drawyourhtml]
url = "{{BASE_URL}}/mcp"
bearer_token_env_var = "DYH_MCP_TOKEN"
```
`DYH_MCP_TOKEN`은 사용자의 셸 프로필 등 저장소 밖에 둔다. 설정 파일에 원문을 쓰지 않는다.

**Cursor** (공식 문서 형식을 이 서버 구현 시점에 확인하지 못했다 — Cursor 설정 화면의 MCP 추가 안내를 따른다). 원격 서버 항목에 URL `{{BASE_URL}}/mcp`와 헤더 `Authorization: Bearer <토큰>`을 넣되, 저장소 안 파일이 아니라 사용자 범위 설정에 둔다.

**Gemini** (Gemini CLI 사용자 범위 — `~/.gemini/settings.json`, 저장소 파일에 남지 않음):
```bash
gemini mcp add --transport http --scope user \
  --header "Authorization: Bearer $DYH_TOKEN" \
  drawyourhtml '{{BASE_URL}}/mcp'
```
`--scope user`를 빠뜨리면 저장소의 `.gemini/settings.json`에 기록되므로 반드시 지정한다.

**그 밖**: Streamable HTTP 원격 서버로 URL과 `Authorization` 헤더를 등록한다.

### ④ 연결 확인
- 계정용은 `list_projects`를 호출한다.
- 프로젝트용은 새 별칭의 `get_project_context({})`를 호출한다. `state="bound"`이고 `connectionId`와 `projectId`가 프롬프트의 ID와 모두 같으면 사용자에게 연결됐다고 알린다. 신규 연결은 `unprovisioned`와 일치하는 연결 ID를 확인한다. 첫 시안이 커밋되면 프로젝트 ID가 정해진다. 앱의 `MCP AI 설정`에서 해당 연결을 확인할 수 있다. `unavailable`이면 접근 권한 또는 프로젝트 상태를 앱에서 확인한다.

## 쓰는 법 (연결 뒤)

1. 프로젝트 연결은 `get_project_context` → `list_design_files` → `get_design_file({documentId})` 또는 `get_design_file({fileKey})` 순서로 정확한 파일과 프레임을 찾는다. 계정 연결은 기존 `list_projects` → `get_document(projectId)`를 쓴다. 확인한 키로 `read_frame(projectId, documentId, variantId, stateId)`를 호출한다.
2. `read_frame.scene`(scene/v1)으로 사용자가 바꾼 내용(`change`)을 보고, 고칠 때는 `read_frame.content`를 고쳐
   `update_frame(…, baseRevision = read_frame.revision, saveId = 새 UUID, content)`로 보낸다.
3. 규칙: `board`는 바꾸지 않는다. 새 리프는 `origin: "drawn"`, `source: null`. 색은 `#RRGGBB` 또는 `rgba(r,g,b,a)`. 이미지는 이 프로젝트에 이미 있는 `sha256:` 참조만 쓴다. 상세는 리소스 `dyh://schema/frame-content`.
4. `409 REVISION_CONFLICT`·`DOCUMENT_REPLACED`면 자동으로 덮어쓰지 말고 `read_frame`부터 다시 한다.
   `400 INVALID_INPUT`이면 `error.detail.path`를 고쳐 다시 보낸다.
5. AI가 쓴 내용은 앱의 버전 이력에 `AI` 표시로 남고, 사용자는 언제든 이전 버전으로 복원할 수 있다. 사용자는 브라우저로 돌아오면 바뀐 내용을 본다.


프로젝트 연결에서 HTML을 게시할 때는 `publish_design`에 새 UUID인 `operationId`, HTML 원문과 `intent:"create", fileKey, title`을 보낸다. 같은 작업의 재시도에는 같은 ID와 내용을 쓴다. `get_publish_status({operationId})`로 종결 상태를 확인하고 성공 응답의 `openUrl`을 사용자에게 전달한다. 진행 중 취소는 `cancel_publish({operationId})`를 사용한다. 기존 시안의 일부 상태를 재게시할 때는 최신 파일을 읽고 `intent:"revise", documentId, baseDocumentRevision, frames:[{variantId,stateId}]`로 대상을 지정한다.
