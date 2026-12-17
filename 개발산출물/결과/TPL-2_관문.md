# TPL-2 관문 — 조건부 통과

OpenAI Codex/GPT 독립 리뷰 · 2026-12-17 15:29~15:38 KST · Windows, Node v26.8.1, Chromium. 대상 일반 커밋 14개의 Co-Authored-By는 Gemini. 구현과 별도 세션.

S1 1건·S2 3건을 로컬 수정해 미해결 각각 0건. S3 1건 기록. 계획의 V12 두 여정과 사용자 화면 판정은 열려 있다. 게시·전체 회귀·최신 CI와 리뷰는 주니어 4단계에 남겼다. 수정 커밋 없음. .team_docs/하네스_엔지니어링_규칙.md §6에 5건 등록. .gitignore:17에 따라 로컬 전용이다.

## 재현과 수정

| ID | 수정 전 관측 | 수정 diff 및 재검증 |
| --- | --- | --- |
| DEF-060 S1 | 첫 writeText를 보류하고 다음 복사를 실패시킨 뒤 처음 것을 풀면 실패와 성공이 함께 표시됨(성공 0 기대, 1 관측). 처리 중 버튼도 enabled | frontend/src/templates/ChoiceDialog.tsx:81~105,178. 동일 요청 연타를 막고 입력 변경으로 새 요청이 시작되면 이전 완료를 버린다. test/e2e/templates-brief.spec.js:55에서 처리 중 잠금과 입력 변경 후 역순 완료 확인. 시스템 클립보드에 이미 전달한 쓰기의 취소는 보장하지 않는다. |
| DEF-061 S2 | 초안 복사 후 최근 항목 경유, order-list.html 차단 후 재진입. failed가 있어도 응답 확인 enabled. copyKeysOf에서 없는 원본을 요구할 수 있음 | ChoiceDialog.tsx:109,204. 버튼·핸들러 동시 차단. test/e2e/templates-assembly.spec.js:214에서 다시 읽고 같은 응답 통과 |
| DEF-062 S2 | 명세 115행의 회수 불가 안내가 복사 전 0개 | ChoiceDialog.tsx:146 기존 안내에 추가. templates-brief.spec.js:77 표시 확인 |
| DEF-063 S2 | 진행 §3-8에 빠진 연결을 App 저장 경로에서 확인. 테스트용 조회 훅과 빈 맵만 둔 V9에서 새 파일 연결 null | frontend/src/App.tsx:320,661,1345~1356,1691~1730. 저장 성공·요청 유효·새 ID일 때만 버전 포함 Accepted와 밝기·프로젝트를 documentId에 연결. 계정 변경·활성 철회·연결된 공유 프로젝트 소실 시 폐기. 일반 로컬 프로젝트 삭제는 해당 연결만 제거. templates-assembly.spec.js:65 V9에서 기존 파일 null, 새 파일 재선택 시 같은 조합, 새로고침 후 같은 ID에 null 확인. 영구 저장·API 변경 없음 |
| DEF-064 S3 | 진행 표와 계획의 V12 배정 차이, #65 머지 대기 잔존 | §3-9에 머지와 검수 공백 기록. 기존 결과는 당시 이력으로 유지 |

## 하네스 §5 직접 검증

1. 계약. `gh pr view 65 --json state,mergeCommit` MERGED → `git checkout main`, `git pull --ff-only` 성공. `git rev-list --reverse 6094a28..HEAD` 각 SHA에 `git show --stat <sha>` 실행. #63 3350c70/e3e5197/07f5c21/11112c3 → 1a56a49, #64 20f1ad6/fede03f/0e010ba/642e3d4/b274920 → 9d67e6b, #65 cf262de/34db62a/b1d9268/b707d00/c0032b0 → 1a659de. 구현명세 225행 모듈 및 §3-6~8의 카탈로그·CSS·원본 8개·조립 도구·App 전달·테스트·화면계약·기록 범위. brief.ts의 dyh.brief/v1, dyh.choice/v1, CODE_MESSAGE 7종과 화면계약 §7~8 대조. 서버 DTO·라우트·HTTP 오류 변경 없음.
2. 경합·원자성. DEF-060/061 역순·부분 실패 공격. templates-import의 중복·저장 실패·커밋 직전 취소·취소 후 지연 완료와 V9 기존 파일 보존 통과. useKit의 중단 신호, importTemplate.ts:15~29 버전 재검사 대조. 서버 트랜잭션·보상 대상 없음.
3. 격리. templates-selection 로그아웃, templates-request 지연 중 계정 교체, templates-import viewer, layout/f7 철회 통과. 추가 일회성 tpl2-gate-local.spec.js에서 installFakeCloud u1 주문 목록 기획 통과 → u2로 fake-google 페이지 이동 → Lee 선택 0·목적과 붙여넣기 빈 값·u1 응답 STALE_REQUEST 확인 후 임시 파일 제거. 이 검사는 파일 연결 수정 전 실행. 무새로고침 A→B 및 새 연결이 존재하는 공유 프로젝트의 실제 철회는 미검증. 인증 서버·역할 API 변경 없어 위조 토큰 등 서버 검사는 해당 없음.
4. 스키마. `git diff --name-only 6094a28 HEAD`에 DB 변경 없음. DB 왕복·FK 등 해당 없음. catalog.ts:214~223와 selection 단위 검사로 카탈로그 참조·테마·슬롯 검사.
5. 무결성. 대상 테스트의 skip·only·catch·고정 대기 검색과 단언 대조. 실제 변이는 아래 표. 첫 변이 스크립트는 PowerShell 문자 인코딩으로 실행 전 정규식 오류, ASCII 이스케이프로 재실행.
6. 문서. 계획/상용_서비스_계획.md:31,44~46, 구현명세 §3.2·4·6·7, 화면계약 §7~8, 진행 §3-6~8, git log 대조. DEF-063/064. TPL-3 출력·설정은 미구현.
7. 불변식. H-ARCH-01/02/04/10/11 서버·MCP 변경 없음. 03 경합·격리 위 검사, 05 design_rules, 06 layout, 07 평문 키·마크업 거절과 sandbox 빈 값, 08 시안 정할 것 2·3과 화면계약 차이, 09 대화상자 data-canvas-keys 및 Esc 복귀 확인. U2/V2 후보·필터 복원, V7 위 격리, V8 후보 밖·다른 버전·필수 의존·오류 시 조합 유지·partial_fit/no_fit, V9 고정·화면 교체 거절·문구·폭·위치·다크 프리뷰 가져오기 통과. 필수 UX를 requires로 해석한 점은 미확정. 주문·예약의 data-table 필수로 card-list 대체는 단위 수준만 검증.

