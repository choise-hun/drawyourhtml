# F5 기획 — 클라우드 저장·협업·MCP(AI 연동)

> **상태:** **D1~D9 확정(2026-12-04, 사용자 결정 — 추천값 전부 승인)**. 구현 단계 아님. 시안 확정(§4.0-1) 뒤 [F5-1 명세](F5-1_구현명세.md) 작성(2026-12-04, 검토 대기). 처음 기획 초안은 2026-12-03. 처음에는 F4에 편입했다가 사용자 결정(2026-12-03)으로 **F5로 분리**했다(Step 수 §1.2 한도 준수).
> **입력 원문:** 사용자 첨부 `ai.md`(요구사항 정의 및 아키텍처 초안). 요지는 §2에 보존한다.
> **순서·Step 원본:** [상용 서비스 계획](../../계획/상용_서비스_계획.md) F5 행(H-DOC-02). 이 문서는 범위·결정·재사용 평가만 둔다.

## 1. 범위 한 줄

**Ktor 서버 + Supabase OAuth 인증 + 클라우드 저장·협업 + MCP 서버(AI 양방향)**를 추가한다. 선행은 **F4 관문 통과**다 — F4의 프레임(후보·상태 화면)이 저장·동기화·AI 쓰기의 단위가 되기 때문이다. F1~F4는 서버 없이 동작하고, F5부터 서버가 생긴다. F5를 하지 않아도 앱은 로컬 전용으로 완결된다(D7).

| Step | 내용 | 담당 후보 |
| --- | --- | --- |
| F5 시안 | 로그인·동기화 상태 표시·공유 버튼·협업자 목록·AI 연결(`Copy setup prompt` + `OPEN IN` 드롭다운·MCP 토큰 관리) 화면 배치 후보 3 | 시니어 |
| F5-1 | Ktor 서버 뼈대·Supabase JWT 인증(doloop 복사 재사용 §5)·DB(Flyway)·에러 규격·CI | 시니어 — 보안·인증 |
| F5-2 | 클라우드 작업공간 API(프로젝트·프레임 CRUD·revision·권한)·프런트 로그인·동기화 클라이언트 | 시니어 — 동시성 |
| F5-3 | 실시간 채널(WebSocket 브로드캐스트)·세션 레지스트리·협업자 초대·권한 | 시니어 — 동시성 |
| F5-4 | MCP 서버(SSE: Resources/Prompts/Tools)·MCP용 토큰·일회성 `setup_ticket` 교환·공개 `SKILL.md` 호스팅·검증 반려·AI 쓰기 revision | 시니어 — 보안·검증 |

Step 4개(시안 제외)로 협업 설명서 §1.2 한도(최대 4개) 안이다.
## 2. 첨부 원문 요지 (보존)

| 절 | 원문 요구 | 이 문서의 대응 |
| --- | --- | --- |
| 액터 | 프런트(REST/WebSocket), Ktor(API + MCP SSE 서버 겸임), AI 클라이언트(Claude·Cursor 등) | §3 구성도 |
| 3.1 인증 | 클라우드 접근은 인증 필수, 협업자 단위 읽기/쓰기 권한. 앱 토큰을 AI 클라이언트 MCP 등록 헤더에 주입해 같은 권한 유지 | §4 D6(토큰 만료 문제로 별도 결정), §5 |
| 3.2 클라우드·협업 | 변경분 또는 전체 상태를 서버에 영속화, 같은 작업공간 접속자에게 WebSocket/SSE로 변경 브로드캐스트 | F5-2·F5-3 |
| 3.3 MCP | Resources/Prompts로 규칙 제공(앱→AI), Tools로 결과 주입(AI→앱, 검증·저장·푸시), 앱 수정 후 AI가 Resource를 다시 읽어(Pull) 피드백 수신 | F5-4 |
| 4 확인 포인트 5개 | 동시성·단위·AI 검증 실패 대응·버전/Undo·세션 구조 | §4 D1~D5 |

## 3. 구성

```mermaid
flowchart LR
  FE["프런트(React) — IndexedDB 로컬 + 동기화"] -->|"REST /api/v1 + WebSocket"| K["Ktor 서버"]
  AI["AI 클라이언트(Claude·Cursor)"] -->|"MCP SSE + Bearer"| K
  K --> DB[("Postgres(Supabase)")]
  K -.->|"JWKS 검증"| SB["Supabase Auth(OAuth)"]
  FE -.->|"로그인(OAuth)"| SB
```

