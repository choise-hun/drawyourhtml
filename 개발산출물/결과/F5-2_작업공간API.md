# F5-2 결과 — 서버 작업공간 API (R1~R16)

- **대상:** 브랜치 `step/F5-2` (base `main` `7ebf7e6`), 시니어 구현 커밋 `d5aa606`·`d9a0c03`, 주니어 테스트 수정 커밋 `b454364`, 문서 커밋 `422b537`, PR [#21](https://github.com/choise-hun/drawyourhtml/pull/21)
- **환경:** Windows, JDK `21`, Docker (`postgres:16-alpine` 임시 컨테이너), Node.js
- **수행:** Claude Opus 5.5(시니어 직접 구현·실측·표적/변이 검증, 2026-12-04), Gemini(주니어 4단계 전체 회귀·T20 수정·결과 문서·PR·CI 마무리, 2026-12-04)

## 1. 바꾼 파일

- 시니어 구현(`d5aa606`, 명세 §2 목록과 1:1 일치, `frontend/`·`.github/` 무변경):
  - `backend/src/main/kotlin/dyh/Main.kt`
  - `backend/src/main/kotlin/dyh/api/ApiError.kt`
  - `backend/src/main/kotlin/dyh/api/BodyLimit.kt`
  - `backend/src/main/kotlin/dyh/db/Tables.kt`
  - `backend/src/main/kotlin/dyh/routes/WorkspaceRoutes.kt`
  - `backend/src/main/kotlin/dyh/workspace/AssetService.kt`
  - `backend/src/main/kotlin/dyh/workspace/FrameContent.kt`
  - `backend/src/main/kotlin/dyh/workspace/PartService.kt`
  - `backend/src/main/kotlin/dyh/workspace/PlanLimits.kt`
  - `backend/src/main/kotlin/dyh/workspace/WorkspaceModels.kt`
  - `backend/src/main/kotlin/dyh/workspace/WorkspaceService.kt`
  - `backend/src/main/resources/db/migration/V3__workspace.sql`
  - `backend/src/test/kotlin/dyh/support/ApiTestSupport.kt`
  - `backend/src/test/kotlin/dyh/workspace/AssetApiTest.kt`
  - `backend/src/test/kotlin/dyh/workspace/FrameSyncApiTest.kt`
  - `backend/src/test/kotlin/dyh/workspace/PartApiTest.kt`
  - `backend/src/test/kotlin/dyh/workspace/WorkspaceApiTest.kt`
- 주니어 4단계 수정(`b454364`, 사용자 승인 후 T20 기존 마이그레이션 테스트 기대값 갱신):
  - `backend/src/test/kotlin/dyh/api/ErrorFormatTest.kt` (`V3__workspace.sql` 반영: `migrationsExecuted` 2→3, `dyh` 스키마 테이블 3개→9개)
- 운영 문서 갱신:
  - `개발산출물/명세/F5-2_구현명세.md`(시니어 `d9a0c03` 실측·free 상한 확정 반영), `개발산출물/결과/F5-2_작업공간API.md`, `개발산출물/진행_F5.md`, `개발산출물/인수인계_메모.md`

## 2. 구현 첫 행동 실측 (`진행_F5.md` §4.7)

테스트 모드 앱(Playwright Chromium, `vite build --mode test`)에서 fixture를 실제로 열고 IndexedDB `frames` 레코드를 읽어 측정했다(임시 스펙, 실행 후 삭제·미커밋). 배경 PNG → `toDataURL('image/webp')`(Chromium 기본 품질) 재인코딩, 본문은 dataURL 자리를 `sha256:` 참조로 바꾼 JSON을 `CompressionStream('gzip')`로 압축.

| 문서 | 프레임 | 배경 PNG → WebP | 본문 JSON → gzip | 저장량(이력 0) | 이력 20개 꽉 참 |
| --- | --- | --- | --- | --- | --- |
| `test/fixtures/dyh-spec-v1.html` | 6장(390×700~844, 리프 1~6개) | 55,464 B → **6,756 B** | 26,271 B → **5,003 B** | 약 12 KB | 약 112 KB |
| `test/fixtures/WP_CV4_시안.html` | 1장(1440×3215, 리프 135개) | 141,177 B → **15,141 B**(품질 0.9: 16,422 B) | 324,846 B → **23,080 B** | 약 38 KB | 약 500 KB |

- 리프 이미지: `dyh-spec-v1` SVG 아이콘 1개(243 B), `WP_CV4` 0개. 로컬 IndexedDB 레코드 원문(dataURL 포함 JSON)은 `WP_CV4` 513 KB.
- 판단: WebP는 PNG의 약 1/9, gzip은 JSON의 약 1/14. 10 MB면 `WP_CV4`급 문서를 이력이 꽉 찬 상태로 약 20개, 같은 크기 12장 문서는 최악 약 6 MB. **사용자 확정: free 10 MB 유지**(`PlanLimits.FREE_OWNER_BYTES`). Safari WebP 인코딩 지원은 **미확인**(F5-3에서 확인).

## 3. 확인 명령과 출력

### 3.1 백엔드 전체 회귀 (`step/F5-2` head `b454364`)

```text
$ cd backend && ./gradlew test --no-daemon
PASSED_COUNT=41
ErrorFormatTest > T15 검증기나 DB 설정이 없으면 401이 아니라 503 SERVER_MISCONFIGURED() PASSED
ErrorFormatTest > T20 빈 DB에 마이그레이션하면 표는 dyh 스키마에만 생긴다() PASSED
ErrorFormatTest > T14b CORS가 직접 만든 403도 규격 모양과 no-store() PASSED
ErrorFormatTest > T14 깨진 본문은 400 INVALID_INPUT, 처리 안 된 예외는 500 INTERNAL_ERROR이고 둘 다 규격 모양() PASSED
ErrorFormatTest > T19 운영 환경에서 필수 설정이 없으면 기동에 실패한다() PASSED
ArchitectureGuardrailTest > doloop 잔재(패키지명·원격 DB 변수·모바일 출처)를 남기지 않는다 (F5-1 C15)() PASSED
ArchitectureGuardrailTest > 코루틴 내에서 HttpClient의 블로킹 send 호출을 금지한다 (PR 27)() PASSED
ArchitectureGuardrailTest > Exposed newSuspendedTransaction에 디스패처를 직접 인자로 전달하지 않는다 (PR 12)() PASSED
AuthApiTest > T9 PAT로 me를 부르면 소유자로 인증되고 사용 기록이 남는다() PASSED
AuthApiTest > T4 JWT 실패 전수는 모두 401이고 토큰을 노출하지 않으며 users를 만들지 않는다() PASSED
AuthApiTest > T5 익명 로그인 토큰은 401() PASSED
AuthApiTest > T10 PAT 실패 4종은 같은 401 메시지이고 쓰기가 없다() PASSED
AuthApiTest > T12 A와 B는 각자 자기 id만 받고 사용자 삭제 후 그 PAT는 401() PASSED
AuthApiTest > T17 JWKS 기본 캐시는 10분이고 실패 뒤 10초 안에는 다시 조회하지 않는다() PASSED
AuthApiTest > T13b 같은 PAT의 동시 요청은 사용 기록을 한 번만 쓴다() PASSED
AuthApiTest > T1 health는 인증과 DB 없이 200() PASSED
AuthApiTest > T11 acceptPat=false 라우트는 PAT를 거절하고 JWT만 받는다() PASSED
AuthApiTest > T6 T7 첫 JWT는 users를 만들고 이메일 변경만 반영하며 이름은 덮지 않는다() PASSED
AuthApiTest > T4b 헤더와 페이로드 클레임이 비원시 JSON 타입이어도 500이 아니라 401() PASSED
AuthApiTest > T3 미존재 루트 경로도 규격 404() PASSED
AuthApiTest > T8 같은 사용자의 동시 첫 요청 10개는 모두 200이고 users는 1행() PASSED
AuthApiTest > T16 CORS는 허용 출처에만 헤더를 주고 자격 증명은 허용하지 않는다() PASSED
AuthApiTest > T13 PAT 사용 기록은 60초 이상 지났을 때만 갱신한다() PASSED
AuthApiTest > T2 미존재 v1 경로는 토큰 유무와 무관하게 404() PASSED
AssetApiTest > WT18 소유자 plan 상한 — 늘리는 쓰기만 막고 editor가 써도 소유자 기준() PASSED
AssetApiTest > WT10 자산 — 해시 불일치·재업로드·형식 판별·크기 상한·누락 조회·응답 헤더() PASSED
FrameSyncApiTest > WT9 이력은 덮어쓰이기 직전 상태만 간격·작성자 조건으로 남기고 최근 20개만 유지() PASSED
FrameSyncApiTest > WT11 본문 구조 위반은 정확한 path로 400, 없는 자산은 ASSET_MISSING, DB 불변() PASSED
FrameSyncApiTest > WT6 저장·충돌·재생 — 같은 base 두 번째는 409, 같은 saveId 재전송은 같은 결과() PASSED
FrameSyncApiTest > WT7 같은 base로 동시 10개 저장은 정확히 1개만 성공() PASSED
FrameSyncApiTest > WT12 본문 상한 — 길이 헤더는 읽기 전에, 청크는 상한에서 멈추고 413() PASSED
FrameSyncApiTest > WT8 교체와 옛 문서 저장 경합 — 200 또는 DOCUMENT_REPLACED만, 고아 이력·교착 없음() PASSED
PartApiTest > WT17 파츠 — 재생·자산 누락·dataURL·상한·viewer·남의 프로젝트·멱등 삭제() PASSED
WorkspaceApiTest > WT13 작업공간 경로는 PAT를 받지 않는다() PASSED
WorkspaceApiTest > WT1 남의 프로젝트와 없는 프로젝트는 R3~R12 모두 같은 404, A 데이터 불변() PASSED
WorkspaceApiTest > WT2 viewer는 읽기만 되고 쓰기는 403 READ_ONLY, DB 불변() PASSED
WorkspaceApiTest > WT14 프로젝트 삭제는 그 프로젝트의 행만 연쇄로 지운다() PASSED
WorkspaceApiTest > WT5 문서 교체 — 생성·재생·충돌·정상 교체() PASSED
WorkspaceApiTest > WT4 생성 멱등·id 충돌·이름 규칙·프로젝트 개수 상한() PASSED
WorkspaceApiTest > WT3 editor는 쓰기 200, 삭제는 403 OWNER_ONLY() PASSED
WorkspaceApiTest > WT15 문서 메타 규칙 위반은 400과 detail path() PASSED
BUILD SUCCESSFUL in 22s
```

- 총 41개 테스트 전부 통과(기존 24개 + 신규 WT1~WT18 17개), 경고 0.
- 최초 전체 실행에서 `ErrorFormatTest.T20`이 `V3__workspace.sql` 추가에 따른 마이그레이션 수(2→3) 및 `dyh` 스키마 테이블 수(3→9) 불일치로 1건 실패했고, 사용자 승인 후 기대값을 갱신(`b454364`)하여 41/41 통과를 확인했다.

### 3.2 루트 단위·규칙 테스트

```text
$ npm test
ℹ tests 35
ℹ suites 0
ℹ pass 35
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

### 3.3 명세 §10 정적 체크리스트

- **파일 범위:** `git diff --name-only main...HEAD` — 시니어 구현 17파일(§2 일치) + `ErrorFormatTest.kt`(T20 갱신) + 운영 문서 4파일, `frontend/`·`.github/` 무변경.
- **트랜잭션 밖 계산(시니어 확인, §4.7):** `MessageDigest`·`validateFrame`·`validateDocument`·`encode(`·`gzip(`·`gunzip(`·`prepareDocument`·JSON 해석 호출 모두 `dbQuery {` 밖.
- **소유자 ID(시니어 확인, §4.7):** `WorkspaceRoutes.kt`의 사용자 id 16곳 모두 `auth.userId`(`call.requireAuth()`).
- **인코딩·줄바꿈:** 새·수정 파일 UTF-8(BOM 없음)·LF 확인 완료.

### 3.4 미실행 범위

- 루트 E2E(`npm run test:e2e`): 프런트(`frontend/`) 무변경으로 로컬 생략(PR CI에서 실행 확인).
- 실제 Supabase 토큰·Cloud Run 환경: 호스팅 리소스 생성 금지 범위 밖.
- Safari WebP 인코딩 지원: Chromium만 측정(F5-3에서 확인).

## 4. 시니어 변이 검사 요약 (`진행_F5.md` §4.7)

- ① 프로젝트 행 `FOR NO KEY UPDATE` 제거 → WT7·WT8 실패 ② `saveId` 재생 분기 무력화 → WT6 실패 ③ 스냅샷 간격 0 → WT9 실패 ④ 작성자 조건 제거 → WT9 실패 — 4종 모두 각각 되돌림·`cmp` 확인 완료.

## 5. 명세와 달라진 점 (`진행_F5.md` §4.7 — 계약 영향 없음)

1. `registerWorkspaceRoutes`에 `parts: PartService?` 인자 추가(§3 목록에 파츠 서비스 누락).
2. `replaceDocument(userId, projectId, doc: PreparedDocument)`·`PartService.put(…, part: PreparedPart)` — 검증·재직렬화·gzip·variants/actions JSON을 한 묶음으로 트랜잭션 밖에서 만들어 넘긴다(§3의 `req, refs` 대신).
3. 서비스 3개와 `module`에 `limitsOf`/`planLimits: (Plan) -> PlanLimits = PlanLimits::of` 주입(WT18 상한 주입).
4. `UsersTable`에 `plan` 열 추가(W21 필요). 새 표 이름은 DDL에 맞춰 `FrameHistoryTable`·`ProjectPartsTable`. `frames`·`frame_history`의 `source` 열은 Exposed `ColumnSet.source`와 겹쳐 Kotlin 속성 이름만 `writeSource`.
5. `InvalidInputException`에 선택 인자 `detail` 추가(§4.3 `detail{path,reason}`·`ASSET_MISSING`).
6. JSON 중첩 64단계 초과는 파싱 전에 400 형식 오류(깊은 중첩의 `StackOverflowError` 500 방지).
7. 테스트 지원: `TestMember.insert` 외에 `TestDb.reset`의 `TRUNCATE projects CASCADE`, `TestDb.setPlan`, `TestUser`, 작업공간 픽스처 `Ws`.
8. `ErrorFormatTest.kt` T20의 기대 마이그레이션 수(2→3) 및 `dyh` 스키마 테이블 집합(3→9)을 `V3__workspace.sql`에 맞춰 갱신(`b454364`).

## 6. 리뷰·CI

- **CI 결과(커밋 `422b537`, 실행 [47267178904](https://github.com/choise-hun/drawyourhtml/actions/runs/47267178904)):**
  - `Detect code changes` pass (5s)
  - `Kotlin test (JDK 21)` pass (1m13s, 건너뛰지 않음)
  - `Test (Node 22)` pass (10s)
  - `E2E (Playwright) (1)~(16)` 전부 pass
  - `CI ok` pass (2s)
- **Codex 자동 리뷰(커밋 `422b537`, 2026-12-04):** P2 3건 — 실제 코드 대조 결과 모두 타당한 PostgreSQL 격리 수준·잠금 순서·동시성 경합 결함으로 확인됨. 동시성·트랜잭션 설계 판단과 경합 회귀 테스트가 필요하므로 **시니어 3-P**로 인계한다.

| # | 위치 | 지적 요지 | 판단 | 처리 근거 |
| --- | --- | --- | --- | --- |
| 1 | `WorkspaceService.kt:279` ([코멘트](https://github.com/choise-hun/drawyourhtml/pull/21#discussion_r4795329905)) | `GET /document`에서 `READ COMMITTED` 아래 `projectRow`와 `FramesTable` 조회 사이에 문서 교체가 커밋되면 옛 문서 메타 + 빈 프레임 목록 반환 가능 | 타당 | 시니어 3-P 인계(일관 스냅샷·잠금 순서·교착 방지 검토 및 동시성 회귀 테스트 필요) |
| 2 | `PartService.kt:88` ([코멘트](https://github.com/choise-hun/drawyourhtml/pull/21#discussion_r4795329918)) | 파츠 199개 상태에서 다른 ID 동시 PUT 시 `count()` 경합으로 200개 상한(`PART_LIMIT`) 초과 가능 | 타당 | 시니어 3-P 인계(프로젝트 범위 잠금 직렬화·교착 방지 및 동시성 회귀 테스트 필요) |
| 3 | `WorkspaceService.kt:200` ([코멘트](https://github.com/choise-hun/drawyourhtml/pull/21#discussion_r4795329924)) | 프로젝트 9개 상태에서 같은 새 ID 중복 생성 경합 시 user 잠금 획득 후 `existing` 재조회 없이 `PROJECT_LIMIT` 409 발생 가능 | 타당 | 시니어 3-P 인계(잠금 획득 후 재생 재확인 및 동시성 회귀 테스트 필요) |