## 한 번에 한 가드만 변형

각 행에서 `node --test test/templates-<모듈>.test.js` 실행. 모두 종료 1, 실패 1건씩. finally에서 원문을 되쓰고 매번 동일성 확인. `git diff --exit-code -- frontend` 차이 없음, `node --test test/templates-*.test.js` 33/33 복원 통과.

| 모듈 | 실제 변형 | 실패 단언 |
| --- | --- | --- |
| selection | if (parents) → if (false) | 선택 객체 동일 기대, rev 1 → 2 |
| brief | top.requestId 불일치 비교 삭제 | STALE_REQUEST 기대, ok:accepted |
| brief | if (lock) → if (false) | LOCKED_CHOICE 기대, ok:accepted |
| compose | 미선언 문구 키 throw → continue | Missing expected exception. SOURCE_INVALID |
| compose | slot.allowed 검사 삭제 | Missing expected exception. SOURCE_INVALID |

## 실행 근거와 남은 조건

- 수정 전 `PW_PORT=3271 npx playwright test templates- layout/templates workspace-nav home-tabs` 105/105. 환경변수는 PowerShell $env:PW_PORT로 설정했다.
- `npx playwright test templates-brief templates-assembly -g DEF-06 --output=test-results/gatered` 3272에서 3건 실패 → 3273에서 `npx playwright test templates-brief templates-assembly tpl2-gate-local --output=test-results/gategreen` 25/25. 추가 `-g 'DEF-060|기획을 고정한 초안'` 3274에서 중복 잠금과 연결 2건 실패 → 3275에서 첫 묶음 108/108.
- 최종 `PW_PORT=3276 npx playwright test templates- layout/templates workspace-nav home-tabs layout/f7 --output=test-results/gateverified` 110/110(31.1초). `npm run build` 종료 0(500 kB 경고), `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-*.test.js` 42/42, `git diff --check` 이상 없음.
- 로컬 캡처 test-results/gate.png 및 after.png 검토. Q1 가져오기 강조와 선택칩 병존, Q2~3 세 칸 간격·시작선과 1150 출력 토글 확인, Q4 제목·본문 구별, Q5 빈 선택함 탐색 유도, Q6 390/768 데스크톱 안내, Q7~8 1150/1280/1413 앱 외곽과 테마 예시 구분·컨트롤 테두리 확인. Q9 앱 다크 미검증. 시안과 같은 폭 나란히 판정·오른쪽 출력과 AI 요청 창 배치 승인 미완료.
- 실제 외부 AI 두 여정 V12(명세 243행)는 외부 전달 승인과 대상이 없는 이번 로컬 리뷰에서 미실행. 모의 응답으로 대체 판정하지 않는다. mac·Safari·운영·배포 미실행. 주니어는 제품 수정 후 전체 회귀 1회, DEF별 커밋·작업 브랜치 push·main PR·최신 CI와 리뷰·기록을 맡는다.

## 4단계 주니어 전체 회귀 및 마감 (2026-12-17, PR [#66](https://github.com/choise-hun/drawyourhtml/pull/66))

- **결함별 커밋:** `DEF-060`(`02ea864`) · `DEF-061`(`3b8f90a`) · `DEF-062`(`51f4494`) · `DEF-063`(`0aba666`).
- **전체 회귀(`0aba666` 기준):**
  - `git diff --check`: 출력 없음
  - `npm run build` (`tsc --noEmit && vite build frontend`): 종료 0 (495ms, 기존 500 kB 청크 경고)
  - `npm test` (`node --test test/*.test.js`): **92/92 통과** (431ms)
  - `PW_PORT=3277 npm run test:e2e`: **284/284 통과** (1.5m — 기존 281 + DEF-060/061/062 3건 추가, DEF-063은 V9 단언 보강)
- **PR·CI·리뷰(`40a3bfe` 기준):** `main` 대상 PR [#66](https://github.com/choise-hun/drawyourhtml/pull/66) 생성. `pr-wait.sh 66` 기준 체크 **20/20 통과**, 미해결 리뷰 스레드 0건, `chatgpt-codex-connector[bot]` 자동 리뷰 완료(`has_any_findings: false`, [코멘트](https://github.com/choise-hun/drawyourhtml/pull/66#issuecomment-7798120095)).
- **미실행 범위 (조건부 통과 유지):** 실제 외부 AI 두 여정 V12 왕복, 사용자 화면 판정(§3-8·`DEF-059`·필수 UX 세트 해석), 앱 다크 모드(Q9), mac·Safari, 연결된 공유 프로젝트의 실환경 철회, 운영·배포.