## 4. 결정표 (명세 전 확정 필요 — 추천값 포함)

첨부 §4의 5개 확인 포인트에 이 문서에서 발견한 3개(D6~D8)를 더했다. 추천은 "한 번에 끝낼 수 있는 최소 범위" 기준이다.

| ID | 결정 | 선택지 | 추천 | 이유 |
| --- | --- | --- | --- | --- |
| D1 | 동시성·충돌 정책 | ① Last-Write-Wins ② 프레임 단위 낙관적 잠금(`revision` 비교, 불일치 시 409) ③ CRDT/OT 실시간 공동 편집 | **②** | 저장 단위가 프레임이라 충돌 범위가 좁다. ③은 Fabric 객체 모델과 맞지 않고 F5에 비해 과대. AI 쓰기도 같은 규칙(base revision 필수) |
| D2 | 동기화 단위 | ① 문서 전체 ② 프레임 전체 ③ 요소 패치 | **② 프레임 전체**(AI 읽기는 요약 Resource를 따로 제공) | F4-2의 프레임이 이미 저장 단위. 리프 상한 2,000이라 토큰이 크므로 AI에는 요약(요소 id·type·bbox·text)과 전체를 분리 제공. ③은 후속 |
| D3 | AI Tool 스키마 위반 | ① 즉시 반려(오류 detail 반환 → AI 재호출) ② 느슨히 받고 프런트 보정 | **①** | 공통 에러 규격(불변식 8) `{error:{code,message,detail}}`에 위반 경로를 실어 AI가 고칠 수 있게 한다. 프런트 보정은 F1~F3 불변식(렌더 안전)을 흔든다 |
| D4 | 버전·Undo | ① 없음 ② revision 이력 N개 + 복원 API ③ 무제한 | **②** (N=20, AI 쓰기는 항상 새 revision, `source`=`user`/`ai`) | AI 덮어쓰기 복구 요구 충족. 이미지 용량은 W-08(Blob 저장)과 함께 정리 |
| D5 | 세션 관리 | ① 단일 인스턴스 메모리 레지스트리 ② Redis 등 외부 브로커 | **①** `workspaceId → Set<연결>`(프런트 WS·MCP SSE 구분 태그) | 초기 트래픽이 작다. 다중 인스턴스는 범위 밖으로 명시 |
| D6 | **MCP 인증 토큰** | ① Supabase access token 그대로 ② 서버 발급 개인 액세스 토큰(PAT, 해시 저장·scope·폐기) ③ Supabase OAuth 2.1 서버 | **②** | 원문은 앱 토큰을 MCP 헤더에 주입하라지만 Supabase access token은 만료가 짧아(기본 1시간) AI 클라이언트에 고정 헤더로 넣으면 곧 401이 된다. PAT는 검증기를 JWT/PAT 두 갈래로 두면 된다 |
| D7 | 로컬 전용(비로그인) 유지 | ① 로그인 필수 ② 로컬 모드 유지 + 로그인 시 클라우드 | **②** | F1~F3 자산(오프라인·NFR-02)을 깨지 않는다. 로컬 데이터 업로드는 사용자가 명시 선택 |
| D8 | 협업 권한 모델 | owner / editor / viewer 3단계, 이메일 초대 | **3단계** | 원문 "읽기/쓰기 등". 링크 공유·댓글은 범위 밖 |
| D9 | **AI 클라이언트 온보딩(MCP 등록 UX)** | ① PAT 수동 복사·클라이언트 설정 JSON 직접 편집 ② `Copy setup prompt` + `OPEN IN` 드롭다운 + 일회성 `setup_ticket` 기반 `SKILL.md` 자율 설정(§4.2) | **②** (수동 PAT 복사는 폴백 유지) | 사용자가 키·JSON을 직접 복붙하지 않고 Claude Code·Codex·Cursor에 원클릭/1회 붙여넣기로 MCP 등록·검증까지 완료 |

### 4.0 확정 기록 (2026-12-04, 사용자 결정)

