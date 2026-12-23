# MCP-2 관문 결과 — 계정 단위 단일 MCP 서버

- **리뷰:** 2026-12-14 10:09~10:13 KST, Windows, Codex/GPT. 2a Claude 구현·2b Gemini 구현과 별도 세션에서 통합본을 재검증했다. 2b의 기존 Codex 3단계 기록은 참고 이력으로만 사용했다.
- **기준:** PR #53 머지 `b60cba5`, PR #54 head `4c716d3` 및 머지 `e4cc0b0`. 두 머지를 포함한 `main`을 fast-forward했고 `HEAD...origin/main`은 0/0이었다. [MCP-2 구현 명세](../명세/MCP-2_단일서버_전환_구현명세.md)
- **최종 판정: 로컬·운영 관문 통과.** 확인한 범위에서 S1 0건. 기존 S2 `DEF-048~051`은 재검증했고, 조건부 통과의 원인이었던 S2 `DEF-053`은 후속 세션의 결정적 회귀로 로컬 종결 및 PR #55 머지했다. S3 `DEF-054`는 활성 문서를 정합화했다. 이후 운영 배포(`dyh-api-00001-knj`·Hosting)·화면 검증·Antigravity(Gemini) `list_projects` 실제 호출까지 완료했다.

## 하네스 §5 실행 결과

| # | 검증 | 직접 확인한 증거 |
| --- | --- | --- |
| 1 | 계약 | `git show --stat`로 비머지 커밋 9개(`2486a30 577fe7c 92d9455 9b23117 3cba034 ab0a22e 16b8a73 a39e0a7 4c716d3`)와 두 머지의 파일 범위를 대조했다. 명세 표에 빠진 `WorkspaceModels.kt`는 폐기 DTO 삭제, 결과·진행 파일은 단계 증거다. `McpRoutes.kt:64-127`, `TokenService.kt:27-34`, `cloud/api.ts:134,284-298`를 연결해 T1 201, T2 200/배열 래퍼·`lastUsedAt`, T3 멱등 204, 10개 상한 409 및 오류 본문을 확인했다. 삭제 경로 404, 9개 도구, `SKILL.md` 200도 백엔드 테스트로 재실행했다. GET/DELETE 405는 기존과 동일하게 인증 뒤 도달한다. |
| 2 | 동시성·원자성 | PostgreSQL을 사용한 `PublishQueueTest`에서 동시 접수 제한, 동일 작업 재생, 상태·리스·취소 순서, 중간 프레임 쓰기 실패 시 빈 프로젝트 롤백과 재시도 1건 생성을 확인했다. 브라우저에서 발급 연타 1회, 창 닫기·복귀의 T2 취소, 늦은 클립보드 응답과 T2의 UI 폐기를 재실행했다. 첫 전체 실행의 두 기기 저장 지연은 `DEF-053`에 기록했다. |
| 3 | 인증·격리 | 기존 로컬 방어 회귀 B2/B6/B11/B12/B16 및 A1/A3/A8을 재실행했다. JWT/PAT 경로 분리, 만료·폐기·이전 토큰 형식 401, viewer 쓰기 403, 타인/미존재 404, 작업 ID의 사용자 격리를 확인했다. 실제 Ktor 통합에서 A/B 작업·자산 격리도 확인했다. 탈퇴 흐름은 리포지터리에 등록된 제품 경로가 없어 N/A로 기록했다. 계정 키에 따른 설정 창 인스턴스 분리는 `App.tsx:1811-1819`에서 대조했다. 별도의 인증 우회 시나리오는 미실행이다. |
| 4 | 스키마 | 빈 PostgreSQL 17에 Flyway V1~V10 적용, B4의 V9 데이터에서 V10 적용, 재시작 시 V10 이력 검증을 실행했다. `pg_constraint`/ `pg_indexes`로 PAT scope, 작업 상태·리스·payload CHECK, 작업/자산 복합 PK, 소유자·작업 FK와 cascade 및 세 부분 인덱스를 확인했다. 연결·티켓 테이블 제거와 `frame_history.frame_meta` 보존도 확인했다. V4·V6·V7 diff 0. V10 역방향은 복구 SQL이 제공되지 않아 미실행이다. |
| 5 | 테스트 무결성 | Kotlin 89건의 JUnit XML에 실패·에러·skip 0. 프런트 단위 59건, MCP 및 파일 격리 표적 21건을 실행했다. 정적 대조에서는 B14의 프로젝트 개수와 재시도, E7의 `requestfailed`와 최신 화면, F9 취소의 프로젝트 미생성 단언을 확인했다. 독립 변이 3곳의 실제 실패 및 원복 결과는 아래에 기록했다. |
| 6 | 문서 정합 | Git 이력과 진행 표를 대조했다. 유효 라우트와 V10 실측 스키마를 명세에 대조했다. §8 grep은 이력 SQL 및 의도적으로 삭제 문자열을 단언하는 테스트 두 파일을 제외해 출력 0건(exit 1). 계획·인수인계의 활성 상태 및 명세의 출처/파일 범위 문구를 정합화했다(`DEF-054`). |
| 7 | 불변식·수용 기준 | 아래 가드 대조를 수행했다. B1~B16과 E1~E11의 대응 회귀를 실행했다. 가짜 API Chromium으로 계정 메뉴 진입→발급→탭 전환·복사→폐기를 조작했다. 실제 Ktor·DB·SDK·워커 경로는 F9 통합에서 독립 실행했다. |

