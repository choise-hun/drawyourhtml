---
name: drawyourhtml-mcp
description: 연결된 drawyourhtml 원격 MCP 서버(drawyourhtml)로 프로젝트와 시안 파일을 조회·편집하고, 정적 HTML 시안을 게시·검증한다.
---

# drawyourhtml MCP 사용 가이드

이 문서는 사용자의 AI 클라이언트에 `drawyourhtml` 원격 MCP 서버(`{{BASE_URL}}/mcp`)가 이미 등록된 상태에서 시안을 조회·수정·게시하는 규칙을 정의한다.

- 서버 등록과 개인 토큰(`dyh_pat_…`) 설정은 사용자가 drawyourhtml 앱의 `MCP AI 설정` 화면에서 직접 완료한다.
- AI 에이전트는 토큰 발급이나 사용자 홈의 클라이언트 설정 파일 편집을 수행하지 않는다. 등록은 사용자가 앱에서 복사한 1줄 명령·설정으로 직접 한다.

## 가드레일 (반드시 지킨다)

- 개인 액세스 토큰(`dyh_pat_…`)을 채팅 답변·로그·커밋·저장소 파일에 **출력하거나 기록하지 않는다.**
- `/mcp`는 클라이언트가 제공하는 **네이티브 MCP 도구**(`drawyourhtml` 서버)로만 호출한다. `curl`·PowerShell·직접 JSON-RPC로 조회·게시·편집을 우회하지 않는다.
- `drawyourhtml` 서버의 도구가 현재 세션에 보이지 않으면 설정 파일을 직접 수정하지 말고, 사용자에게 **"drawyourhtml 앱 → MCP AI 설정에서 1줄 등록 명령을 실행한 뒤 클라이언트를 새로고침(또는 새 대화 시작)해 달라"**고 안내하고 멈춘다.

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