| 항목 | 결정 | 비고 |
| --- | --- | --- |
| D1~D9 | **전부 추천값 확정**: D1 ②낙관적 잠금 · D2 ②프레임 전체 · D3 ①즉시 반려 · D4 ②revision 20개+복원 · D5 ①단일 인스턴스 메모리 레지스트리 · D6 ②PAT · D7 ②로컬 모드 유지 · D8 owner/editor/viewer · D9 ②`setup_ticket`+`SKILL.md`(수동 PAT 폴백) | Step 배정(§1 표)도 그대로 유지 |
| 호스팅 | 서버(Ktor) = **Google Cloud Run**, DB = **Supabase**(Postgres·Auth), 캐시·브로커가 필요해지면 **Upstash**(Redis) | 사용자 결정. 세부 설정은 F5-1 명세에서 고정 |
| 다음 단계 | F5 시안 확정 완료(아래 §4.0-1). 이제 F5-1 명세 | |

### 4.0-1 F5 시안 확정 기록 (2026-12-04, 사용자 결정)

근거: [F5_시안.html](../시안/F5_시안.html). 후보는 시안에 보존.

| 요소 | 채택 | 비고 |
| --- | --- | --- |
| 1 로그인·로컬 모드 | **B** `이 기기에만 저장 ▾` 칩 → 팝오버 | |
| 2 동기화 상태 | **A** 저장 표찰 글자 확장 | 주황 테두리는 충돌일 때만(1px·연하게). 오프라인·올리는 중은 글자만 |
| 3·4 공유·협업자 | **통합 D**: [공유] 버튼 하나 → 한 창에서 초대·접속 목록·역할 변경·제거 | 같은 기능에 진입점 둘 금지. 상단 아바타 겹침 미채택 |
| 5 AI 연결 | **D**: 프로필 아이콘 메뉴 → `MCP AI 설정`(깊은 설정창) + 이 PC 첫 실행 시 자동 열기 | 상단 바 AI 버튼 없음 |

**첫 실행 MCP 안내 기본값 ①②③ — 사용자 확인 완료(2026-12-04, "기본값대로"). F5-4 명세에 그대로 옮긴다:** ① "MCP 미설정 PC" 판정 방식 — 서버는 PC별 클라이언트 설정을 알 수 없으므로 브라우저 로컬 플래그(예: IndexedDB)를 쓰면 "이 브라우저에서 처음"이 되고, 연결 여부는 서버의 PAT 사용 기록으로 보강. ② 로컬 모드(비로그인)에서는 AI 연결이 로그인 전제(D9)라 자동으로 열지 않고 로그인 직후 1회 열기(추천). ③ 건너뛰면 다시 자동으로 열지 않고 프로필 메뉴에서만(추천).

**F5-1 명세에서 풀어야 할 충돌 → [F5-1 명세](F5-1_구현명세.md) §1 C2·C3에 해소안 확정(2026-12-04 사용자 승인: `max-instances=1` + D5 유지). 공식 문서 확인 결과는 같은 명세 §0.1:** D5(단일 인스턴스 메모리 레지스트리)와 Cloud Run은 기본이 자동 확장(다중 인스턴스)이라 WebSocket·MCP SSE 브로드캐스트가 인스턴스를 넘지 못한다. 후보 ① Cloud Run `max-instances=1`(추천 — D5 유지, 단순) ② Upstash Redis pub/sub으로 브로드캐스트(D5 변경 필요, 사용자 승인 필요). 추가로 Cloud Run 요청 제한 시간(WS·SSE 연결 최대 60분 → 프런트·MCP 클라이언트 재연결 필수)과 콜드 스타트(min-instances) 비용을 명세에서 확인한다(공식 문서 열람 후 기재 — 현재 미확인).

### 4.1 과거 결정 정리 (2026-12-03 반영 완료 — F5가 막히지 않도록 기존 문서를 개정함)