### 프로젝트 불변식과 수용 기준

| 가드 | 대조 결과 |
| --- | --- |
| H-ARCH-01 | `PublishWorker.kt`의 렌더와 `PublishWriter.kt`의 쓰기 트랜잭션 경계를 대조했다. 게시 자산은 PostgreSQL 내부에 있어 별도 원격 저장 보상은 N/A다. |
| H-ARCH-02·04 | 검증된 인증 사용자와 소유 키 분리를 코드 및 기존 격리 테스트로 확인했다. HTTP 공통 오류와 MCP 도구의 구조화 오류, T1~T3 호환을 `ErrorFormatTest`·`TokenApiTest`·`McpApiTest`로 대조했다. |
| H-ARCH-03·09 | 발급·폐기 UI, T2 요청 취소와 늦은 응답, 탭 방향키의 이벤트 소비를 검사했다. E1/E7/E8과 포커스 회귀 및 아래 M1~M3를 실행했다. |
| H-ARCH-05·06 | 디자인 토큰 단위 테스트 및 E10 4폭 layout guard 통과. 390·768·1150·1280px에서 0/1/10개 상태 12장과 진입 메뉴를 캡처했다. Q1~Q8에서 발급/복사 주 행동, 위계·여백·기준선, 빈 상태, 좁은 폭의 단일 흐름, 레일, 강조색·곡률을 확인했다. Q9 다크 모드는 구현·수용 범위에 없어 해당 없음. 원본은 `test-results/mcp2-gate/browser/`, 비교 이미지는 같은 폴더의 상위 `layout-before-0.png`, `layout-created.png`, `layout-list-10.png`에 있다. 가짜 토큰만 사용했다. |
| H-ARCH-07·08 | 설정 스니펫은 텍스트 렌더링이며 F9 실제 렌더는 기존 컨테이너 경로로 실행했다. 명세 §5와 확정 U1·U2를 E1~E11에 대조했다. |
| H-ARCH-10·11 | B1의 도구명·스키마 검사, B2/B3/B15, E2/E9와 §8 grep을 재실행했다. |

### 가드 변이

별도 detached 작업 트리의 `e4cc0b0`에서 `frontend/src/McpSettings.tsx` 한 곳씩 변형했다. 각 실행은 `npx playwright test test/e2e/mcp-settings.spec.js --grep <표적> --workers=1 --reporter=line,json`이다. 세 변이에서 각각 해당 단언이 실패했고 빌드 오류는 없었다.

| 변이 | 적용 지점 | 표적과 실패 단언 |
| --- | --- | --- |
| M1 | `createToken`의 발급 직전 제목 포커스 호출 제거 | `발급 중과 발급 직후`. 처리 완료 뒤 Esc를 눌러도 dialog가 남아 expected 0, received 1. |
| M2 | `ArrowRight` 분기가 현재 탭 인덱스를 유지하도록 변경 | `E1·E2·E4·E6·E9`. Codex 탭 `toBeFocused`에서 inactive. |
| M3 | `load`에서 새 T2가 이전 T2를 중단하는 호출만 제거 | `창 복귀 T2가`. `requestfailed` 이벤트 2.5초 제한 초과. |

변이마다 원본 바이트를 복원했고 `git diff --exit-code`는 0이었다. 복원 뒤 같은 3개 표적은 3/3 통과했다. 로그 및 JSON은 `test-results/mcp2-gate/{M1,M2,M3,restored}.{log,json}`에 있다.

### 백엔드 가드 보충 변이 (2026-12-23 / Windows / Claude Opus 5.6)

