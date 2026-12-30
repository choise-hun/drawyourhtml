# EDIT 관문 — 조건부 통과

- **리뷰:** Claude Opus 5.6, EDIT를 구현하지 않은 새 세션 · 2026-12-30 KST · macOS, 설치된 Chrome
- **구현 모델:** 기록의 역할은 시니어 구현, 주니어(Gemini) 게시다. 시니어의 정확한 모델은 저장소 기록으로 확인하지 못했다. 같은 회사 모델일 수 있어 하네스 §5.1의 세 조건과 협업 설명서 §4.4-4 반증 리뷰를 적용했다.
- **대상:** PR #83·#84·#85(모두 MERGED), 기준 `707380e` → `main` `83235ba`

**판정 근거:** S1 0건. S2 4건은 로컬에서 수정하고 재검증했다. S3는 `DEF-075`로 기록했다. 관문 리뷰 당시 실제 한글 입력기, 실서버·실계정, 실제 MCP 클라이언트, 사용자 UX 판정이 미검증이라 "통과"가 아니라 "조건부 통과"다. 이후 머지 및 운영 확인 현황은 §8을 따른다.

## 1. 결함과 수정

| ID | 수정 전 관측 | 수정 | 재현 테스트 |
| --- | --- | --- | --- |
| DEF-071 S2 | 글을 적는 중 연결이 끊기면 캔버스 글, 속성 칸의 요청 글, 시안 글자가 모두 사라짐. 다른 곳의 저장으로 화면이 갱신돼도 같음. 저장된 데이터는 잃지 않음 | `editor.ts` `finishWriting()` 추가. `setLocked(true)`와 `App.tsx`의 도구 차단 직전에 호출. 쓰기 권한을 잃은 경우는 제외 | `edit-annotations.spec.js` DEF-071 2건 |
| DEF-072 S2 | 글 없이 둔 요청이 있을 때 다른 요청의 이동을 실행 취소하면, 다음 표시가 새 요청이 아니라 예전 요청에 붙음 | `editor.ts` `undo()`. 이번 취소로 글을 잃은 요청과 다시 실행으로 돌아온 요청만 이어 적음 | 같은 파일 DEF-072 |
| DEF-073 S2 | 아트보드 밖 시작 차단과 미리보기 표시 숨김을 지워도 테스트가 모두 통과 | 제품 코드 변경 없음. 검사 2건 추가 | 같은 파일 DEF-073 2건 |
| DEF-074 S2 | MCP `dyh://schema/frame-content`가 `drawingVersion`·`drawing`을 금지. 스키마대로 만든 본문은 그리기가 있는 시안에서 400 | 스키마에 두 키 추가, `update_frame` 설명 보완. 서버 검증 규칙은 그대로 | `EditDrawingTest` DEF-074 |

원격 갱신과 겹친 글은 수정 후 기기에 남고 기존 충돌 처리("충돌 · 확인하기")로 넘어간다.

## 2. 하네스 §5 직접 검증

1. **계약.** 코드 커밋 8개를 `git show --stat`으로 보고 명세 §2~§4와 대조했다. 어긋난 것은 `DEF-074`.
2. **경합·원자성.** 저장·이력·재게시는 같은 트랜잭션의 프로젝트 잠금 안에서 표시 누락을 검사한다. 프런트 공격에서 `DEF-071` 발견. 같은 saveId 재전송과 revision 충돌은 Kotlin 시험으로 확인.
3. **격리.** 타인 404, 보기 전용 403, 권한 회수 뒤 404, `read_frame`의 표시 제외를 Kotlin 시험으로 확인. 인증 코드는 바뀌지 않아 토큰 위조·만료는 따로 공격하지 않았다.
4. **스키마.** 서버 마이그레이션 없음(해당 없음). IndexedDB v1·v3·v4 → v6 보존을 E2E로 확인.
5. **테스트 무결성.** EDIT 테스트에 `skip`·`only`·고정 대기 없음. 변이는 §3.
6. **문서.** 어긋난 상태와 링크는 `DEF-075`.
7. **불변식.** 1 `design_rules` 통과, 2 `DEF-071` 수정, 3 배치 spec 통과, 4 `innerHTML` 계열 없음(글은 평문), 5 시안 A+A 대조, 6·7·8 위 2·3번과 Kotlin 시험. AI 표시 캡처를 390·768·1150·1280에서 보았고 겹침·잘림은 없었다.

## 3. 변이

한 번에 하나씩 바꾸고 되돌렸다. 예외로 B1~B4는 한 번에 적용했고, 서로 다른 단언이 실패했다. 복원은 백엔드 `git checkout` 뒤 `git status`, 프런트 `cmp`로 확인했다.