| 문서 | 과거 문구 | 개정 결과 |
| --- | --- | --- |
| [요구사항](../요구사항.md) §1 | "서버에 올릴 코드가 아니다" / "로그인·협업 없음" | 결과물 정의는 유지하고, 사용자 범위를 F5(선택적 로그인·클라우드·협업·AI 연동)로 확장 |
| 요구사항 §3 범위 | 범위 밖: 로그인·서버 저장·협업 | F4·F5 행 추가, 범위 밖에서 제거 |
| 요구사항 NFR-02 | 서버 없음, 외부 요청 0 | F1~F4와 F5 로컬 모드는 유지, 로그인한 클라우드 모드만 예외 |
| 요구사항 NFR-06 | 새로고침하면 사라짐(MVP) | F2 이후 IndexedDB 자동 저장이 현행임을 명시 |
| 요구사항 §4.6(신규) | — | F5 요구 FR-CLD·FR-COL·FR-MCP, 결정 전 상태로 기록 |
| [기술 설계](../기술_설계.md) D7·§6 불변식 6~8 | 백엔드 N/A | F1~F4만 N/A로 한정, F4 프레임 D10~D12·F5 서버 D13~D16·§8 추가 |
| CLAUDE.md 불변식 6~8 | (백엔드 연동 대비) | "F5 서버 도입부터 적용"으로 명시 |
| 인수인계 메모 §3 | 백엔드 없음 | F1~F4 서버 없음, F5부터 서버 |
| 계획 | F4에 Part B 편입 | F5 행 분리, 관문 표 갱신 |
### 4.2 AI 클라이언트 원클릭 연결 (`SKILL.md` + `setup_ticket` 패턴, D9)

Tavily 온보딩 패턴을 참고해 사용자가 API 키나 MCP 설정 JSON을 수동 편집하지 않고 에이전트가 자율적으로 설정을 끝내도록 구성한다. `drawyourhtml` 전용 `SKILL.md`는 F5-4 구현 시 실제 엔드포인트·Tool 계약에 맞춰 작성한다.

1. **AI 연결 UI (F5 시안 대상):**
   - 로그인한 클라우드 모드에서만 활성화한다(비로그인 로컬 모드 D7에서는 비활성 + 로그인 안내).
   - 기본 버튼 `Copy setup prompt`와 드롭다운 `OPEN IN`(`Claude Code` · `Codex` · `Cursor` · `View SKILL.md`)을 제공한다. CLI 클라이언트 딥링크 제약을 고려해 `Copy setup prompt`를 기본 경로로 유지한다.
2. **일회성 `setup_ticket` 부트스트랩 (F5-4, D6 확장):**
   - 프롬프트 생성 시 서버가 짧은 TTL(예: 5분)·1회용 `setup_ticket`을 발급해 셋업 프롬프트에 포함한다.
   - 에이전트는 `POST /api/v1/mcp/setup-tickets/redeem`으로 티켓을 PAT(D6)와 교환하며, 교환 성공 또는 만료 시 티켓은 즉시 폐기한다.
   - 교환 실패(만료·재사용) 시 수동 PAT 입력 또는 재발급 안내로 폴백한다.
3. **공개 `SKILL.md` 자율 실행 계약 (F5-4 호스팅, 예: `/SKILL.md`):**
   - 상태 머신 순서: `① 대상 에이전트/환경 확인 → ② 기존 인증 확인 또는 setup_ticket 교환 → ③ 대상 클라이언트(Claude Code·Codex·Cursor)에 원격 MCP 서버 등록 → ④ 테스트 Resource/Tool 1회 호출로 연결 검증`.
   - 보안 가드레일: `setup_ticket`과 교환된 PAT를 채팅·로그·저장소에 출력·커밋하지 않는다.

## 5. doloop 백엔드 재사용 평가

**대상:** `C:\seokhunchoi_Ax_Fullstack\doloop` (`step/TX-2` 브랜치, `src/main/kotlin/ulevelp`). Ktor 3.5.2 · Kotlin 2.2.21 · Exposed 0.56.0 · Flyway 10.20.1 · Hikari · Postgres 42.7.7 (`build.gradle.kts`). 동일하게 Supabase JWT 인증이라 인증 계층은 거의 그대로 쓸 수 있다.

### 5.1 파일별 판정