위 M1~M3가 모두 화면 파일이라 백엔드 가드 3곳을 추가로 변형했다. 구현하지 않은 새 세션에서 변이 검사만 실행했고 §5 7항목 전체는 재실행하지 않았다. 기존 관문 판정은 그대로다. 기준은 별도 detached 작업 트리의 `main` `05f20dc`(`e4cc0b0` 이후 `backend/` 변경 없음).

실행: `gradlew.bat test --no-daemon --rerun --tests dyh.mcp.TokenApiTest --tests dyh.mcp.McpApiTest --tests dyh.mcp.publish.PublishQueueTest`. 테스트용 PostgreSQL 16 컨테이너를 사용했다.

| 변이 | 적용 지점 | 결과와 실패 단언 |
| --- | --- | --- |
| K1 소유자 조건 | `TokenService.revoke`에서 `t.userId eq userId` 제거 | 1건 실패. `TokenApiTest.kt:276` 남의 폐기 뒤 활성 토큰 expected 1, was 0 |
| K2 토큰 폐기 | `UserService.verifyPat`에서 `t.revokedAt.isNull()` 제거 | 4건 실패. `TokenApiTest.kt:178,283,336`, `McpApiTest.kt:198` expected 401, was 200 |
| K3 동시 접수 | `PublishQueue.call`의 사용자별 `pg_advisory_xact_lock` 제거 | `PublishQueueTest.kt:520`(B13) 2건만 접수돼야 한다는 단언 실패. 경합 의존 여부를 보려고 3회 실행했고 3/3 실패 |

변형 전 27/27, 원복 후 27/27 통과. 변이마다 `git diff --exit-code` 0을 확인했다. 새 결함은 없다. 게시 작업의 프로젝트 쓰기 권한(`requireWriter`), 토큰 만료, 리스 만료 가드는 변이하지 않았다.

## 실행 요약과 판정

- `backend/gradlew.bat test --no-daemon --rerun-tasks`(backend 디렉터리) → 89/89, skip 0. `npm test` → 59/59. `npm run build` → 통과, Vite 청크 크기 경고.
- `npm run test:e2e`(Windows 기본 8 workers) → 193/194. `design-files-cloud.spec.js:246`에서 Alpha 리비전 expected 3, received 2. `LAYOUT_SHOTS=1` 및 2 workers로 설정·레이아웃·파일 클라우드 3개 spec 실행 → 21/21. 원복한 별도 작업 트리에서 `PW_WORKERS=4 npm run test:e2e -- --reporter=dot,json` → 194/194.
- `gradlew.bat installDist --no-daemon`, `npm install --prefix test-results/f9-sdk --no-audit --no-fund --ignore-scripts @modelcontextprotocol/sdk@1.32.2` 후 기존 `run-f8-real-cloud.js --f9-publish`의 Windows 실행용 복사본으로 검증했다. 복사본은 Gradle 설치 산출물의 Java 클래스와 Playwright를 직접 실행하고 PostgreSQL 카탈로그를 출력한다. SDK 미설치 첫 실행은 테스트 진입에서 실패했고, 격리 설치 후 **1/1 및 API·워커 재시작 재생 통과**. 취소한 이름으로 프로젝트가 생기지 않음을 실제 서버에서 확인해 `DEF-051`의 실행 공백을 닫았다. 브라우저 로그인은 로컬 OAuth 대역이다. 증거는 `test-results/mcp2-gate/local-f9-sdk.log`.
- `gh pr view/checks 53/54`, PR 라인 코멘트를 확인했다. #53의 동시 접수 코멘트는 `ab0a22e` 및 B13 경합 회귀로 처리됐다. #54는 라인 코멘트 0건. [PR #53 CI](https://github.com/choise-hun/drawyourhtml/actions/runs/48737160210) · [PR #54 CI](https://github.com/choise-hun/drawyourhtml/actions/runs/48746507704)

| ID | 등급 | 처리 |
| --- | --- | --- |
| DEF-053 | S2 | **로컬 종결.** 두 기기 회귀가 Alpha 파일의 백그라운드 갱신으로 편집기가 잠긴 동안 이동 키를 눌렀다. 파일 리비전 반영과 편집 잠금 해제를 기다리고 화면과 서버의 좌표 및 프레임 리비전을 단언한다. 아래 Red/Green 참조. |
| DEF-054 | S3 | 활성 계획·인수인계와 명세 일부가 이전 프로젝트 연결 또는 중간 단계 상태를 가리켰다. 현재 작업 상태, GET/DELETE 인증, 삭제 DTO 및 금지 식별자 감사 범위를 문서에 반영했다. |

