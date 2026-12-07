---
name: drawyourhtml-mcp
description: drawyourhtml 연결 티켓으로 원격 MCP를 등록하고, 프로젝트에 편집 가능한 시안을 게시·검증하거나 기존 프레임을 편집한다.
---

# drawyourhtml MCP 연결

처음 연결할 때는 drawyourhtml 앱의 `MCP AI 설정`에서 복사한 셋업 프롬프트로 ①부터 시작한다. 프롬프트의 **연결 티켓**(`dyh_tkt_…` 또는 `dyh_ptkt_…`)은 발급 후 5분 안에 1회만 쓸 수 있다. 이미 등록했거나 새 대화로 돌아왔다면 ④부터 확인한다.

- 프로젝트용 `dyh_ptkt_…` 프롬프트에는 연결 ID와 프로젝트 ID가 함께 들어 있다. 두 ID를 ②·④ 단계에서 확인한다.
- MCP 주소: `{{BASE_URL}}/mcp` (Streamable HTTP, `Authorization: Bearer <개인 토큰>`)
- 티켓 교환: `POST {{BASE_URL}}/api/v1/mcp/setup-tickets/redeem`

## 가드레일 (반드시 지킨다)

- 계정용 및 프로젝트용 티켓·토큰(`dyh_tkt_…`, `dyh_pat_…`, `dyh_ptkt_…`, `dyh_ppat_…`)을 채팅 답변·로그·커밋·저장소 파일에 **출력하거나 적지 않는다**. 명령 결과에서도 가린다.
- 토큰은 사용자 홈의 클라이언트 설정이나 환경 변수에만 둔다. 프로젝트 저장소(`.mcp.json`·`.codex/config.toml`·`.gemini/settings.json` 등 커밋되는 파일)에 원문을 넣지 않는다.
- Codex는 토큰을 **환경 변수**로 넣는다(설정 파일에 원문 금지).
- 티켓 교환은 한 번만 한다. 실패하면 다시 시도하지 말고 사용자에게 "앱에서 새 프롬프트를 복사해 달라"고 한다.
- `/mcp`는 클라이언트가 제공하는 **네이티브 MCP 도구**로만 사용한다. `curl`·PowerShell·직접 JSON-RPC로 조회·게시·편집을 우회하지 않는다. 이 서버는 무상태이며 레거시 `initialize`에도 `Mcp-Session-Id`를 발급하지 않는다. 세션 헤더가 없는 것은 정상이다. 셸 HTTP는 아래의 티켓 교환에만 사용한다.

## 절차 (상태 머신)

### ① 대상 에이전트 확인
이 문서를 읽는 **클라이언트 앱**을 확인한다. `Claude Code`, `Codex`, `Cursor`, `Gemini CLI`, `Antigravity IDE` 중 실제 실행 환경을 따른다. 프롬프트에 `Gemini`로 적혀 있으면 먼저 현재 에이전트의 실행 환경(`Antigravity IDE`인지 `Gemini CLI`인지)을 스스로 판별해 해당 설정 경로를 쓰고, 실행 환경으로도 둘을 구분할 수 없을 때만 티켓 교환 전에 사용자에게 묻는다.

### Codex 데스크톱 프로젝트 연결