| doloop 파일 | 줄 수 | 내용 | 판정 | 필요한 수정 |
| --- | --- | --- | --- | --- |
| `auth/SupabaseJwtVerifier.kt` | 411 | JWKS(`HttpJwksProvider`, kid 캐시·`lastAttemptAt` 실패 억제)·ES256/RS256 직접 서명 검증·`iss`/`aud`/`exp`/`nbf`/`sub` 검증·`AuthenticatedUser` | **그대로 복사** | 패키지명, 주석의 doloop 문서 참조(`docs/03-api-spec.md`, `KC-D10`) 제거. 의존은 `UnauthorizedException`뿐 |
| `api/ApiError.kt` | 79 | `ApiErrorResponse`, `ApiException`·`Unauthorized/InvalidInput/NotFound/Conflict`, `respondApiError` | **수정 복사**(2026-12-04 정정) | 열람 결과 doloop 응답은 평평한 `{ok,source,status,code,message,retryAfter,detail?}`라 DYH 규격 `{error:{code,message,detail}}`과 다르다(`ApiError.kt:15-26`). DTO·`respondApiError`를 고쳐 복사 — F5-1 명세 P3·C8 |
| `auth/AuthPlugin.kt` | 51 | 라우트 범위 플러그인: 검증 → 프로필 보장 → `requireAuthUser()` | **수정 복사** | `Locales`·`initialLocale` 제거, 프로필 서비스를 DYH용 `ensureUser`로 교체 |
| `db/DatabaseFactory.kt` | 132 | Hikari·Flyway 기동, `dbQuery`(취소 확인 포함 `newSuspendedTransaction`) | **그대로 복사** | `fromEnvOrNull` 환경변수 이름 대조 |
| `Main.kt` | 489 | 모듈 배선(null 허용 설정 → 경고 로그), XForwardedHeaders, CORS, ContentNegotiation, StatusPages | **패턴만 참고** | 라우트 등록 수십 줄은 도메인 전용. CORS·StatusPages·설정 null 경고 구조(약 100줄)만 이식 |
| `service/ProfileService.kt` `ensureUserAndProfile` | 약 45(491 중) | 첫 요청에만 users/profiles INSERT·이메일 변경 시만 UPDATE·탈퇴자 토큰 차단(`deletedUserIds`) | **로직만 재작성** | `UsersTable`만 남김. 탈퇴 재생성 차단·단건 SELECT 후 변경 시에만 쓰기 패턴은 유지(전역 체크리스트 §3-4·§3-5) |
| `test/.../PostgresTestContainer.kt` | 106 | 테스트용 로컬 Postgres 컨테이너(원격 DB 격리) | **그대로 복사** | — |
| `test/.../support/ApiTestSupport.kt` | 422 | 테스트 서버·JWT 발급(`StaticJwksProvider`) 지원 | **부분 복사** | 도메인 Fake(Gemini/Notion/Storage) 제거, 토큰 발급·앱 부트스트랩만 |
| `test/.../auth/AuthAndProfileApiTest.kt` | 934 | 인증·프로필 API 통합 테스트(파일명 기준 판단 — 케이스 목록은 복사 시 열람 확인 필요) | **인증 케이스만 이식** | 프로필·로케일 케이스 제외. 전역 체크리스트 §3-4(iss·aud·exp·알고리즘 고정·탈퇴 후 토큰 차단) 항목이 포함됐는지 복사 시 대조 |
| `test/.../ArchitectureGuardrailTest.kt` | 73 | `newSuspendedTransaction(Dispatchers…)` 직접 전달 금지 정적 검사 | **그대로 복사** | `H-ARCH-01` 가드와 연결 |
| `security/CryptoService.kt` | 270 | AES-GCM+AAD | **복사 보류** | PAT를 해시 저장(D6)하면 불필요. 통합 토큰 암호 저장이 생기면 재검토 |
| `routes/*`·`service/*`(나머지) | 약 15,000 | 코드 연습 도메인(곡·연주·크레딧·Notion 등) | **재사용 불가** | — |
| `lib/auth.ts`(프런트, 794줄) | 794 | Supabase 로그인 클라이언트(웹·네이티브 혼재) | **미확인 — F5-2 시작 시 열람** | 확장·네이티브 분기가 섞여 있어 통복사 금지. 웹 OAuth 부분만 발췌 후보 |

**복사 가능 합계(추정):** 서버 약 770줄(검증기 411 + 오류 79 + 플러그인 51 + DB 132 + 가드 73 + ProfileService 로직 약 45) + 배선 패턴 약 100줄 + 테스트 인프라·인증 케이스 약 800줄. 새로 써야 하는 인증 관련 코드는 PAT 검증 분기(D6), `users` 테이블 Flyway, `ensureUser` 정도다.

### 5.2 공수 영향 (추정 — 실측 아님)