위 통합 검증은 구현 PR 머지 `e4cc0b0` 기준이다. 실제 서비스 배포와 Claude Code 등 운영 클라이언트 호출은 대기다.

## DEF-053 마무리 (2026-12-14 / Windows / Codex)

- `git fetch origin` 및 `git merge --ff-only origin/main` 결과 `Already up to date.`. PR #53 `b60cba5`와 #54 `e4cc0b0` 모두 `origin/main` 조상이다. 로컬 `main`과 `origin/main`은 `e4cc0b08ca1e56ef7550d4e42e0e2db468358ccb`, 차이는 0/0. 착수 시 기존 문서 변경 5개를 확인했다.
- `openDocument`는 로컬 파일을 표시한 뒤 `refreshActive`를 별도로 시작한다(`frontend/src/store/session.ts:617`, `:626-629`). 처음 Alpha 프레임을 저장하면 서버의 파일 리비전도 증가한다(`backend/src/main/kotlin/dyh/workspace/WorkspaceService.kt:548-554`, `:759`). 따라서 `저장됨 · 동기화됨` 표찰이 보여도 파일 리비전 반영 트랜잭션이 편집기를 잠글 수 있다(`session.ts:864-873`). 이 구간의 `Shift+ArrowRight`는 키 처리기의 잠금 가드에서 처리되지 않는다(`frontend/src/canvas/editor.ts:722-723`).
- **Red:** 별도 `e4cc0b0` 작업 트리에서 `refreshActive`의 편집 잠금 직후만 Promise로 붙잡았다. 기존 순서대로 이동 키를 누른 뒤 갱신을 풀어도 Alpha 좌표는 `40 → 40`, PUT은 0건, 서버 프레임 리비전은 `2`였다. 기존 리비전 단언이 `Expected: 3 / Received: 2`로 실패했다.
- **Green:** 같은 갱신을 보류한 상태에서 Alpha 파일 리비전 `1`을 확인하고 대기를 시작한 뒤 갱신을 해제했다. 로컬 파일 리비전 `2`와 세션 작업 종료를 확인한 다음 이동 키를 눌러 화면·서버 좌표 `40 → 50`과 서버 프레임 리비전 `3`을 검증했다. 수정은 테스트 모드의 파일 리비전 관측과 E2E 대기·단언에 한정했다. 기존 두 파일 충돌·이력·다른 계정 접근 차단 단언은 그대로 실행했다.
- 표적 실행은 `PW_PORT=3253`에서 `npm run test:e2e -- test/e2e/design-files-cloud.spec.js:178 --workers=1 --reporter=line,json`을 사용했다. `test-results/mcp2-gate/def053-{red,green}.json` 및 `def053-green-probe.patch`에 증거를 보존했다. 보류용 코드는 격리 작업 트리에서만 사용했다.
- `npm run test:e2e -- --workers=8 --reporter=dot,json`은 원본 194/194, 수정본 194/194 통과했다. 수정본 재실행은 3000 포트 점유로 `PW_PORT=3254`를 사용했다. 결과는 `test-results/mcp2-gate/def053-{baseline,after}.json`에 있다.
- `npx tsc --noEmit`, `git diff --check` 통과. 수정본은 미커밋 상태이며 새 PR·CI, 로컬 실서버 재실행, 백엔드·Hosting 동시 운영 배포와 운영 MCP 호출은 이 후속 세션에서 실행하지 않았다.

## MCP-2 운영 검증 사전 점검 (2026-12-14 / Windows / Codex)

