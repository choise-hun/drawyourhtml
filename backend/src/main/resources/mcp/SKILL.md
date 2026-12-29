---
name: drawyourhtml-mcp
description: 연결된 drawyourhtml 원격 MCP 서버(drawyourhtml)로 프로젝트와 시안 파일을 조회·편집하고, 정적 HTML 시안을 게시·검증한다.
---

# drawyourhtml MCP 사용 가이드

이 문서는 `drawyourhtml` 원격 MCP 서버의 연결 준비와 시안 조회·수정·게시 절차를 정의한다.

## 가드레일 (반드시 지킨다)

- 개인 액세스 토큰(`dyh_pat_…`)을 채팅 답변·로그·커밋·저장소 파일에 **출력하거나 기록하지 않는다.**
- `/mcp`는 클라이언트가 제공하는 **네이티브 MCP 도구**(`drawyourhtml` 서버)로만 호출한다. `curl`·PowerShell·직접 JSON-RPC로 조회·게시·편집을 우회하지 않는다.

## MCP 인증 설정 지원

1. 연결 요청을 받으면 아래의 네이티브 도구 조회부터 시도한다. 도구 미등록 또는 인증 실패(401)라면 현재 클라이언트와 대상 서버(`{{BASE_URL}}/mcp`)를 확인한다. 지연 로딩, 네트워크 장애, 권한 부족(403), 빈 프로젝트 목록만으로 토큰을 다시 만들도록 안내하지 않는다.
2. 사용 중인 drawyourhtml 웹앱에서 계정 메뉴 → **MCP AI 설정**을 열고 발급 전에 멈춘다. 웹앱 주소는 확인된 운영 주소를 쓴다. API 주소에서 추측하지 않는다. 로그인이 필요하거나 화면을 열 수 없으면 사용자가 직접 갈 수 있도록 메뉴 경로를 알려 준다.
3. 토큰을 표시하기 전에 아래 표에서 현재 클라이언트에 해당하는 작업만 준비한다. AI는 설정 파일을 수정하지 않는다. 파일이 있으면 로컬에서 표 머리글이나 키를 찾아 **행 번호만** 반환하게 한다. 일치하는 줄의 내용, 주변 줄, 파일 전체를 출력하지 않는다. 기본 경로보다 실제 활성 프로필을 우선한다.

| 클라이언트 | AI가 준비할 위치 | 사용자가 직접 할 일 |
| --- | --- | --- |
| Codex | `~/.codex/config.toml`의 `[mcp_servers.drawyourhtml]` 표. 검색어는 `mcp_servers.drawyourhtml` | Codex 탭 설정으로 해당 표만 교체한다. 기존 인증 방식과 중복되지 않게 하고 다음 표는 보존한다. 표가 없으면 끝에 추가한다. |
| Cursor | `~/.cursor/mcp.json`의 `mcpServers` 아래 `drawyourhtml` | Cursor 탭의 항목만 추가하거나 교체한다. 다른 서버와 JSON 구문을 유지한다. |
| Claude Code | 새 터미널을 연다(`claude mcp add` 방식). | 발급 화면의 등록 명령을 직접 실행한다. 기존 등록이 있으면 같은 이름과 범위를 확인한 뒤 사용자가 갱신한다. |
| Antigravity | 기본은 새 터미널이다(`agy mcp add` 방식). JSON 방식은 `~/.gemini/config/mcp_config.json`의 `mcpServers` 아래 `drawyourhtml`을 연다. | 등록 명령을 직접 실행하거나 보조 JSON 항목만 추가·교체한다. 한 방식만 사용한다. |

