# TPL-1 관문 결과 — 작업공간·탐색·가져오기·AI 구현 요청

- **관문 리뷰:** 2026-12-17 10:08 KST, Windows, Codex/GPT (`TPL-1a~1d` 구현과 다른 회사 모델의 적대적 리뷰)
- **4단계 마감:** 2026-12-17, Windows, Gemini(주니어) — 중간 step 끝 전체 회귀·문서·PR/CI 마무리
- **기준 커밋:** `main` = `origin/main` = `9cf95ab` (PR #58 `0a118a2` → PR #59 `d4f57dc` → PR #60 `64d3bc5` → PR #61 `9cf95ab` 머지 완료)
- **근거 문서:** [TPL 구현 명세](../명세/TPL_템플릿_AI_통합_구현명세.md), [작업공간 계약](../명세/화면계약_TPL_작업공간.md), [템플릿 탐색 계약](../명세/화면계약_TPL_템플릿_탐색.md), [AI 구현 요청 계약](../명세/화면계약_TPL_AI구현요청.md), [진행_TPL](../진행_TPL.md) §3-5
- **관문 판정: 조건부 통과** — S1 0건, S2 4건(`DEF-055`~`DEF-058`) 로컬 수정·회귀 검증 완료, S3 1건(`DEF-059`) 기록·문서 정합화. 관문 PR 검증 완료 및 실제 외부 MCP 전달·사용자 화면 배치 최종 판정은 자동 테스트 통과와 별도로 구분한다.

## 1. 하네스 §5 관문 검증 결과 (Codex/GPT)

| # | 검증 항목 | 직접 확인한 증거 |
| --- | --- | --- |
| 1 | 계약 대조 | `gh pr view 61` MERGED/main 확인, `ca311a9..9cf95ab` 비머지 18개 커밋과 명세 §7 대조. 신규 API·DTO·인증·scene 변경 없음. MCP 필드·순서는 `McpTools.kt:72-117`, `session.ts:1036`, `handoff.ts` 대조. |
| 2 | 동시성·원자성 | V1 저장 실패 후 복귀, V3 기존 파일 보존, V4 중복·quota·저장 직전 취소·파츠 IDB 취소, V5 지연 PNG 폐기, V6 revision 변경 차단 재실행(커밋 직후 강제 이동만 별도 주입 미실행). |
| 3 | 인증·격리 | V7 가짜 서버 viewer·권한 강등·파일 변경 및 A 문서 조회 보류(`holdMcpRead`) → B 로그인 콜백 → 해제 시 B 화면·클립보드·A 대상 요청 0건 검증(같은 페이지 내 실계정 교체는 미검증). |
| 4 | 스키마 왕복 | 해당 없음(DB 버전·마이그레이션 변경 없음). IDB 저장 경계는 2번에서 검증. |
| 5 | 테스트 무결성 | 정적 대조(`App.tsx:1303-1359,1590-1655`와 V4~V7) + 실제 변이 3종(M1~M3) 모두 실패 검출 및 원복 완료. |
| 6 | 문서 정합 | 계획 §TPL, 진행 단계 표, 화면계약 3종과 이력 대조(`DEF-059`). 시안 `TPL_시안.html:912`(`옆`)와 `화면계약_TPL_AI구현요청.md:15`(`아래`)의 차이는 사용자 확인 대상으로 유지. |
| 7 | 불변식·화면 | `H-ARCH-01~11` 대조 및 390/768 안내·1150/1280/1413 목록·대상·요청 캡처 검토(Q1~Q8 대표 캡처상 추가 차단점 없음, Q9 다크 모드 및 같은 폭 시안 대조 사용자 최종 판정 미검증). |

### 실제 가드 변이 (Codex/GPT)

| 변이 | 적용 지점 | 표적 실행 및 실패 단언 | 복원 |
| --- | --- | --- | --- |
| M1 | `loadSource`의 `data-dyh-template` 표식 검사 무력화 | V4 손상 원본 테스트 실패 검출 | 원복 완료 |
| M2 | `same`의 revision 비교 제거 | V6 동기화 전/변경 차단 테스트 실패 검출 | 원복 완료 |
| M3 | `addPart`의 취소 `signal` 전달 제거 | V4 파츠 저장 취소 후 검색 바 잔존 단언 실패 검출 | 원복 완료 |

## 2. 발견 결함 및 수정 내역 (DEF-055~059)

| ID | 대상 | 등급 | 결함 요약 | 수정 및 검증 |
| --- | --- | --- | --- | --- |
| DEF-055 | `TPL-1b` (`catalog.ts`) | S2 | 동일 참조 중복, 자기 배제, 필수 의존성과 배제 항목의 충돌을 정상 카드로 노출 | `validItem` 중복 Ref 거부 및 `sound`의 이행적 `requires`/`excludes` 모순·의존 항목 제외 + V2 회귀 테스트(`test/e2e/templates-gallery.spec.js`) Red→Green |
| DEF-056 | `TPL-1c` (`importTemplate.ts`) | S2 | HTML 루트 속성이 다른 버전이어도 주석 등에 선택 버전 문자열이 있으면 가져오기 성공 | `parse5`로 최상위 `html` 요소의 `data-dyh-template` 속성값을 직접 비교 + V4 주석 표식 회귀 테스트(`test/e2e/templates-import.spec.js`) Red→Green |
| DEF-057 | `TPL-1d` (`ImplementationRequest.tsx`) | S2 | 선택한 `MCP 읽기` 탭을 다시 누르면 대상 상태만 지워지고 재조회가 시작되지 않음 | `pick(next)`에서 `if (next === method) return;` 추가 + V6 재선택 회귀 테스트(`test/e2e/templates-request.spec.js`) Red→Green |
| DEF-058 | `TPL-1d` (`templates-request.spec.js`) | S2 | V5 PNG 해제 후 버튼 대기 만료, V7 임의 GET 보류가 `/parts`까지 잡아 대상 문서 조회 보류를 보장하지 못하고 A→B 계정 교체 시나리오 누락 | 실제 PNG 인코딩 콜백 완료 관측, `holdMcpRead`로 대상 문서 GET 경로 고정, A 보류 → B 로그인 콜백 → 해제 시 격리 회귀 추가 |
| DEF-059 | `TPL-1` 문서·검수 | S3 | `인수인계_메모.md` 등에 PR #61 머지 대기 표기 잔존; `AI 구현 요청` 버튼 시안(`옆`) vs 구현(`아래`) 차이는 사용자 확인 대상 | `진행_TPL.md`·`인수인계_메모.md`에 PR #61 머지 사실 및 관문 판정 반영. 버튼 위치 사용자 배치 판정은 미확정 유지 |

## 3. 검증 실행 결과 및 미실행 범위

### 시니어 관문 타깃 검증 (Codex/GPT)
- `PW_PORT=4179 npx playwright test templates- workspace-nav --output=test-results/tpl-final --reporter=list`: **50/50 통과**
- `npx tsc --noEmit`: **통과 (오류 0)**
- `node --test test/design_rules.test.js`: **6/6 통과**
- 실제 변이 3종(M1~M3): **3/3 실패 검출 및 원복 완료**

### 4단계 주니어 전체 회귀 검증 (Gemini, `fix/tpl1-gate`)
- `git diff --check`: 출력 없음
- `npx tsc --noEmit`: 오류 0
- `npm run build` (`tsc --noEmit && vite build frontend`): 성공 (`built in 362ms`, 기존 500kB 청크 경고)
- `npm test` (`node --test test/*.test.js`): **59 pass / 0 fail** (404.14ms)
- `$env:PW_PORT='3205'; npm run test:e2e -- --reporter=dot`: **244 passed (1.5m, 8 workers)**

### 미실행 및 별도 확인 구분 범위
- **자동 테스트 통과와 구분되는 항목:**
  - 실제 외부 AI·MCP 클라이언트 전달(V12 성격 — 모의 가짜 서버 기반 V6 테스트를 실제 전달로 세지 않음)
  - `AI 구현 요청` 버튼 위치(`TPL_시안.html:912` 옆 vs `화면계약_TPL_AI구현요청.md:15` 아래, `DEF-059`) 및 같은 폭 시안 대조의 **사용자 최종 화면 판정**
- **미실행 범위:**
  - 백엔드 `./gradlew test` (TPL-1 및 관문 수정에서 백엔드·DB·MCP 도구 변경 없음)
  - 실제 클라우드 계정·같은 페이지 내 실계정 교체·배포 호스팅 응답(`/templates/`, `/templates/sources/`)·mac/Safari·다크 모드(Q9)

## 4. PR · CI · 리뷰 판정

- **작업 브랜치 / PR:** `fix/tpl1-gate` → `main` / [#62](https://github.com/choise-hun/drawyourhtml/pull/62)
- **CI 결과 (`8e094f3`):** `pr-wait.sh 62` 기준 **체크 20/20 통과** (대기 0 · 실패 0)
- **에이전트 리뷰 판정 (`chatgpt-codex-connector[bot]` `@8e094f3`):** 코드 리뷰 `completed`, `has_any_findings: false`, 미해결 리뷰 스레드·지적 **0건** ([코멘트](https://github.com/choise-hun/drawyourhtml/pull/62#issuecomment-7792184974))