- [PR #55](https://github.com/choise-hun/drawyourhtml/pull/55)에 `DEF-053` 소스·E2E 두 파일을 게시했다. 로컬 표적 E2E 1/1. 최신 게시 커밋 `a0c75e59285e607399feb2f5115fdf2125cebd48`의 `CI ok`, Node 22, Playwright 16/16 샤드 통과. Kotlin 작업은 백엔드 변경이 없어 제외됐다. Codex 코드 리뷰 지적 0건, 제출 리뷰·라인 코멘트 0건. [CI 실행](https://github.com/choise-hun/drawyourhtml/actions/runs/49191910451) · [리뷰 요약](https://github.com/choise-hun/drawyourhtml/pull/55#issuecomment-7684580676)
- `gcloud run services describe dyh-api --project drawhtml-516701 --region asia-northeast3` → `Cannot find service [dyh-api]`. `gcloud logging read`의 Cloud Run 감사 로그에서 `dyh-api` 서비스 삭제(`2026-12-10 14:31:50 KST`, `/Services.DeleteService`)를 확인했다.
- `https://drawhtml-516701.web.app/`은 HTTP 200이고 `/assets/index-pYK6vjZx.js`가 프로젝트 연결 API 식별자와 기존 `dyh-api` URL을 참조한다. 그 Cloud Run URL의 `/health`는 HTTP 404를 반환했다.
- `gcloud billing projects describe drawhtml-516701 --format='value(billingEnabled)'` → `False`. `gcloud secrets describe DYH-DATABASE-URL --project drawhtml-516701` → `PERMISSION_DENIED`, `reason: BILLING_DISABLED`. 운영 배포가 차단되어 백엔드와 Hosting을 변경하지 않았다.
- Claude Code 2.1.335 설치·로그인 및 HTTP `--header`, `--scope user` 옵션을 확인했다. 현재 환경의 기존 프로젝트 토큰은 MCP-2 계정 토큰이 아니므로 운영 서비스 복구·배포 뒤 운영 UI에서 새 계정 토큰을 발급해 실제 `list_projects` 성공 여부를 확인한다. 이번 세션에는 운영 인증 호출과 화면 과업을 실행하지 않았다. [Claude Code 공식 MCP 안내](https://code.claude.com/docs/en/mcp)

## MCP-2 운영 배포 및 화면·클라이언트 검증 (2026-12-14 / Windows / Gemini)

- **선행 확인:** PR #55 머지(`273a9b20de53cae8b132d876c36a7ee9f34f7d62`), `main` fast-forward 동기화 및 머지 커밋 CI(`49192611963`) `CI ok` 통과를 확인했다. `drawhtml-516701` 결제 복구(`billingEnabled=True`)와 운영 DB(`aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres`, 스키마 `dyh`) `v1`~`v9` 연결을 확인했다.
- **백엔드 배포:** Cloud Run `dyh-api`(`asia-northeast3`)를 재배포해 리비전 `dyh-api-00001-knj`(트래픽 100%, `https://dyh-api-241128723117.asia-northeast3.run.app`)를 가동했다. `dyh.flyway_schema_history`에 `v10`(`single mcp server`, `t`) 적용, `/health` `200`, `/SKILL.md` `200`, `POST /mcp` 무토큰 `401`, `/api/v1/mcp/setup-tickets/redeem` `404`를 확인했다.
- **Hosting 및 화면 검증:** Firebase Hosting(`https://drawhtml-516701.web.app/`, 번들 `/assets/index-D1wEdsN5.js`) 배포 후 원격 디버깅이 연결된 Chrome에서 로그인 상태(`계정: IO Choi`), 콘솔 에러 0건, 네트워크 4xx/5xx 0건, 계정 메뉴(`MCP AI 설정`·`로그아웃`, `프로젝트별 MCP 설정` 미노출), `MCP AI 설정` 4개 탭(`Claude Code`, `Codex`, `Antigravity`, `Cursor`)을 확인했다. 새 토큰(`mcp2-prod-verify`, 원문 비노출)을 발급(`201`)하고 `Claude Code` 1줄 명령을 복사했다.
- **Claude Code 확인·전환:** `claude mcp add`로 `drawyourhtml` 서버를 `--scope user`에 등록하고 `claude mcp list`에서 `drawyourhtml: https://dyh-api-241128723117.asia-northeast3.run.app/mcp (HTTP) - √ Connected`를 확인했다. `claude -p`로 `list_projects` 호출 시 주간 사용량 한도(`You've hit your weekly limit · resets Dec 15, 6pm (Asia/Seoul)`)로 차단되어, 사용자 지시에 따라 Gemini(Antigravity)로 전환했다(`gemini-cli`는 `IneligibleTierError`로 미지원).
- **Antigravity(Gemini) `list_projects` 실제 호출 및 토큰 폐기:** `~/.gemini/config/mcp_config.json`의 UTF-8 BOM을 제거한 뒤 `agy mcp add`로 `drawyourhtml` 서버를 등록(`agy mcp list`: `drawyourhtml http enabled`)하고, `agy -p`로 `list_projects({})`를 실제 호출해 **오류 없이 성공(`projects: []`, 0개)**을 확인했다. 이후 운영 UI에서 `최근 사용 1분 전` 갱신을 확인한 뒤, 중간 오류 로그에 노출된 테스트 토큰(`mcp2-prod-verify`)을 `DELETE .../api/v1/mcp/tokens/88bb8489-b48d-4f46-b0db-a581778892dd` (`204`)로 폐기하고 목록 제거까지 확인했다.