4. 발급 전에 다음 중 한 가지를 준비한다. 창을 제어할 수 없거나 대상과 포커스를 안전하게 확인할 수 없으면 키를 보내지 않는다. 준비하지 못한 단계와 수동으로 열 위치·검색어 또는 터미널 사용법을 짧게 알린다.
   - **파일** — 행 번호는 매번 구해 사용자의 편집기로 연다(VS Code 예시 `code -g "$file:$line"`). 대상 파일에서 찾기(macOS `⌘F`, Windows·Linux `Ctrl+F`)를 열고 검색란의 기존 내용을 전체 선택한 뒤 표의 검색어를 직접 입력한다. 정규식은 끈다. JSON은 `drawyourhtml`을 찾아 `mcpServers`의 직접 하위 키에 맞춘다. 여러 결과가 있으면 확인한 행으로 맞춘다. `Esc`로 찾기를 닫아 본문에 포커스를 돌리고 해당 설정이 보이게 둔다. 선택된 검색어 위에 설정 전체를 덮어쓰지 않도록 교체 범위를 알려 준다.
   - **새 항목** — Codex는 파일 끝, JSON은 `mcpServers`를 찾아 그 객체에 추가할 위치를 열어 둔다. 상위 키도 없으면 최상위 객체를 안내한다. 파일이 없으면 상위 폴더를 열어 사용자가 만들도록 한다.
   - **명령** — 사용자의 로컬 터미널에 새 창이나 탭을 열고 셸 초기화가 끝나면 **빈 프롬프트**에 입력 포커스를 둔다. 사용자가 돌아와 전체 명령을 한 번에 붙여넣도록 명령 접두어도 입력하지 않는다. 기존 작업 중인 셸이나 AI가 출력을 수집하는 터미널은 사용하지 않는다.
   - **노출 방지** — 기존 자격 증명이 있을 수 있다. 준비 중에도 파일 본문·검색 결과·화면을 수집하지 말고 창과 포커스 정보만 사용한다. 안전한 검색이 불가능하면 행 이동까지만 수행하고 그 사실을 알린다.
5. **여기서 사용자에게 넘긴다.** 토큰 발급·복사·입력·저장과 등록 명령 실행은 사용자가 직접 한다. 발급 후 해당 탭을 선택하도록 안내한다. AI는 토큰 값을 읽거나 요청하지 않는다. 클립보드·환경변수·화면 캡처·터미널 기록으로도 확인하지 않는다. 비밀값이 보이는 화면을 다시 관찰하지 않는다.
6. 사용자가 저장과 클라이언트 새로고침 또는 재시작을 마치면 새 연결에서 `list_projects({})`로 검증한다. 빈 목록도 조회 성공이다. 도구가 계속 없거나 401이면 연결 미완료로 보고하고 대상 주소와 설정 적용 여부만 확인한다. 인증 확인을 위해 프로젝트나 시안을 만들지 않는다.

## 연결 확인

1. `list_projects({})`를 호출해 접근 가능한 프로젝트 목록과 역할을 확인한다.
   - Antigravity IDE에서는 도구가 시스템 프롬프트 `<mcp_servers>`의 `Lazy:` 목록에만 보일 수 있다. 그때는 `call_mcp_tool(ServerName="drawyourhtml", ToolName="list_projects", Arguments={})`로 호출한다.
2. 대상 프로젝트가 이미 있으면 해당 `projectId`를 이후 모든 도구 호출에 명시한다.
3. 새 프로젝트를 만들어 첫 시안을 게시해야 하면 `publish_design`에 `projectName`을 지정한다(또는 기존 프로젝트 `projectId`를 지정한다).

## 기존 프레임 읽기·수정

1. `list_projects({})` → `list_design_files({ projectId })` → `get_design_file({ projectId, documentId | fileKey })` 순서로 대상 파일과 프레임 키를 찾는다.
2. `read_frame({ projectId, documentId, variantId, stateId })`로 현재 상태(`scene`, `content`, `revision`)를 읽는다.
3. `read_frame.scene`(scene/v1)으로 사용자가 바꾼 내용(`change`)을 확인하고, `read_frame.content`를 수정해 `update_frame({ projectId, documentId, variantId, stateId, baseRevision: read_frame.revision, saveId: 새 UUID, content })`로 보낸다.
4. 규칙: `board`는 바꾸지 않는다. 새 리프는 `origin: "drawn"`, `source: null`. 색은 `#RRGGBB` 또는 `rgba(r,g,b,a)`. 이미지는 해당 프로젝트에 이미 있는 `sha256:` 참조만 쓴다. 상세 스키마는 리소스 `dyh://schema/frame-content`를 따른다.
5. `409 REVISION_CONFLICT`이면 자동으로 덮어쓰지 말고 `read_frame`부터 다시 수행한다. `404`이면 파일·프로젝트가 없거나 접근할 수 없으므로 `list_design_files`로 대상을 다시 확인한다. `400 INVALID_INPUT`이면 `error.detail.path`를 고쳐 다시 보낸다.
6. AI가 저장한 내용은 앱의 버전 이력에 `AI` 표시로 남으며, 사용자는 언제든 이전 버전으로 복원할 수 있다.

## 시안 게시 (반드시 이 순서로 진행)

### 기존 시안을 옮기거나 고칠 때 먼저 할 일