Codex 앱의 프로젝트용 프롬프트는 공개 연결 확인 문구다. drawyourhtml의 같은 발급 화면에 있는 전체 연결 ID·HTTPS 주소와 티켓을 한 세트로 사용한다. 티켓은 사용자 개인 로컬 터미널의 숨김 입력에만 전달한다. 대화에서 티켓을 요청하지 않는다. macOS 교환·키체인 보관·등록·시작 명령은 [MCP-1 절차](https://github.com/choise-hun/drawyourhtml/blob/main/개발산출물/명세/MCP-1_구현명세.md#macos에서-교환등록시작)를 따른다.

- 새 티켓과 이전 연결 ID가 섞였거나 교환 응답의 전체 연결 ID·MCP 주소가 다르면 등록 전에 멈추고 앱에서 대상 발급 건을 확인한다. 응답 유실 시 앱의 연결 확인에서 소비 상태를 조회한다.
- 등록 누락이면 보관된 토큰으로 사용자 설정에 해당 별칭을 추가한다. 환경 변수 누락이면 시작 환경을 수정한다. 서버 인증 실패면 주소·변수 매핑과 앱의 폐기 상태를 확인한다.
- 키체인에 보관한 프로젝트 연결이 여러 개면 기존 연결과 새 연결을 같은 `launch` 명령에 모두 포함해 한 Codex 프로세스에 환경 변수를 넣는다.
- 등록은 있으나 도구가 없으면 짧은 별칭과 활성 설정·도구 필터를 확인한다. 등록과 인증을 바로잡은 뒤 Codex를 완전히 종료하고 토큰이 주입된 환경에서 재실행한다. 새 대화에서 기본 또는 충돌 시 사용한 12자리 접두사의 별칭으로 `get_project_context({})`를 호출한다. 전체 연결 ID와 신규 준비 상태 `unprovisioned`를 확인한다.
- 토큰을 보관한 연결은 재교환 없이 이어간다. 만료·폐기 또는 소비 후 토큰 유실 시 앱에서 해당 연결을 확인하고 새 발급 건을 사용한다.

### ② 기존 등록 확인 또는 티켓 교환
1. 계정용 별칭 `drawyourhtml`이 이미 등록돼 있으면 ④로 간다. 도구가 없으면 ③ 끝의 재개 절차를 따르고 기존 등록을 덮어쓰지 않는다.
2. 프로젝트용 연결은 **반드시 짧은 별칭 `dyh-<connectionId 첫 8자>`**(소문자 8자리, 예: `dyh-cd845667`, 12자; 앞 8자리가 다른 연결과 우연히 겹칠 때만 하이픈을 뺀 앞 12자 `dyh-<12자>`)를 사용한다.
   - **긴 별칭(`drawyourhtml-<전체 UUID>`, 49자) 사용 금지**: 클라이언트가 `mcp_<별칭>_get_project_context` 또는 `mcp__<별칭>__get_project_context`로 도구 이름을 조합할 때 LLM 함수명 상한(`^[a-zA-Z0-9_-]{1,64}$`, 64자)을 초과하여 `read_frame`(10자)만 남고 `get_project_context`를 포함한 나머지 7개 도구가 잘린다.
   - **기존 긴 별칭 자동 치유**: 설정 파일에 같은 `connectionId`(또는 앞 8자리가 일치하는 항목)가 과거 `drawyourhtml-<connectionId>`로 등록돼 있어 `read_frame`만 보이거나 `get_project_context`가 누락됐다면, **티켓을 다시 교환하지 말고** 기존 토큰을 그대로 유지한 채 설정 키만 `dyh-<connectionId 첫 8자>`로 바꾼 뒤 ③ 끝의 새로고침·재개 절차를 따른다.
   - 기존 계정용 서버(`drawyourhtml`)나 다른 연결의 별칭을 덮어쓰지 않는다. 해당 짧은 별칭이 이미 등록돼 있고 도구가 보이면 ④에서 ID를 확인한다. 등록돼 있는데 도구가 없으면 ③ 끝의 재개 절차를 따른다(티켓 재교환 금지).
3. 대상 별칭에 새 등록이 필요할 때만 티켓을 교환한다. `clientName`은 클라이언트 이름(1~60자)이다. 응답의 `token`은 변수에만 담고 화면에 출력하지 않는다. 프로젝트용 응답은 `connectionId`를 추가로 반환한다. 프롬프트의 연결 ID와 일치하는지 확인한 뒤 계속한다. 티켓을 도구 호출 기록에 남기지 않고 전달할 방법이 없으면, 사용자에게 로컬 셸에서 `<연결 티켓>`을 비공개로 입력해 아래 교환·등록 절차를 실행하도록 안내한다.

```bash
# DYH_SETUP_TICKET은 원문을 출력하지 않는 방식으로 이미 주입한 연결 티켓이다.
DYH_RES=$(printf '{"ticket":"%s","clientName":"Claude Code"}' "$DYH_SETUP_TICKET" |
  curl -sS --max-time 5 -X POST '{{BASE_URL}}/api/v1/mcp/setup-tickets/redeem' \
    -H 'Content-Type: application/json' --data-binary @-)
# 201 {"token":"dyh_pat_…","tokenId":"…","name":"Claude Code","mcpUrl":"{{BASE_URL}}/mcp"}
# 401 INVALID_TICKET = 만료·이미 사용 → 사용자에게 새 프롬프트를 요청. 409 TOKEN_LIMIT = 토큰 10개 → 앱에서 안 쓰는 토큰 폐기 요청
DYH_TOKEN=$(printf '%s' "$DYH_RES" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
```

Windows PowerShell에서는 위 Bash 코드를 그대로 실행하지 않는다. `ConvertTo-Json -Compress`로 요청을 만들고 UTF-8 바이트로 전달한다. 아래 명령은 **티켓 교환 한 번**에만 쓴다. 요청·응답을 출력하거나 셸 추적을 켜지 않는다.

```powershell
# $env:DYH_SETUP_TICKET은 원문을 출력하지 않는 방식으로 이미 주입한 연결 티켓이다.
$dyhJson = @{ ticket = $env:DYH_SETUP_TICKET; clientName = 'Antigravity IDE' } | ConvertTo-Json -Compress
$dyhResult = Invoke-RestMethod -Method Post -TimeoutSec 5 -ErrorAction Stop `
  -Uri '{{BASE_URL}}/api/v1/mcp/setup-tickets/redeem' `
  -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($dyhJson))
$dyhToken = $dyhResult.token
```

두 예시 모두 실행 전에 실제 클라이언트 이름을 넣는다. 타임아웃을 포함해 교환 결과를 확인할 수 없거나 토큰이 없으면 중단한다. `409 TOKEN_LIMIT`이면 먼저 앱에서 쓰지 않는 토큰을 폐기하도록 안내한다.

### ③ 클라이언트별 원격 MCP 등록

아래 예시의 `drawyourhtml`은 계정용 등록 이름이다. 프로젝트 연결에는 ②의 짧은 별칭 `dyh-<connectionId 첫 8자>`(예: `dyh-cd845667`)를 쓴다.
Codex 프로젝트 연결은 `DYH_MCP_TOKEN_<대문자 첫 8자>`(충돌 시 앞 12자)처럼 연결마다 별도 환경 변수 이름을 정하고,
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

**Gemini CLI** (사용자 범위 `~/.gemini/settings.json`):
```bash
gemini mcp add --transport http --scope user \
  --header "Authorization: Bearer $DYH_TOKEN" \
  drawyourhtml '{{BASE_URL}}/mcp'
```
`--scope user`를 빠뜨리면 저장소의 `.gemini/settings.json`에 기록되므로 반드시 지정한다.

**Antigravity IDE** (사용자 범위 `~/.gemini/config/mcp_config.json`): 에이전트 패널의 **MCP Servers → Manage MCP Servers → View raw config**에서 실제 설정 경로를 확인한다. 기존 JSON의 `mcpServers`에 짧은 별칭 `dyh-<connectionId 첫 8자>`만 추가(또는 과거 `drawyourhtml-<connectionId>` 키를 짧은 별칭으로 이름 변경)하고 다른 설정은 보존한다. 표준 키는 `"url"`이다(레거시 `"serverUrl"`도 호환). 사용자 홈 아래 설정을 쓰고 저장소의 `.agents/mcp_config.json`에는 토큰을 넣지 않는다. [Google Antigravity MCP 문서](https://antigravity.google/docs/mcp/?tab=ide)

```json
{
  "mcpServers": {
    "dyh-<connectionId 첫 8자>": {
      "url": "{{BASE_URL}}/mcp",
      "headers": {
        "Authorization": "Bearer <교환한 개인 토큰>"
      }
    }
  }
}
```

위 JSON은 프로젝트 연결 예시다. 계정 연결이면 별칭은 `drawyourhtml`이다.
Antigravity IDE에서 `mcp_config.json`에 등록된 서버 도구는 시스템 프롬프트 `<mcp_servers>`의 `Lazy:` 목록으로 노출되므로, Eager 도구 목록만 찾지 말고 `<mcp_servers>`에 대상 별칭과 `get_project_context`가 보이면 `call_mcp_tool(ServerName="dyh-<connectionId 첫 8자>", ToolName="get_project_context", Arguments={})`로 호출한다.

**그 밖**: Streamable HTTP 원격 서버로 URL과 `Authorization` 헤더를 등록하되, 서버 별칭은 반드시 `dyh-<connectionId 첫 8자>`(최대 16자 이내)로 둔다.

**등록 후 도구가 없으면 여기서 멈춘다.** 대상 별칭의 `list_projects`(계정) 또는 `get_project_context`(프로젝트 — Antigravity IDE는 `<mcp_servers>`의 `Lazy:` 목록 포함)가 현재 세션에 노출됐는지 확인한다. 같은 세션에서 설정 파일을 방금 수정했다면 클라이언트가 새 서버를 아직 로드하지 않은 상태이므로 셸 HTTP로 `/mcp`를 우회 호출하지 말고 아래 두 가지를 함께 안내한다:
1. **클라이언트별 MCP 새로고침 방법**: Antigravity IDE는 **MCP Servers → Manage MCP Servers → Refresh** 클릭 후 새 대화 시작, Claude Code는 `/mcp` 확인 또는 새 대화, Gemini CLI는 `/mcp refresh` 또는 새 대화, Codex·Cursor는 MCP 새로고침 또는 새 대화 시작.
2. **새 대화에 그대로 붙여 넣을 1줄 연결 확인 프롬프트**(티켓·토큰 원문 절대 제외):
   `drawyourhtml 프로젝트 MCP(별칭 dyh-<앞 8자>, 연결 ID <connectionId>[, 프로젝트 ID <projectId>])의 get_project_context를 호출해 연결을 완료해 줘.` (이어서 진행할 작업이나 접수한 게시 작업 ID가 있으면 그 뒤에 덧붙인다.)
새로고침 후에도 도구가 안 보이면 설정 파일의 별칭 길이가 16자 이하(`dyh-<앞 8자>`)인지와 클라이언트의 MCP 연결 상태를 확인한다. 도구가 보이면 ④로 돌아간다.

### ④ 연결 확인
- 계정용은 `list_projects`를 호출한다.
- 프로젝트용은 대상 별칭의 `get_project_context({})`를 호출한다. 기존 프로젝트라면 `state="bound"`와 예상한 `connectionId`·`projectId`를 모두 확인한다. 아직 프로젝트를 만들지 않은 신규 연결이라면 `state="unprovisioned"`와 `connectionId`를 확인한다. 새 대화를 시작하기 전에 첫 게시가 끝났다면 이미 알려진 프로젝트 ID 또는 앱의 `MCP AI 설정`에서 대상을 확인한다. `unavailable`이거나 ID가 다르면 여기서 중단하고 앱에서 연결과 권한을 확인한다. 접수한 게시 작업이 있다면 새로 게시하기 전에 해당 작업 ID의 상태부터 조회한다.

## 쓰는 법 (연결 뒤)

1. 프로젝트 연결은 `get_project_context` → `list_design_files` → `get_design_file({documentId})` 또는 `get_design_file({fileKey})` 순서로 정확한 파일과 프레임을 찾는다. 계정 연결은 기존 `list_projects` → `get_document(projectId)`를 쓴다. 확인한 키로 `read_frame(projectId, documentId, variantId, stateId)`를 호출한다.
2. `read_frame.scene`(scene/v1)으로 사용자가 바꾼 내용(`change`)을 보고, 고칠 때는 `read_frame.content`를 고쳐
   `update_frame(…, baseRevision = read_frame.revision, saveId = 새 UUID, content)`로 보낸다.
3. 규칙: `board`는 바꾸지 않는다. 새 리프는 `origin: "drawn"`, `source: null`. 색은 `#RRGGBB` 또는 `rgba(r,g,b,a)`. 이미지는 이 프로젝트에 이미 있는 `sha256:` 참조만 쓴다. 상세는 리소스 `dyh://schema/frame-content`.
4. `409 REVISION_CONFLICT`·`DOCUMENT_REPLACED`면 자동으로 덮어쓰지 말고 `read_frame`부터 다시 한다.
   `400 INVALID_INPUT`이면 `error.detail.path`를 고쳐 다시 보낸다.
5. AI가 쓴 내용은 앱의 버전 이력에 `AI` 표시로 남고, 사용자는 언제든 이전 버전으로 복원할 수 있다. 사용자는 브라우저로 돌아오면 바뀐 내용을 본다.


## 시안 게시 (반드시 이 순서로 진행)

### 기존 시안을 옮기거나 고칠 때 먼저 할 일

1. **원본을 연다.** 사용자가 지정한 HTML·이미지·보드의 경로 또는 문서 ID와 리비전을 실제로 확인한다. 기존 보드라면 `get_design_file`과 대상 `read_frame`을 호출한다. 브라우저용 HTML이면 파일 내용과 해당 폭·상태에서 렌더된 화면을 확인한다. 원본이 누락됐거나 어느 버전인지 확정할 수 없으면 필요한 파일·링크·리비전을 요청하고 변환·게시를 멈춘다.
2. **원본과 작업물을 분리한다.** 원본 HTML은 읽기 전용으로 두고 별도 경로에 변환본을 만든다. 추적되지 않은 파일도 덮어쓰지 않는다. 수정 요청이면 최신 보드 리비전과 변경 대상 프레임을 확인한다.
3. **화면의 대응을 먼저 적는다.** `원본 화면·폭·상태 → 대상 파일과 후보/상태`를 기록한다. 각 화면에서 그대로 가져갈 영역 순서·배치, 제목·라벨, 아이콘, 없어지면 안 되는 버튼·링크와 도착 상태를 짚는다. 문서용 설명이나 스크립트를 걷어낼 때는 실제 화면·문구·동작을 유지한다. 원본에 없는 후보나 상태를 규격에 맞추려고 만들어야 하거나 원본 폭·상태들을 그대로 대응시킬 수 없으면, 사용자에게 필요한 결정을 확인한 후 작업한다.
4. **수정 지적을 받으면 같은 원본으로 돌아간다.** 사용자가 본 파일·리비전·프레임과 문제 요소부터 찾는다. 원본 HTML, 변환한 HTML, 앱 보드 출력을 순서대로 대조한다. 변환 HTML에서 이미 달라졌으면 원본에서 해당 부분만 다시 옮긴다. HTML은 같은데 앱에서 깨지면 해당 프레임의 저장 노드와 실제 앱 출력을 확인하고 원인을 좁힌다. 새 디자인을 추정해서 그리거나 같은 증상의 보드를 반복 게시하지 않는다.

### HTML 작성부터 게시 결과 확인까지

1. **의도한 구조를 정한다.** 후보나 여러 상태가 있으면 `expectedKind:"spec"`을 지정하고, 게시 전에 후보별 `(variantId, stateId)` 목록을 적어 둔다. 사용자가 실제로 한 장을 원할 때는 `expectedKind:"single"`과 `single/default`를 사용한다.
2. **캔버스용 정적 HTML을 만든다.** 화면에 실제로 보일 UI만 담는다. `<script>`, `onclick` 등의 인라인 이벤트, JS 테마·후보 토글, 문서용 설명 표·참고 자료는 넣지 않는다. 기본·빈 상태·오류·다크 등의 상태를 별도 정적 프레임으로 만든다. 파일 전체에 공통 선언 폭 하나를 사용한다. 데스크톱과 모바일처럼 실제 폭이 달라야 하면 폭별 파일로 준비한다.
3. **원본을 유지하는 작업은 게시 전에 실제 앱에서 비교한다.** 변환본을 drawyourhtml에서 임시 로컬 가져오기로 열거나 같은 변환본의 앱 PNG를 내보낸다. 원본 HTML 스크린샷, 변환 HTML 스크린샷, 실제 앱 보드 또는 내보낸 PNG의 대응 프레임을 같은 폭으로 비교한다. 최초 게시와 재게시 모두 적용한다. 앱 출력을 볼 수 없으면 어느 프레임을 확인할 수 없는지 알리고 게시를 보류한다. 배치·줄바꿈·잘림, 원본 버튼·라벨·아이콘·상태의 누락이 있으면 고치거나 앱 변환 제약을 설명하고 사용자 결정을 받는다.
4. **대상과 형식을 확인하고 게시한다.** `publish_design`에 검증한 HTML 원문, `expectedKind`와 새 작업 UUID를 보낸다. 새 파일은 `intent:"create", fileKey, title`을 쓴다. 기존 파일은 최신 `get_design_file` 결과의 문서 종류와 리비전을 확인하고 `intent:"revise", documentId, baseDocumentRevision, frames:[{variantId,stateId}]`로 변경할 상태만 지정한다. 기존 파일 종류를 `revise`로 바꿀 수 없다.
5. **작업 상태와 저장 구조를 확인한다.** `get_publish_status({operationId})`를 2초 이상 간격으로 호출한다. 2분 동안 종결 상태가 없거나 호출 응답을 잃으면 작업 ID와 마지막 상태를 남기고 같은 ID로 조회를 재개한다. 응답 유실로 동일한 게시 요청을 재전송해야 하면 ID와 인자를 그대로 쓴다. `cancel_publish({operationId})`는 진행 중인 작업을 취소할 때 사용한다. `succeeded`이면 반환된 `documentId`로 `get_design_file({documentId})`을 호출한다. 문서 리비전과 `file.kind`·`specVersion`·`variants`·`frames`의 후보·상태 키를 기대값과 대조한다. 표준 파일은 `spec`·`1`·A/B/C 후보이고, 단일 파일은 `single`·`null`·후보 없음·`single/default`다.
6. **사용자가 보는 결과를 확인한 뒤 보고한다.** `openUrl`에서 새로 만든 프레임 또는 변경 프레임을 각각 열어 원본과 다시 비교한다. 재게시하면 변경 대상과 보존 대상 프레임을 확인한다. `read_frame`으로 의심 요소의 텍스트 개행·좌표·크기를 확인할 수 있다. 예를 들어 한 줄 아이콘·라벨이 있는 버튼은 앱에서 둘 다 같은 줄에 있고 테두리 안에 들어오는지 본다. `succeeded`, 프레임 수, 경고 0건은 저장 확인의 근거다. 원격 보드를 열 수 없다면 게시 사실, 실제로 비교한 화면, 아직 비교하지 못한 프레임을 각각 알린다. 완료 보고에는 확인한 보드 리비전, 프레임, 남은 차이와 `openUrl`을 적는다.

**실패 시 행동:** `failed`이면 `error.code/message/detail`을 읽는다. HTML 검증 오류의 원인을 고쳤을 때만 새 UUID로 수정 입력을 한 번 제출한다. 같은 오류가 다시 나오거나 원인이 불명확하면 멈추고 확인한 내용을 알린다. `cancelled`, 권한 오류, 파일 키·리비전 충돌에는 자동 재게시하지 않는다. 이미 `succeeded`인데 구조가 다르면 완료로 보고하지 않는다. 실제 파일과 리비전을 확인하고, 종류 변경이나 추가 파일 생성이 필요한 경우 사용자에게 알린다.

### dyh-spec v1 최소 예시

- `body` 바로 아래에 A·B·C `section`을 그 순서로 둔다. 추천은 정확히 하나다. 후보마다 `default`가 필수이며 상태는 후보당 1~4개다. 상태 `div`는 후보의 직접 자식이고 라벨과 고유한 소문자 상태 ID가 필요하다.
- 상태는 숨기지 않고 선언 폭과 같은 CSS 폭으로 렌더한다. 모달·시트는 `data-dyh-kind="overlay"`와 같은 후보의 `data-dyh-base="default"` 등 실제 기반 상태 ID를 지정한다. 앱이 기반 화면을 깔아 주므로 오버레이 내용만 그린다. 버튼·링크 전환은 `data-dyh-goto`, 토스트는 `data-dyh-toast`를 쓴다. 외부 리소스, 숨은 프레임, `position:fixed`·`sticky`, `vh` 단위는 쓰지 않는다.

```html
<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <style>
    body { margin: 0; }
    [data-dyh-state] { position: relative; width: 390px; min-height: 240px; overflow: hidden; }
  </style>
</head>
<body data-dyh-spec="1" data-dyh-width="390">
  <section data-dyh-variant="A" data-dyh-label="목록형" data-dyh-recommended>
    <div data-dyh-state="default" data-dyh-state-label="기본">
      <h1>내 메모</h1><button data-dyh-goto="empty">보관함</button>
    </div>
    <div data-dyh-state="empty" data-dyh-state-label="빈 보관함">
      <p>보관한 메모가 없어요.</p><button data-dyh-goto="default">메모로 돌아가기</button>
    </div>
  </section>
  <section data-dyh-variant="B" data-dyh-label="카드형">
    <div data-dyh-state="default" data-dyh-state-label="기본"><h1>최근 메모</h1></div>
  </section>
  <section data-dyh-variant="C" data-dyh-label="보드형">
    <div data-dyh-state="default" data-dyh-state-label="기본"><h1>메모 보드</h1></div>
  </section>
</body>
</html>
```

이 예시의 기대 결과는 `specVersion:1`, 후보 A·B·C, 프레임 `A/default`, `A/empty`, `B/default`, `C/default`다.
