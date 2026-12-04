---
name: drawyourhtml-mcp
description: drawyourhtml 클라우드 프로젝트를 이 AI 클라이언트에 원격 MCP 서버로 연결한다(셋업 티켓 → 개인 토큰 → 등록 → 확인).
---

# drawyourhtml MCP 연결

이 문서는 사용자가 drawyourhtml 앱의 `MCP AI 설정`에서 복사한 셋업 프롬프트로 시작한다.
프롬프트에는 이 문서 주소와 **연결 티켓**(`dyh_tkt_…`, 5분 안에 1회만 유효)이 들어 있다.

- MCP 주소: `{{BASE_URL}}/mcp` (Streamable HTTP, `Authorization: Bearer <개인 토큰>`)
- 티켓 교환: `POST {{BASE_URL}}/api/v1/mcp/setup-tickets/redeem`

## 가드레일 (반드시 지킨다)

- 티켓·토큰(`dyh_tkt_…`, `dyh_pat_…`)을 채팅 답변·로그·커밋·저장소 파일에 **출력하거나 적지 않는다**. 명령 결과에서도 가린다.
- 토큰은 사용자 홈의 클라이언트 설정이나 환경 변수에만 둔다. 프로젝트 저장소(`.mcp.json`·`.codex/config.toml` 등 커밋되는 파일)에 원문을 넣지 않는다.
- Codex는 토큰을 **환경 변수**로 넣는다(설정 파일에 원문 금지).
- 티켓 교환은 한 번만 한다. 실패하면 다시 시도하지 말고 사용자에게 "앱에서 새 프롬프트를 복사해 달라"고 한다.

## 절차 (상태 머신)

### ① 대상 에이전트 확인
지금 이 문서를 읽는 클라이언트가 무엇인지 정한다: `Claude Code` · `Codex` · `Cursor` · 그 밖. 모르면 사용자에게 한 줄로 묻는다.

### ② 기존 등록 확인 또는 티켓 교환
1. 이미 `drawyourhtml` MCP 서버가 등록돼 있고 `list_projects`가 성공하면 ④로 간다(새 토큰을 만들지 않는다).
2. 없으면 티켓을 교환한다. `clientName`은 클라이언트 이름(1~60자)이다. 응답의 `token`은 변수에만 담고 화면에 출력하지 않는다.

```bash
DYH_RES=$(curl -sS -X POST '{{BASE_URL}}/api/v1/mcp/setup-tickets/redeem' \
  -H 'Content-Type: application/json' \
  -d '{"ticket":"<연결 티켓>","clientName":"Claude Code"}')
# 201 {"token":"dyh_pat_…","tokenId":"…","name":"Claude Code","mcpUrl":"{{BASE_URL}}/mcp"}
# 401 INVALID_TICKET = 만료·이미 사용 → 사용자에게 새 프롬프트를 요청. 409 TOKEN_LIMIT = 토큰 10개 → 앱에서 안 쓰는 토큰 폐기 요청
DYH_TOKEN=$(printf '%s' "$DYH_RES" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
```

### ③ 클라이언트별 원격 MCP 등록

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

**그 밖**: Streamable HTTP 원격 서버로 URL과 `Authorization` 헤더를 등록한다.

### ④ 연결 확인
`drawyourhtml`의 `list_projects` 도구를 한 번 부른다. 성공하면 "연결됨"을 사용자에게 알리고(토큰은 말하지 않는다), 앱의 `MCP AI 설정`에도 연결이 표시된다.

## 쓰는 법 (연결 뒤)

1. `list_projects` → `get_document(projectId)` → `read_frame(projectId, documentId, variantId, stateId)`.
2. `read_frame.scene`(scene/v1)으로 사용자가 바꾼 내용(`change`)을 보고, 고칠 때는 `read_frame.content`를 고쳐
   `update_frame(…, baseRevision = read_frame.revision, saveId = 새 UUID, content)`로 보낸다.
3. 규칙: `board`는 바꾸지 않는다. 새 리프는 `origin: "drawn"`, `source: null`. 색은 `#RRGGBB` 또는 `rgba(r,g,b,a)`. 이미지는 이 프로젝트에 이미 있는 `sha256:` 참조만 쓴다. 상세는 리소스 `dyh://schema/frame-content`.
4. `409 REVISION_CONFLICT`·`DOCUMENT_REPLACED`면 자동으로 덮어쓰지 말고 `read_frame`부터 다시 한다.
   `400 INVALID_INPUT`이면 `error.detail.path`를 고쳐 다시 보낸다.
5. AI가 쓴 내용은 앱의 버전 이력에 `AI` 표시로 남고, 사용자는 언제든 이전 버전으로 복원할 수 있다. 사용자는 브라우저로 돌아오면 바뀐 내용을 본다.
