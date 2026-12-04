# F6-2 구현 명세 — 버전 이력 보기·복원 + MCP AI 연동

- **상태:** **E0~E6 확정(2026-12-05)** — E0~E5 추천대로, E6 시안 후보 A(오른쪽 패널) 채택([시안](../시안/F6-2_버전이력_시안.html)). F6-2 구현 가능.
- **선행:** F6-1 [PR #30](https://github.com/choise-hun/drawyourhtml/pull/30) 머지 `3c05f91`(확인함). F5 관문 DEF-027은 이 명세와 같은 브랜치에서 종결했다(§0.2).
- **근거:** [F5 기획](F5_클라우드AI_기획.md) D2·D3·D4·D6·D9·§4.0-1·§4.2, [F5-2 명세](F5-2_구현명세.md) W12·W14·W19·§4, [요구사항](../요구사항.md) FR-CLD-04·FR-MCP-01~03·§5(scene/v1), [표준 시안 규격](../표준_시안_규격.md), [F5 시안](../시안/F5_시안.html) 정할 것 5(D 채택)·예외 장면 5·7, [F6-1 명세](F6-1_상단탭_홈_구현명세.md) D3(`버전 이력 보기` 예약 자리).
- **범위 한 줄:** 프레임 revision 이력을 보고 이전 상태로 복원하는 API·화면, 그리고 사용자 AI(Claude Code·Codex·Cursor)가 MCP로 프로젝트를 읽고 프레임을 고쳐 쓰는 서버(PAT·`setup_ticket`·`SKILL.md`)와 `MCP AI 설정` 화면.

## 0. 전제

### 0.1 Pre-flight (직접 열어 확인한 것만)

| # | 확인한 사실 | 이 명세에 주는 영향 |
| --- | --- | --- |
| P1 | `WorkspaceService.kt:451-544` `saveFrame`이 프로젝트 행 잠금 → revision 비교 → W12 스냅샷 → `UPDATE frames`를 한 트랜잭션에서 한다. 스냅샷 조건의 ④는 `f[writeSource] != SOURCE_USER`(`:498`)로 **이번 쓰기가 늘 user라고 가정**하고, 쓰는 값도 `SOURCE_USER` 고정(`:537`). 상수 `HISTORY_KEEP = 20`, `SNAPSHOT_INTERVAL = 10분`(`:160-161`) | AI 쓰기·복원은 같은 함수를 `source`·스냅샷 강제 인자로 일반화해 쓴다(새 저장 경로 금지 — 잠금 순서·W18 상한·W9 재생을 그대로 물려받는다). ④는 "직전 source ≠ 이번 source"로 고친다 |
| P2 | `frame_history`(V3, F5-2 §4.1)는 덮어쓰이기 직전 본문·`source`·`author_id`·`created_at`을 프레임 키별로 최근 20개 보관한다. 목록·복원 API는 F5-2에서 범위 밖으로 남겼다(W12) | 새 테이블 없이 R17~R19만 더한다 |
| P3 | `AuthPlugin.kt:26-31` `acceptPat` 설정, `:55-62` `dyh_pat_` 접두면 `UserService.verifyPat`(`UserService.kt:66-96`: 해시 조회·폐기·만료 같은 401, `last_used_at` 60초 간격 원자 갱신). PAT를 받는 경로는 지금 `/api/v1/me`(`MeRoutes.kt:26`)뿐, 작업공간은 `acceptPat = false`(`WorkspaceRoutes.kt:76`) | MCP 경로만 PAT를 받는다. 작업공간 REST는 계속 JWT 전용(W19 유지) |
| P4 | `personal_access_tokens`(V2): `token_hash` SHA-256 UNIQUE, `token_hint`, `scope IN ('mcp')`, `expires_at`·`last_used_at`·`revoked_at`. `PatTokens.generate()`가 `dyh_pat_`+43자를 만들고 원문은 발급 응답에서 한 번만 보이도록 설계돼 있다(`PatTokens.kt:14-34`). 발급·폐기 API는 아직 없다 | 발급·목록·폐기 API(T1~T3)와 티켓 교환(T5)만 더한다. 기존 열 재사용 |
| P5 | `FrameContent.kt:51` `validateFrame`·`:86` `validateLeaves`는 W14 구조(키 집합·참조·dataURL 금지·개수 상한)만 본다. 리프 세부 필드는 검사하지 않는다(W14 "F6에서 scene/v1 검증기와 함께") | AI 쓰기에만 리프 세부 검증(§4)을 더한다. 사용자 REST 저장(R9) 규칙은 바꾸지 않는다 |
| P6 | 클라이언트 수신 검증 `cloud/content.ts:85`(`LEAF_KEYS`)·`:119-157`(`leafFrom`: id·kind·name·origin·bbox(회전 포함)·style 객체·text 객체/null·source·groupId·dataURL 키 금지·참조→R12). 저장용 리프 모양은 `store/serialize.ts:29-42`, 모델은 `model.ts:1-75` | 서버 AI 쓰기 검증은 클라이언트가 렌더 전에 받는 규칙보다 **엄격하거나 같아야** 한다(서버 통과 → 앱 거절이 없어야 함). 패리티 테스트로 고정(§7 M6) |
| P7 | `export/scene.mjs`(146줄)가 scene/v1을 만든다: `differences`(허용 오차 0.5px)·`groupsOf`·`removed`·`z` 정렬 | AI 읽기(§3.4 `read_frame`)는 같은 의미를 서버(Kotlin)에서 만든다. 같은 입력 픽스처로 두 구현 결과를 비교한다 |
| P8 | 앱의 원격 갱신 계기는 `online` 이벤트(`sync.ts:185`)·프로젝트 재진입·파츠 탭 진입뿐. 실시간 채널은 F7 | AI가 쓴 revision을 앱이 보려면 창 복귀 갱신이 필요하다(E5) |
| P9 | 계정 메뉴는 `로그아웃` 1항목뿐(`CloudControls.tsx:81-112`). 프로젝트 메뉴의 `버전 이력 보기`는 F6-1 D3에서 자리만 예약(F6-1 명세 §3.3 행 5) | 화면 진입점은 이미 정해진 자리를 쓴다(새 버튼 추가 없음) |
| P10 | 공식 문서(2026-12-05 열람): MCP 현행 규격 **2026-07-28**은 Streamable HTTP에서 세션·GET 스트림·`initialize` 핸드셰이크를 없앤 무상태 코어이고, 모든 POST에 `MCP-Protocol-Version`·`Mcp-Method`·`Mcp-Name` 헤더를 요구한다. 옛 HTTP+SSE 전송은 폐지 예정. 공식 Kotlin SDK는 `io.modelcontextprotocol:kotlin-sdk-server`(최신 0.16.0, Ktor 엔진은 직접 추가, Streamable HTTP·무상태 변형 제공). Claude Code는 `claude mcp add --transport http <name> <url> --header "Authorization: Bearer …"`, Codex는 `config.toml`의 `url` + `bearer_token_env_var`(또는 `codex mcp add --bearer-token-env-var`) | 기획의 "MCP SSE"는 **Streamable HTTP**로 바꾼다(E2). SDK가 지원하는 규격 판·Ktor 3.6.2 호환은 구현 첫 행동에서 확인(§9) |

### 0.2 DEF-027 종결 (F5 관문 §1, 기한 "F6-2 구현 착수 전")

- **재현:** `test/e2e/cloud.spec.js` `DEF-027: R12·R14 404 …`·`DEF-027: 갱신 중 프레임 자산 R12만 404 …` 두 테스트가 수정 전 코드에서 실패했다(썸네일 404를 재렌더마다 다시 요청, R3 확인·R13 갱신 없음, 갱신 중 R12 404 뒤 R3·R6 재계획 없음).
- **수정(`5dfcfe0`):** `cloud/sync.ts` 자산 리더의 R12 404 → R3(`checkGone`), `loadPart`의 R14 404 → R3, `readDocument`·`refreshDocument`의 R8·R12 404 → R6부터 재계획(계속 없으면 그 404로 실패, 전체 정리는 R3 계약 404만). `store/session.ts` 원격 썸네일 404는 같은 썸네일을 다시 묻지 않고 R13 갱신, 파츠 놓기 404도 R13 갱신으로 그 파츠만 목록에서 뺀다.
- **확인:** 두 테스트 수정 후 통과(3회 반복 6/6), `npm test` 57/57, `npx tsc --noEmit -p .` 통과, 전체 E2E `npx playwright test` 151/151. R3 200이면 프로젝트·프레임 IDB 바이트 동일·남은 파츠 보존, R3 404면 깨끗한 프로젝트만 기기에서 정리됨을 단언했다.

## 1. 결정 (E표 — 2026-12-05 사용자 확정: E0~E6 추천대로)

| ID | 결정 | 확정값 | 이유 |
| --- | --- | --- | --- |
| E0 | Step 구성 | **여정 기준 2개:** F6-2 = 버전 이력 보기·복원(서버 R17~R19 + 화면) / F6-3 = AI 연동(PAT·티켓·MCP·`SKILL.md` + `MCP AI 설정` 창·첫 실행 안내). 이 문서 하나가 두 Step의 계약을 모두 고정하고 §2에 Step별 범위를 나눈다 | 협업 §1.2: 독립 여정 2개(덮어쓴 작업 되돌리기 / AI 연결·쓰기)를 한 Step에 묶지 않는다. 각 Step은 여정 하나라 크기 상한을 넘어도 더 쪼개지 않는다(사용자 지시 — Step 분리 최소화). F6 전체 3 Step(≤4). 이력을 먼저 하면 AI 쓰기가 들어올 때 복원 수단이 이미 있다(D4) |
| E1 | AI 쓰기 형식 | **① 프레임 본문 수정**: AI가 `read_frame`으로 받은 본문(`FrameContent`)을 고쳐 `update_frame`으로 보낸다. 서버가 리프까지 검증(D3)하고 `source=ai` 새 revision으로 저장 → 앱은 기존 동기화(R6/R8)로 받는다. 이미지 자산은 그 프로젝트에 이미 있는 참조만 쓸 수 있다 | 승인된 D2·D3·D4·FR-MCP-02("프레임을 보내면 스키마 검증")와 그대로 맞고, 서버가 HTML을 렌더할 수 없어도 된다. 기존 이력(W12)·충돌 창(D1)·동기화가 그대로 쓰인다. **② HTML(dyh-spec) 제출 → 앱이 가져오기**는 브라우저 렌더가 필요하고 문서 교체(R7)가 이력을 지워 D4와 충돌하므로 대기 목록(새 W-ID)으로 미룬다 |
| E2 | MCP 전송·구현 | Streamable HTTP 한 경로 `POST /mcp`(무상태, JSON 응답). 공식 `kotlin-sdk-server` 사용, 구현 첫 행동에서 SDK가 2026-07-28과 직전 판(2025-11-25)을 협상하는지·Ktor 3.6.2와 맞는지 확인하고, 안 맞으면 JSON-RPC 수기 구현(같은 계약)으로 바꾼다 | 기획의 SSE는 폐지 예정 전송이다(P10). 클라이언트 3종 모두 HTTP 원격 서버 등록을 지원한다. 무상태라 Cloud Run `max-instances=1`(F5-1 C2) 제약과 무관 |
| E3 | AI 읽기 형식 | `read_frame`이 **scene/v1(요구사항 §5) + 쓰기용 `content` + `revision`**을 함께 준다. scene/v1은 서버가 만든다(`scene.mjs` 의미를 Kotlin으로, 픽스처 패리티). PNG는 주지 않고 배경 원본 이미지는 Resource로 받을 수 있다 | 사용자가 내보내 붙여 넣던 것과 같은 계약이라 `SKILL.md`·표준 시안 규격이 그대로 통한다. 서버는 캔버스 합성 PNG를 만들 수 없다(브라우저 렌더) |
| E4 | PAT 수명·개수 | 만료 없음(폐기로 관리), 사용자당 활성 10개 상한(넘으면 409 `TOKEN_LIMIT`), 목록에 이름·힌트·만든 때·마지막 사용 표시 | AI 클라이언트에 고정 헤더로 넣는 토큰이 조용히 만료되면 연결이 끊긴다(D6 이유와 같음). 상한은 티켓 남발 방지 |
| E5 | AI가 쓴 내용이 앱에 보이는 시점 | 창이 다시 보일 때(`visibilitychange` → visible, `focus`) 활성 클라우드 프로젝트를 갱신(기존 `refresh`)하고, 최소 간격 5초. 주기 폴링 없음 | 사용자는 AI 클라이언트에서 브라우저로 돌아와 결과를 본다. 실시간 알림(WebSocket)은 F7 |
| E6 | 버전 이력 화면 | **시안 후보 A 채택(2026-12-05, 사용자 결정, 차선 없음)**: 속성 패널 자리에 288px 이력 패널, 미리보기는 캔버스 자체(읽기 전용 띠). 탈락 B 모달·C 아래 시간 막대(불변식 5). 시안이 정할 중심 요소: 이력 창 형태(오른쪽 패널 / 모달 / 캔버스 위 미리보기 막대)와 미리보기 방식 | 승인 시안이 없다. 진입점(프로젝트 메뉴 `버전 이력 보기`)·동작 계약(§5.1)은 이 명세가 정한다 |

기본값(AI, 묻지 않음 — 근거 표준 또는 기존 계약): 복원은 덮어쓰기가 아니라 **새 revision**이며 복원 직전 상태를 항상 스냅샷한다(되돌리기 가능, `S-*` 되돌릴 수 있는 동작). 복원·AI 쓰기 모두 낙관적 잠금(base revision) 필수, 409는 자동 재시도 없음(F5-2 K4). 티켓 5분·1회(D9). 토큰 원문은 발급 응답 1회만(F5-1 C10).

## 2. Step 구성 (E0 추천안)

| Step | 담당 | 범위 | 선행 | 완료 기준 |
| --- | --- | --- | --- | --- |
| F6-2 버전 이력 보기·복원 | [시니어] 구현 → 주니어 4단계 | 서버 §3.1 R17~R19 + `saveFrame` 일반화(§3.1-④), 화면 §5.1(시안 확정 후), 프로젝트 메뉴 `버전 이력 보기` 활성 | 이 명세 승인, 이력 화면 시안 확정(E6) | §7 H1~H8·L1 통과, Kotlin·E2E 회귀 |
| F6-3 AI 연동 | [시니어] 구현 → 주니어 4단계 | 서버 §3.2 토큰·티켓, §3.3 MCP, §3.4 도구, §4 검증기, §3.5 `SKILL.md`; 화면 §5.2 `MCP AI 설정`·첫 실행 안내·E5 창 복귀 갱신 | F6-2 머지 | §7 A1~A12·L2 통과, 실제 MCP 클라이언트 1종 이상 연결 기록 |

두 Step 모두 배정 질문 ③(트랜잭션 잠금·경합·에러 구조 암묵 계약)에 해당해 시니어 직접 구현이다. 전체 회귀·PR·CI·결과 파일은 주니어 4단계에 인계한다.

## 3. 서버 계약

### 3.1 이력 API (F6-2) — `/api/v1`, JWT 전용, 공통 에러 규격(불변식 8)

경로 접두 `F = /projects/{pid}/documents/{did}/frames/{v}/{s}`.

| # | 메서드·경로 | 요청 | 성공 | 권한 |
| --- | --- | --- | --- | --- |
| R17 | `GET F/history` | — | 200 `{"current":{revision,updatedAt,updatedBy,source},"items":[{revision,createdAt,author:{id,displayName}\|null,source,contentBytes}]}` — `items`는 `revision` 내림차순, 최대 20 | 멤버 |
| R18 | `GET F/history/{revision}` | — | 200 `{revision,createdAt,author,source,content}`(`content`는 저장 문자열을 다시 파싱하지 않고 그대로, W15) | 멤버 |
| R19 | `POST F/history/{revision}/restore` | `{"baseRevision":int≥1,"saveId":uuid}` | 200 `{"revision","updatedAt"}`(= R9 응답 모양) / 같은 saveId 재생 200 | owner·editor |

- ① 문서가 바뀌었으면 R8과 같은 409 `DOCUMENT_REPLACED`, 프레임 없음 404 `NOT_FOUND`(프레임), 이력 revision 없음 404 `NOT_FOUND` `"이력을 찾을 수 없습니다."`, 타인·미존재 프로젝트 같은 404(불변식 7).
- ② R19는 R9와 같은 잠금 순서·W9 재생·W18 상한을 쓴다. `baseRevision ≠ 현재`면 409 `REVISION_CONFLICT`(R9와 같은 detail). 스냅샷 본문을 서버 안에서 새 본문으로 복사한다(클라이언트가 본문을 보내지 않는다). 참조 자산은 프로젝트 삭제 전까지 지워지지 않으므로 `requireAssets`는 이중 방어로 유지한다.
- ③ R19는 **복원 직전 현재 본문을 항상 스냅샷**(W12 조건과 무관, 강제)하고 20개 상한을 지킨다. 그래서 복원도 되돌릴 수 있다. 새 revision의 `source`는 `user`, `updated_by`는 요청자.
- ④ `saveFrame` 일반화(내부 시그니처, 공개 API 아님): `saveFrame(…, source: String = SOURCE_USER, forceSnapshot: Boolean = false)`. 스냅샷 조건 ④를 `직전 source ≠ 이번 source`로 바꾼다. R9의 동작은 바뀌지 않는다(R9는 늘 `user`). R19와 AI 쓰기(§3.4)는 이 함수만 쓴다.

### 3.2 토큰·티켓 API (F6-3) — `/api/v1/mcp`

| # | 메서드·경로 | 인증 | 요청 | 성공 |
| --- | --- | --- | --- | --- |
| T1 | `POST /mcp/tokens` | JWT | `{"name":string(1~60)}` | 201 `{id,name,tokenHint,createdAt,token}` — `token` 원문은 이 응답에서만 |
| T2 | `GET /mcp/tokens` | JWT | — | 200 `{"tokens":[{id,name,tokenHint,createdAt,lastUsedAt\|null}]}`(폐기 제외, 최신순) |
| T3 | `DELETE /mcp/tokens/{id}` | JWT | — | 204. 남의 토큰·없는 토큰·이미 폐기도 204(멱등, 존재를 알리지 않음) |
| T4 | `POST /mcp/setup-tickets` | JWT | `{}` | 201 `{"ticket","expiresAt","mcpUrl","skillUrl"}`(5분) |
| T5 | `POST /mcp/setup-tickets/redeem` | 없음(티켓이 자격) | `{"ticket","clientName":string(1~60)}` | 201 `{"token","tokenId","name","mcpUrl"}`(PAT 이름 = `clientName`) |

- PAT로 T1~T4를 부를 수 없다(401 — 토큰이 토큰을 만들지 못하게, `acceptPat=false`). 활성 10개를 넘는 T1·T5는 409 `TOKEN_LIMIT` `{limit}`(E4).
- 티켓: 원문 `dyh_tkt_`+base64url 32바이트, SHA-256만 저장. T5는 `UPDATE setup_tickets SET used_at=now() WHERE ticket_hash=? AND used_at IS NULL AND expires_at>now() RETURNING user_id` 한 문장으로 소비하고 같은 트랜잭션에서 PAT를 만든다. 없음·만료·재사용은 모두 같은 401 `INVALID_TICKET` "연결 티켓이 만료됐거나 이미 쓰였습니다."(구분 정보 없음). 티켓 발급은 사용자당 1분 10개 초과 시 429 `RATE_LIMITED`(메모리 카운터, 단일 인스턴스 F5-1 C2).
- 토큰·티켓 원문은 로그(CallLogging 포함)·에러 detail·다른 응답에 남기지 않는다. 요청 본문 로그 금지 경로에 T5를 넣는다.

DDL `V4__mcp.sql`:

```sql
CREATE TABLE setup_tickets (
  ticket_hash BYTEA PRIMARY KEY CHECK (octet_length(ticket_hash) = 32),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ NULL
);
CREATE INDEX setup_tickets_user_idx ON setup_tickets(user_id, created_at);
-- 만료 1일 지난 행은 T4 호출 때 같은 사용자 것부터 지운다(별도 작업자 없음)
```

### 3.3 MCP 엔드포인트 (F6-3)

- `POST /mcp`, `Authorization: Bearer dyh_pat_…`만 받는다(`acceptPat=true`, JWT는 401 — AI 쓰기 경로를 PAT로 한정해 `source=ai` 판정을 인증 종류에서 얻는다). 실패는 HTTP 401 + 공통 에러 규격. 소유자·권한은 PAT의 사용자 ID로만 판정(불변식 7). 지금 `AuthPluginConfig`는 `acceptPat`(JWT+PAT)만 있으므로 `patOnly: Boolean = false`를 더해 이 경로에만 켠다(`AuthPlugin.kt:26-31` 내부 설정, 기존 경로 동작 불변).
- 서버 정보: name `drawyourhtml`, 도구·리소스·프롬프트 기능 광고. 본문 상한 8 MiB(쓰기 본문 + JSON-RPC 틀, `BodyLimit` 재사용). 외부 I/O 없음.
- 도구 결과 오류는 MCP 도구 오류(`isError: true`)이고 본문 텍스트는 공통 에러 JSON `{"error":{code,message,detail}}`이다(D3: AI가 `detail.path`를 보고 고쳐 다시 부른다).

### 3.4 도구·리소스·프롬프트 (F6-3)

| 이름 | 종류 | 입력 | 결과 | 권한 |
| --- | --- | --- | --- | --- |
| `list_projects` | 도구 | — | R1과 같은 목록 + 각 `documentId` | 로그인 |
| `get_document` | 도구 | `projectId` | R6과 같은 `DocumentDto`(프레임 요약) | 멤버 |
| `read_frame` | 도구 | `projectId, documentId, variantId, stateId` | `{revision, updatedAt, source, scene: scene/v1, content: FrameContent}` | 멤버 |
| `update_frame` | 도구 | `projectId, documentId, variantId, stateId, baseRevision, saveId(uuid), content` | `{revision, updatedAt}` | owner·editor |
| `dyh://rules/spec-v1` | 리소스 | — | 표준 시안 규격 본문(markdown) | 로그인 |
| `dyh://schema/scene-v1` | 리소스 | — | 요구사항 §5 계약(markdown) | 로그인 |
| `dyh://schema/frame-content` | 리소스 | — | §4 쓰기 규칙 JSON Schema | 로그인 |
| `dyh://projects/{pid}/assets/{hex}` | 리소스 템플릿 | — | R12 바이트(blob, MIME 그대로) | 멤버 |
| `make_spec_html` | 프롬프트 | `request` | 표준 시안 규격 §6 프롬프트 | 로그인 |
| `apply_my_edits` | 프롬프트 | `projectId, documentId, variantId, stateId` | "scene/v1의 `change`를 보고 원본 HTML을 고쳐라" 안내 | 로그인 |

- `update_frame`: §4 검증 → `saveFrame(source="ai")`. 409 `REVISION_CONFLICT`·`DOCUMENT_REPLACED`는 그대로 도구 오류로 준다(자동 재시도 없음 — `SKILL.md`가 "다시 `read_frame` 후 다시 쓰기"를 안내). 같은 `saveId` 재전송은 W9 재생 200.
- `read_frame`의 `scene`: `exportedAt`=읽은 시각, `image`는 `null`(PNG 없음, E3), `source`·`artboard`는 `board`에서, `frame`은 spec 문서일 때만(요구사항 §5 F4-3 행).
- 읽기 도구도 리소스와 같은 내용을 준다(리소스를 덜 지원하는 클라이언트 대비).

### 3.5 `SKILL.md` (F6-3)

- `GET /SKILL.md`(인증 없음, `text/markdown; charset=utf-8`, 서버 자원 파일). 상태 머신은 기획 §4.2-3 그대로: ① 대상 에이전트 확인 → ② 기존 등록 확인 또는 T5 교환 → ③ 클라이언트별 원격 MCP 등록(Claude Code `claude mcp add --transport http`, Codex `config.toml` `url`+`bearer_token_env_var`, Cursor `mcp.json` `url`+`headers`) → ④ `list_projects` 1회로 검증.
- 가드레일 문구: 티켓·PAT를 채팅·로그·저장소에 출력·커밋하지 않는다. Codex는 토큰을 환경 변수로 넣는다(파일에 원문 금지). 클라이언트별 명령은 구현 시점 공식 문서로 다시 확인해 적는다(§9).
- 셋업 프롬프트(앱이 복사): `drawyourhtml MCP를 연결해 줘. 절차는 <skillUrl>을 따르고, 연결 티켓은 <ticket>(5분 안에 1회만 유효)이야.`

## 4. AI 쓰기 검증 (D3, F6-3)

- 범위: `update_frame`의 `content`에만. W14 구조 규칙(`FrameContent.validateFrame`) 위에 리프 세부 규칙을 더한다. 위반은 첫 위반 하나를 400 `INVALID_INPUT` `detail={path, reason}`으로(경로 표기는 W14와 같은 `nodes[3].style.fill`).
- 리프(`nodes[i]`, `board.original[i]` 공통): 키는 `id·kind·name·origin·source·bbox·style·text·groupId·original·inset·imageAsset·icons`만. `id` 1~64자·프레임 안 고유, `kind ∈ {text,box,button,input,image,mask,group}`, `name` ≤200자, `origin ∈ {imported,drawn,library}`, `source`는 `origin=imported`면 `{tag,selector,text|null,bbox}` 아니면 `null`, `bbox` `{x,y,w,h,rotation}` 유한수·`w,h ≥ 0`·각 절댓값 ≤ 100,000, `style`(`fill`·`stroke` = `#RRGGBB`|`rgba(r,g,b,a)`|null, `strokeWidth`·`radius` 0~10,000, `opacity` 0~1, `shadow` 문자열 ≤200|null, `glass`는 있으면 `{blur 0~40, tint #RRGGBB, tintOpacity 0~1, highlight 0~1}`), `text`는 null 또는 `{content ≤10,000자, fontFamily ≤200, fontSize 1~1,000, fontWeight 100~900, color, align ∈ {left,center,right}, lineHeight 0.5~10, letterSpacing -100~100}`, `groupId`는 있으면 `groups[].id` 중 하나, `original`은 있으면 `{bbox,style,text}` 같은 규칙, `imageAsset`은 `kind=image`일 때만.
- AI가 바꿀 수 없는 것: `board` 객체는 저장된 현재 값과 바이트 동일이어야 한다(배경·원본 리프는 가져오기 결과 — 다르면 `path="board"`, `reason="board는 바꿀 수 없어요"`). 새 리프의 `origin`은 `drawn`만.
- 패리티: 서버 통과 본문은 클라이언트 `fromServerContent`도 통과해야 한다. 같은 픽스처 묶음(정상 10·위반 20)을 `test/` 단위 테스트와 Kotlin 테스트가 함께 읽는다(§7 A6).

## 5. 화면 계약

### 5.1 버전 이력 (F6-2) — 시안 후보 A(오른쪽 패널) 확정

| 항목 | 계약 |
| --- | --- |
| 배치(시안 A) | 열리면 우측 속성 패널(256px) 자리를 이력 패널 288px가 대신한다(닫으면 속성 패널 복귀). 패널 구성: 머리(`버전 이력` + 닫기 ×) · 부제(`이 프레임 · 최근 N개`) · 목록(스크롤) · 아래 고정 발(`이 버전으로 복원` 주 버튼 + "복원해도 지금 상태는 이력에 남아요."). 행을 고르면 **캔버스가 그 revision을 읽기 전용으로 그리고** 캔버스 맨 위에 `미리보기 · REV n · 편집 잠금` 띠(+`ESC로 닫기`)를 둔다. `현재` 행을 고르거나 닫기·`Esc`면 현재 상태로 돌아간다. 예외 문구는 시안 `#except` 그대로 |
| 진입 | 프로젝트 메뉴(`▾`) `버전 이력 보기`(F6-1 D3 예약 자리, 관리 묶음 위). 클라우드에 연결된 프로젝트일 때만 표시(로컬 전용은 서버 이력이 없다). 오프라인·충돌 차단 중에는 `aria-disabled` + 이유 안내 |
| 대상 | 지금 활성 프레임 하나(R17). 프레임을 바꾸면 목록을 다시 읽고 늦은 응답은 버린다(요청 순번, 불변식 2) |
| 행 | 시각(상대 + 절대 툴팁), 작성자 이름, `AI` 표찰(`source=ai`), 맨 위 `현재`. 빈 목록 "아직 이력이 없어요" |
| 미리보기 | 행을 고르면 R18 본문을 읽기 전용으로 보여 준다(편집·저장 0). 미리보기 중 편집 단축키·드롭 차단 |
| 복원 | `이 버전으로 복원` → 확인 없이 실행(되돌릴 수 있음: 직전 상태가 이력에 남는다). 실행 전 flush, 로컬 미반영 변경이 있으면 버튼 대신 "먼저 저장이 끝나야 해요" 안내. R19 성공 → 기존 갱신 경로로 새 revision 반영 → 목록 맨 위 `현재`. 409는 기존 충돌 창 |
| 상태 | 불러오는 중 / R17 실패 + `다시 시도` / 복원 중(버튼 잠금, 연타 1회, S-14) / 401은 기존 `다시 로그인` 흐름 |
| 레이아웃 | 4폭 검사(`G0~G8`)·`data-align-group`은 구현 첫 행동(배치 약속 → spec 실패 확인)에서 `test/e2e/layout/history.spec.js`에 적는다: 이력 패널은 속성 패널과 같은 오른쪽 기둥(높이 = 편집 영역, 왼쪽 경계 = 캔버스 오른쪽 끝), 미리보기 띠는 캔버스 폭 전체. 390·768은 기존 데스크톱 안내(F6-1 DEF-026) |

### 5.2 MCP AI 설정·첫 실행 (F6-3) — F5 시안 5-D·예외 5·7 그대로

| 항목 | 계약 |
| --- | --- |
| 진입 | 계정 메뉴에 `MCP AI 설정` 추가(로그아웃 위). 시안의 `계정 설정`은 기능이 없어 넣지 않는다(빈 버튼 금지, F5-3 E19) |
| 창 | 모달 ≤520px, 제목 `MCP AI 설정`. 상태 한 줄(마지막 사용 토큰 기준 "Claude Code 연결됨 · 방금" / "이 PC에 연결된 AI 없음"), 3단계(복사 → 붙여넣기 → 연결 확인), 분할 버튼 `Copy setup prompt` + `OPEN IN ▾`(Claude Code·Codex·Cursor·View SKILL.md), 연결된 토큰 목록(이름·마지막 사용·`폐기`), `토큰 직접 만들기(수동)` |
| 복사 | T4 → 클립보드. 5분 안 재클릭은 같은 프롬프트 재사용(새 티켓 0, 시안 연타 기본값). 만료 뒤에는 예외 5 화면(`새 프롬프트 복사`·`토큰을 직접 만들기`) |
| OPEN IN | Claude Code·Codex는 각 클라이언트 등록 명령을 담은 프롬프트를 복사하고 안내 토스트, Cursor는 공식 설치 딥링크가 확인되면 열기(아니면 복사), View SKILL.md는 새 탭(§9) |
| 연결 확인 | 창이 열려 있는 동안 T2를 10초 간격으로 다시 읽어 새 토큰의 `lastUsedAt`이 생기면 "연결됨 ✓". 창을 닫으면 멈춘다 |
| 수동 토큰 | 이름 입력(1~60) → T1 → 원문 1회 표시 + 복사 버튼 + "다시 볼 수 없어요". 창을 닫으면 원문을 메모리에서 지운다 |
| 폐기 | T3. 되돌릴 수 없으므로 확인 창("이 토큰을 쓰는 AI 연결이 끊겨요") |
| 첫 실행 | 기획 §4.0-1 ①②③: 로그인 상태에서 이 브라우저의 로컬 플래그(`dyh:mcpIntro:<userId>`)가 없고 T2가 빈 목록이면 로그인 직후 1회 예외 7 화면. `건너뛰기`·닫기 모두 플래그를 세워 다시 자동으로 열지 않는다. 비로그인에서는 열지 않는다 |
| 창 복귀 갱신 | E5 |

## 6. 파일 목록 (이 목록 밖 파일 금지 — H-GIT-01)

| Step | 파일 | 구분 | 내용 |
| --- | --- | --- | --- |
| F6-2 | `backend/src/main/kotlin/dyh/workspace/WorkspaceService.kt` | 수정 | `saveFrame` 일반화(§3.1-④), `listHistory`·`getHistory`·`restoreHistory` |
| F6-2 | `backend/src/main/kotlin/dyh/workspace/WorkspaceModels.kt` | 수정 | R17~R19 DTO |
| F6-2 | `backend/src/main/kotlin/dyh/routes/WorkspaceRoutes.kt` | 수정 | R17~R19 라우트 |
| F6-2 | `backend/src/test/kotlin/dyh/workspace/HistoryApiTest.kt` | 신규 | H1~H6 |
| F6-2 | `frontend/src/cloud/api.ts`·`frontend/src/store/session.ts` | 수정 | R17~R19 클라이언트·복원 흐름 |
| F6-2 | `frontend/src/HistoryPanel.tsx`·`App.tsx`·`ProjectMenu` 사용처·`styles/app.css` | 신규·수정 | §5.1 |
| F6-2 | `test/e2e/history.spec.js`·`test/e2e/layout/history.spec.js`·`test/e2e/support/fake-cloud.js` | 신규·수정 | H7·H8·L1, 가짜 서버 R17~R19 |
| F6-3 | `backend/src/main/resources/db/migration/V4__mcp.sql` | 신규 | §3.2 DDL |
| F6-3 | `backend/src/main/kotlin/dyh/mcp/{TokenService,McpServer,McpTools,SceneV1,AiContentValidator}.kt` | 신규 | §3.2~§4 |
| F6-3 | `backend/src/main/kotlin/dyh/routes/McpRoutes.kt`·`Main.kt`·`db/Tables.kt`·`build.gradle.kts` | 신규·수정 | 라우트 장착·표·SDK 의존성 |
| F6-3 | `backend/src/main/resources/mcp/{SKILL.md,spec-v1.md,scene-v1.md,frame-content.schema.json}` | 신규 | §3.4·§3.5 (`spec-v1.md`·`scene-v1.md`는 빌드 때 원본 문서에서 복사하지 않고, 원본과 같은지 테스트로 확인) |
| F6-3 | `backend/src/test/kotlin/dyh/mcp/*Test.kt`, `test/fixtures/frame-content/*.json`, `test/ai-content-parity.test.js` | 신규 | A1~A10 |
| F6-3 | `frontend/src/McpSettings.tsx`·`CloudControls.tsx`·`cloud/api.ts`·`App.tsx`·`styles/app.css` | 신규·수정 | §5.2·E5 |
| F6-3 | `test/e2e/mcp-settings.spec.js`·`test/e2e/layout/mcp-settings.spec.js`·`fake-cloud.js` | 신규·수정 | A11·A12·L2 |

## 7. 테스트 표

| ID | 입력 | 기대 | 막는 결함 |
| --- | --- | --- | --- |
| H1 | 이력 3개 프레임, 멤버·비멤버·미존재 | R17 내림차순·`current` 일치, 비멤버=미존재 404 본문 동일 | 이력 누출·순서 |
| H2 | R18 각 revision | 저장 바이트 그대로, 없는 revision 404 | 해제·재직렬화 손상 |
| H3 | R19 정상 | 새 revision = base+1, 본문 = 스냅샷 바이트, 직전 본문 이력 +1(10분 안·같은 사용자여도), 20개 상한 유지 | 복원 후 되돌리기 불가 |
| H4 | R19 base 틀림 / 같은 saveId 재전송 / viewer | 409 detail / 재생 200 행 수 불변 / 403, 모두 DB 무변경 | 덮어쓰기·자기충돌 |
| H5 | R19와 R9 같은 base 병렬 20회 | 정확히 하나만 200, 교착 0, 이력 행 수 = 성공 수 | 잠금 순서 역전 |
| H6 | 상한 직전 소유자 R19 | 413 `QUOTA_EXCEEDED`, 무변경 | 이력 상한 우회 |
| H7 | E2E: 이력 열기 → 행 미리보기 → 복원 → 다른 기기 갱신 | 미리보기 중 편집·저장 0, 복원 후 화면 = 그 revision, 목록 맨 위 현재 | 미리보기 누수 |
| H8 | E2E: R17 보류 중 프레임·프로젝트 전환 / R19 응답 유실 / 로컬 미반영 중 복원 | 늦은 목록 버림, 같은 saveId 재생으로 1회 적용, 복원 버튼 막힘 | 불변식 2 |
| A1 | T1→T2→T3, 남의 id T3 | 원문 1회, 목록에 원문 0, 폐기 뒤 그 PAT로 `/mcp` 401, 남의 폐기 204·무변경 | 토큰 누출·타인 폐기 |
| A2 | T4→T5 정상 / 재사용 / 6분 뒤 / 병렬 T5 10회 | 201 / 401 / 401 / 정확히 1개 201 | 티켓 이중 사용 |
| A3 | PAT로 T1·T4, JWT로 `/mcp` | 401 | 권한 확대 |
| A4 | 로그 캡처 전체 | 토큰·티켓 원문 0건 | 로그 누출 |
| A5 | `update_frame` 정상 | 새 revision `source=ai`, 직전 user 본문 스냅샷 +1, R6 요약 `source:"ai"` | AI 쓰기 복원 불가(D4) |
| A6 | 위반 픽스처 20종(키·kind·색·범위·board 변경·dataURL·남의 자산·중복 id) | 400 `detail.path` 기대값과 일치, DB 무변경. 정상 10종은 Kotlin·클라이언트 모두 통과 | 서버 통과 → 앱 거절(패리티) |
| A7 | `read_frame` scene vs `scene.mjs` 같은 입력 | `exportedAt`·`image` 제외 JSON 동일 | scene 의미 차이 |
| A8 | viewer PAT `update_frame`, 남의 프로젝트 | 403 / 404(미존재와 동일) | 불변식 7 |
| A9 | 프로토콜: 도구·리소스·프롬프트 목록, 지원 판 협상, 잘못된 헤더 | 규격대로 응답·거절 | 클라이언트 연결 실패 |
| A10 | `GET /SKILL.md` | 200 markdown, 티켓·토큰 자리표시자만 | 비밀 노출 |
| A11 | E2E(가짜 서버): 계정 메뉴 → 설정 → 복사(연타) → 만료 → 수동 토큰 → 폐기 확인 | 티켓 1개, 예외 5 화면, 원문 1회, 폐기 확인 뒤 목록 갱신 | 시안 흐름 |
| A12 | E2E: 첫 실행 1회·건너뛰기 뒤 0회·비로그인 0회, 창 복귀 시 AI revision 반영·로컬 편집 중이면 충돌 | 기획 ①②③, E5, 로컬 편집 보존 | 늦은 반영 덮어쓰기 |
| L1·L2 | 4폭 + 1440·1920 레이아웃 spec | `checkLayout` fails 0, 4폭 스크린샷 Q1~Q13 | 기하 무결성 |
| R | 기존 Kotlin 44·단위 57·E2E 151 | 전부 통과 | 회귀 |

변이 검사(관문용 메모): M1 R19 강제 스냅샷 제거 → H3 실패, M2 T5 조건부 UPDATE를 SELECT 후 UPDATE로 → A2 병렬 실패, M3 `board` 동일 검사 제거 → A6 실패, M4 `acceptPat` 범위를 작업공간까지 → A3 실패.

## 8. 불변식 대조

| 불변식 | 이 명세의 처리 |
| --- | --- |
| 1 디자인 토큰 | 새 화면은 `tokens.css`만(§5) |
| 2 비동기 레이스 | R17 요청 순번, 복원 saveId 재생, 창 복귀 갱신은 기존 `refresh` 가드 재사용, 연결 확인 폴링은 창 닫힘에 중단 |
| 3 반응형 정렬 | L1·L2, 시안 확정 때 배치 약속 |
| 4 외부 입력·HTML | AI 본문은 서버 §4 + 클라이언트 `fromServerContent` 이중 검증, HTML 삽입 없음. `SKILL.md`는 앱에서 렌더하지 않고 새 탭 |
| 5 시안 선행 | 이력 화면 E6 시안 선행, MCP 설정은 F5 시안 5-D 확정본 |
| 6 외부 I/O 밖 트랜잭션 | MCP는 외부 I/O 없음. 압축·해제·검증·scene 생성은 `dbQuery` 밖 |
| 7 소유자 ID | JWT/PAT 인증 맥락에서만, 타인=미존재 404, T3 멱등 204 |
| 8 에러 규격 | REST·도구 오류 모두 `{error:{code,message,detail}}`, 기존 R1~R16 계약 불변 |

## 9. 구현 첫 행동에서 공식 문서로 확인할 것

1. `kotlin-sdk-server` 최신판이 협상하는 MCP 규격 판(2026-07-28·2025-11-25), 무상태 Streamable HTTP 설정법, Ktor 3.6.2·Kotlin 2.3.21 호환, `allWarningsAsErrors` 통과 여부. 안 되면 E2 대안(수기 JSON-RPC)으로 가고 진행 파일에 기록.
2. Claude Code·Codex·Cursor의 원격 HTTP MCP 등록 방법(헤더·환경 변수·딥링크)과 Claude Code가 서버가 OAuth를 광고하지 않을 때 헤더를 그대로 쓰는지.
3. Cloud Run에서 `/mcp` 응답 형태(JSON 응답만 쓰면 스트리밍 설정 불필요)와 요청 제한 시간.
4. 클립보드 쓰기(`navigator.clipboard.writeText`) 사용자 동작 요건·실패 시 대안(텍스트 선택 상자).

## 10. 승인 결과 (2026-12-05, 사용자: E0~E6 추천대로)

| ID | 묻는 것 | 확정(=추천) | 대안(탈락) |
| --- | --- | --- | --- |
| E0 | Step 구성 | 여정 기준 2개(F6-2 버전 이력 / F6-3 AI 연동) | 하나로(F6-2에 전부 — 파일 약 30개·diff 약 3,500줄 추정) |
| E1 | AI 쓰기 형식 | ① 프레임 본문 수정(리프 검증, `source=ai` revision) | ② HTML 제출 → 앱 가져오기 / ①+② |
| E2 | MCP 전송 | Streamable HTTP 무상태 + 공식 Kotlin SDK(안 되면 수기) | 기획 원안 SSE |
| E3 | AI 읽기 형식 | scene/v1 + 쓰기용 본문(서버 생성) | 본문 원문만(scene 없음) |
| E4 | PAT 수명 | 만료 없음 + 폐기, 활성 10개 | 90일 만료 |
| E5 | AI 결과가 앱에 보이는 시점 | 창 복귀 시 갱신(5초 간격) | 30초 주기 폴링 |
| E6 | 버전 이력 화면 | 시안 후보 A(오른쪽 패널) 채택 | 시안 없이 기본값(AI) 배치로 구현 |