| 작업 | 신규 작성 시 | 재사용 시 | 비고 |
| --- | --- | --- | --- |
| JWKS·JWT 검증 + 단위·통합 테스트 | 가장 큰 보안 작업 | 복사 후 패키지·주석 정리, 기존 테스트 재실행 | 검증기 코드는 `iss`·`aud`·`exp`·`nbf`·알고리즘 화이트리스트(ES256·RS256)를 구현함(열람 확인). 복사 후 **DYH에서 테스트를 다시 실행**해 통과를 확인한다 |
| 서버 뼈대(Gradle·Ktor 플러그인·CORS·에러·DB 기동) | 뼈대 구성과 디버깅 | 설정 이식 | 버전 일치 이점 |
| F5-1 Step 전체 | — | **대략 절반 이하로 단축 예상** | F5-1은 인증·뼈대가 거의 전부라 효과가 가장 큼. F5-2~4에는 영향 작음 |

**효과 없는 곳:** 프레임 저장·revision·권한·WebSocket·MCP는 doloop에 없다. MCP는 서버 SDK(예: MCP Kotlin SDK) 선정부터 새로 해야 하며, F5에서 가장 큰 불확실성이다.

### 5.3 재사용 시 지킬 점 (리스크)

1. **복사 출처 기록:** 복사한 파일 머리에 출처 경로·커밋 해시를 남긴다. 이후 doloop 쪽 보안 수정이 DYH에 자동 반영되지 않으므로 수동 동기화 대상임을 진행 파일에 적는다. 공용 라이브러리 분리(별도 저장소·Maven 공유)는 이번 범위 밖 — 두 서비스뿐이면 복사가 더 싸다.
2. **의존성 CVE 재확인:** 위 버전은 doloop이 고른 값이다. 복사 시 그대로 쓰지 말고 신규 의존성으로 취급해 최신 패치 여부를 확인한다(전역 체크리스트 §3-6).
3. **불필요 코드 반입 금지:** 한글 깨짐·doloop 도메인 참조·미사용 DTO를 걸러낸다(전역 체크리스트 §3-1·§3-7). 복사 후 `ulevelp` 패키지명이 남지 않아야 한다.
4. **관측 사실:** 이번 세션 PowerShell 출력에서 doloop 한글이 깨져 보였으나 `read_file` 열람은 정상이었다. 이는 콘솔 인코딩 문제로 판단하며, 복사 시 파일을 직접 복사(문자 변환 금지)하고 UTF-8(BOM 없음)·LF를 확인한다.
5. **MCP 인증은 신규:** doloop에는 MCP 전용 인증이 없다. D6 결정 후 설계한다.

## 6. 프로젝트 불변식 매핑 (F5부터 적용)

| 불변식 | F5 적용 |
| --- | --- |
| 6 외부 I/O는 DB 트랜잭션 밖 | JWKS 조회·Storage 호출을 `dbQuery` 밖에서. doloop `ArchitectureGuardrailTest` 이식 |
| 7 소유자 ID는 토큰에서만, 타인=미존재 404 | 프로젝트·프레임·revision 조회에 `ownerId`/멤버십 조건, A↔B 교차 접근 테스트 필수. MCP 토큰도 같은 사용자 컨텍스트 |
| 8 공통 에러 규격·하위 호환 | `{error:{code,message,detail}}`, 신규 API는 `/api/v1`, 미존재 경로 404가 인증 뒤에 가려지지 않게 |
| 2 비동기 레이스 | 서버 push로 도착한 프레임이 사용자의 로컬 편집을 덮지 않도록 요청 순번·`revision` 가드(프런트 `.team_docs/rules/frontend-state.md`) |
| 4 외부 입력 안전성 | AI·타 협업자가 보낸 프레임 JSON·텍스트는 렌더 전 검증, HTML 삽입 금지 |

## 7. 다음 행동

1. ~~사용자가 §4 D1~D9를 확정한다~~ — 완료(2026-12-04, §4.0).
2. ~~F5 시안 세션~~ — 완료(2026-12-04, §4.0-1). 원 지시: (시니어, F4 관문은 PR #15로 통과): `개발산출물/시안/F5_시안.html` — 로그인·동기화 상태·공유·협업자·AI 연결(`Copy setup prompt`+`OPEN IN`) 중심 요소별 후보 3개·추천 1개·`#spec`·`#except`(비로그인·네트워크 실패·409 충돌·권한 없음). 로컬 전용(D7) 상태 표시 포함.
3. ~~F5-1 착수 전 명세에서 doloop 파일별 복사 목록(§5.1)과 출처 커밋을 `file:line`로 고정한다~~ — [F5-1 명세](F5-1_구현명세.md) §0·§2에 고정(출처 doloop `ce8fc6b`, 2026-12-04). 의존성은 같은 명세 §1 C4.