1. **원본을 연다.** 사용자가 지정한 HTML·이미지·보드의 경로 또는 문서 ID와 리비전을 실제로 확인한다. 기존 보드라면 `get_design_file`과 대상 `read_frame`을 호출한다. 원본이 누락됐거나 버전을 확정할 수 없으면 변환·게시를 멈추고 확인을 요청한다.
2. **원본과 작업물을 분리한다.** 원본 HTML은 읽기 전용으로 두고 별도 경로에 변환본을 만든다. 추적되지 않은 파일도 덮어쓰지 않는다.
3. **화면 대응을 먼저 적는다.** `원본 화면·폭·상태 → 대상 파일과 후보/상태`를 정리한다. 문서용 설명이나 스크립트를 걷어낼 때도 실제 화면의 영역 배치·제목·라벨·아이콘·버튼·도착 상태를 유지한다.
4. **수정 지적을 받으면 같은 원본으로 돌아간다.** 원본 HTML, 변환 HTML, 앱 보드 출력을 순서대로 대조해 원인을 좁히며, 추정으로 새 디자인을 그리거나 같은 증상의 보드를 반복 게시하지 않는다.

### HTML 작성부터 게시 결과 확인까지

1. **의도한 구조를 정한다.** 후보나 여러 상태가 있으면 `expectedKind: "spec"`, 한 장이면 `expectedKind: "single"`과 `single/default`를 사용한다.
2. **캔버스용 정적 HTML을 만든다.** 화면에 실제로 보일 UI만 담는다. `<script>`, `onclick` 등 인라인 이벤트, JS 테마·후보 토글, 문서용 설명 표는 넣지 않는다. 기본·빈 상태·오류·다크 등의 상태는 별도 정적 프레임으로 만들고, 파일 전체에 공통 선언 폭 하나를 사용한다.
3. **원본을 유지하는 작업은 게시 전에 실제 앱에서 비교한다.** 변환본을 drawyourhtml 임시 로컬 가져오기로 열거나 앱 PNG로 내보내 원본 스크린샷과 같은 폭으로 비교한다.
4. **대상과 형식을 확인하고 게시한다.** `publish_design`에 `projectId`(기존 프로젝트) 또는 `projectName`(신규 프로젝트), 검증한 `html`, `expectedKind`, 새 `operationId`(UUID)를 보낸다.
   - `projectName`은 `intent: "create"`일 때만 쓴다. 같은 이름의 프로젝트가 있어도 새 프로젝트가 생기므로, 기존 프로젝트에 넣으려면 `list_projects`로 찾은 `projectId`를 쓴다. `projectId`와 `projectName`은 함께 보내지 않는다.
   - 새 파일: `intent: "create"`, `fileKey`, `title` 필수
   - 기존 파일 수정: 최신 `get_design_file`로 종류·리비전을 확인한 뒤 `intent: "revise"`, `documentId`, `baseDocumentRevision`, `frames: [{ variantId, stateId }]` 지정 (기존 파일 종류 변경 불가)
5. **작업 상태와 저장 구조를 확인한다.** `get_publish_status({ operationId })`를 2초 이상 간격으로 조회한다. 중단이 필요하면 `cancel_publish({ operationId })`를 호출한다. `succeeded`이면 반환된 `projectId`·`documentId`로 `get_design_file`을 호출해 리비전·`file.kind`·`specVersion`·`variants`·`frames`가 기대값과 일치하는지 확인한다.
6. **결과를 확인한 뒤 보고한다.** `openUrl`에서 생성·변경 프레임을 확인하고, 보드 리비전·프레임·남은 차이·`openUrl`을 함께 보고한다.

**실패 시 행동:** `failed`이면 `error.code/message/detail`을 읽고 HTML 검증 오류 원인을 고친 경우에만 새 UUID로 한 번 재시도한다. 같은 오류가 반복되거나 권한 오류·충돌(`cancelled`, `CONFLICT`)이면 자동 재게시하지 않고 멈춘다.

### dyh-spec v1 최소 예시

- `body` 바로 아래에 A·B·C `section`을 순서대로 두고, 추천(`data-dyh-recommended`)은 정확히 하나다.
- 후보마다 `default`가 필수이며 상태는 후보당 1~4개다. 상태 `div`는 후보의 직접 자식이고 고유한 소문자 상태 ID와 라벨이 필요하다.
- 모달·시트는 `data-dyh-kind="overlay"`와 `data-dyh-base="<기반 상태 ID>"`를 지정한다. 전환은 `data-dyh-goto`, 토스트는 `data-dyh-toast`를 쓴다. 외부 리소스, 숨은 프레임, `position:fixed`·`sticky`, `vh` 단위는 쓰지 않는다.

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