| 변이 | 지운 가드 | 결과 |
| --- | --- | --- |
| B1 | `WorkspaceService` 누락 쓰기 차단 | `EditAnnotationTest`·`HistoryApiTest` 실패: 400 기대, 200 |
| B2 | `read_frame`의 표시 제외 | `EditAnnotationTest` 실패: `annotations` 노출 |
| B3 | `PublishWriter` 재게시 차단 | `PublishQueueTest` 실패: 예외 없음 |
| B4 | MCP 그리기 원형 비교 | `EditDrawingTest` 실패: 예외 없음 |
| B5 | `update_frame`의 표시 되붙이기 | `EditAnnotationTest` 실패: 400 |
| F1 | 고른 요청만 전달 | V4·V6·MCP 전문 3건 실패 |
| F2 | JSON 준비 뒤 다운로드 | V4·V6 2건 실패 |
| F3 | 배율 단계 `>` → `>=` | `edit-zoom` 2건 실패 |
| F4 | 아트보드 밖 시작 차단 | **처음에는 살아남음** → `DEF-073` 추가 뒤 실패 |
| F5 | 표시 잠금 | V5 보기 전용 실패 |
| F6 | 미리보기 표시 숨김 | **처음에는 살아남음** → `DEF-073` 추가 뒤 실패 |
| F7 | 미지원 서버에 조용히 누락 | `cloud-content.test.js` 실패 |
| F8~F10 | 이번 수정 3곳 | `DEF-071` 2건·`DEF-072` 실패 |

## 4. 실행 근거

로그는 `test-results/edit-gate/`(Git 제외). E2E는 `PW_CHANNEL=chrome`.

| 대상 | 명령·범위 | 결과 |
| --- | --- | --- |
| 수정 전 `83235ba` | RemoteBuild `verify` / `backend` | Node 144/144 / Kotlin 100/100 |
| 최종 | RemoteBuild `verify` / `backend` | 빌드 성공, Node 144/144 / Kotlin 101/101 |
| 최종 | E2E `edit-`·`templates-request`·`frames-view`·`cloud`·`design-files-cloud`·`projects`·`history`·`editor`·`export-view`·`parts`·`local-design` | 173/173 |
| 최종 | `git diff --check` | 출력 없음 |
| 4단계 전체 회귀 | RemoteBuild `verify` / `backend` | 빌드 성공, Node 144/144 / Kotlin 101/101 |
| 4단계 전체 회귀 | `PW_WORKERS=4 PW_PORT=3398 npm run test:e2e` (Playwright 지정 Chromium v1255, `DEF-001` 포함) | 391/392 통과 (`templates-gallery.spec.js:202` 카드 렌더링 대기 누락 1건 실패 → 1줄 보강 후 단독 재실행 9/9 통과) |
| 4단계 PR·CI·리뷰 | [PR #86](https://github.com/choise-hun/drawyourhtml/pull/86) (`f9b3802`), `bash ~/config/bin/pr-wait.sh 86` | CI 20/20 통과(실패 0), Codex 자동 리뷰 완료(지적 0건, 미해결 스레드 0건) |

`canvas.spec.js`의 `DEF-001` 검사는 Chrome에서 실패한다(위 최종 E2E 범위에는 없음). EDIT 이전 `707380e`에서도 같은 값(46.6)으로 실패해 EDIT 회귀가 아니며, 4단계 전체 회귀에서 Playwright 지정 Chromium v1255로 통과를 확인했다.

## 5. DEF-075 기록 항목

- 이번에 고친 것: 인수인계·진행 파일의 머지 대기 문구, 계획의 끊긴 진행 파일 링크, 명세 머리의 "구현 전".
- 남김: 자동으로 채운 구현 목표를 사용자가 고친 뒤 요청 선택을 빼면, 뺀 요청의 글이 목표에 남는다. 적은 목표를 덮어쓰지 않는 계약과 맞물리고 복사 전에 화면에 보인다.
- 남김: 글을 적는 중 캔버스를 휠로 움직이면 입력 칸이 따라가지 않는다(코드로 확인, 확정 좌표는 문서 기준).
- 남김: `projects.spec.js`의 시험 이름은 v5인데 검사는 v6이다.
- 남김: Chrome에서 폭이 빠듯한 한 줄 글자(`0:14`)가 두 줄로 꺾인다. `DEF-001`과 같은 글자 처리이며 EDIT 이전부터 있었다. 실사용 브라우저의 문제라 별도 작업을 권한다.

## 6. 관문 리뷰 당시 미검증·미실행

실물 한글 입력기, 실서버·실계정, 실제 MCP 클라이언트, 외부 AI 실전달(별도 승인 필요), 사용자 UX 판정, Safari, 머지·배포.

## 7. 4단계 처리 및 파일 목록

- **브랜치:** `main` `83235ba`에서 `fix/edit-gate`를 생성.
- **커밋 대상 코드·테스트:** `frontend/src/App.tsx`, `frontend/src/canvas/editor.ts`, `test/e2e/edit-annotations.spec.js`(`DEF-071`~`073`), `backend/src/main/kotlin/dyh/mcp/McpTools.kt`, `backend/src/main/resources/mcp/frame-content.schema.json`, `backend/src/test/kotlin/dyh/mcp/EditDrawingTest.kt`(`DEF-074`), `test/e2e/templates-gallery.spec.js`(전체 회귀 중 발견된 카드 렌더링 대기 누락 1줄 보강).
- **커밋 대상 문서:** 이 파일, `완료/진행_EDIT.md`, `인수인계_메모.md`, 명세 EDIT, `계획/상용_서비스_계획.md`.
- **커밋하지 않을 것:** 미추적 `backend/bin/`.
- **하네스:** `~/config/drawyourhtml/team_docs/하네스_엔지니어링_규칙.md` 단일 파일 커밋 완료(`DEF-071`~`075`, `H-ARCH-12`·`13`).

## 8. 운영 배포 및 사용자 판정 · 2026-12-30 KST

- `gh pr view 86`에서 [PR #86](https://github.com/choise-hun/drawyourhtml/pull/86) → main MERGED(10:52:51) 확인. `git switch main`과 `git pull --ff-only` 후 로컬·원격 main은 `eac6827`로 일치. 미추적 `backend/bin/` 보존.
- 배포 전 Coolify 최근 완료 이력은 API `6cd8edb`, 웹 `2f1b834`, 메일 `7d93c7d`. 공개 API `/health` 200, 웹 번들 `index-cta0bdAk.js`.
- 배포 전 실계정 확인. 기존 셸 PAT는 `curl`에서 401. 운영 MCP 연결에 설정된 계정으로 `GET /api/v1/me` 200(`authKind=pat`, 계정 ID 존재), 두 버전 필드 모두 없음. 실제 MCP 클라이언트 `list_projects` 성공. 브라우저 로그인·저장·재열기와 MCP 쓰기는 미검증.
- 사용자 승인 후 Coolify에서 API와 웹만 순차 배포했다. 두 배포 모두 `eac6827`로 Dockerfile 빌드 및 배포 완료(`finished`, 컨테이너 healthy). 메일 워커는 변경하지 않았다.
  1. 10:55:59~10:57:56 API 배포. 10:58:04부터 공개 `/health` 200 및 실계정 PAT `GET /api/v1/me` 200, 계정 ID 존재, `drawingVersion=1`과 `annotationVersion=1`을 확인했다. 원격 main도 다시 대조했다.
  2. 10:58:10~10:58:26 웹 배포. 공개 웹 `/`와 새 번들 `index-D874uNm_.js` 모두 200. 웹 배포 후에도 같은 계정에서 두 값이 1이었다. API 배포 후 실제 MCP `list_projects` 성공. 기존 탭은 새 시안을 열기 전 새로고침한다.
- 운영 웹 직접 검증은 Playwright로 별도 Chrome 컨텍스트에서 진행했다. `test/e2e/support/annotations.js`의 `openPlayer`로 기기 전용 시안을 불러왔다. 75% 배율, 사각형 추가·취소(레이어 4→5→4), AI 표시 작성·목록 1건·취소, ‘표시로 요청’ 목표 미리보기, 합성 한글 입력 후 ⌘+Enter 확정을 확인했다. 첫 드래그는 시안 밖이어서 추가되지 않았고 시안 안에서 다시 확인했다.
- DEF-075 세 현상을 운영 Chrome에서 재현했다. 직접 수정한 목표는 체크 해제 뒤에도 원문을 유지했다. 휠 이동 후 캔버스 캡처가 바뀌어도 글 입력 칸은 같은 위치에 있었다. 75%에서 `0:14`의 마지막 숫자가 다음 줄로 내려갔다. 아래 표는 사용자 판정만 기록한다.

| 사용자 확인 대상 | 판정 |
| --- | --- |
| 실물 한글 입력기에서 마지막 음절 조합과 확정 | 대기 |
| 배율 조절과 이동 | 대기 |
| 그리기와 글 재편집 | 대기 |
| AI 표시 작성과 요청 미리보기 | 대기 |
| DEF-075 수정한 목표에 선택 해제한 요청 문구 유지 | 대기 |
| DEF-075 휠 이동 시 입력 칸 위치 | 대기 |
| DEF-075 Chrome에서 좁은 폭의 `0:14` 줄바꿈 | 대기 |

`projects.spec.js`의 v5 이름과 v6 검사 불일치는 테스트 명칭 정리 대상으로 남긴다. 외부 AI 실전달은 별도 승인 대상이다.
