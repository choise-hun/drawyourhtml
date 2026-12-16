# TPL-1a · 좌측 사이드바·홈/템플릿/편집기 전환·`nonEditor` 가드 결과

- **일시:** 2026-12-16
- **담당:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감
- **기준 커밋:** `main` (`ca311a9`, PR #57 머지 반영)
- **작업 브랜치 / PR:** `step/TPL-1a` / [#58](https://github.com/choise-hun/drawyourhtml/pull/58) (`main` 대상)

## 1. 변경 파일

- **시니어 구현(12개):**
  - `frontend/src/App.tsx`, `frontend/src/HomeView.tsx`, `frontend/src/canvas/editor.ts`, `frontend/src/main.tsx`
  - `frontend/src/templates/WorkspaceNav.tsx`(신규), `frontend/src/styles/templates.css`(신규)
  - `test/e2e/templates-nav.spec.js`(신규), `test/e2e/layout/workspace-nav.spec.js`(신규)
  - `test/e2e/layout/home-tabs.spec.js`, `test/e2e/layout/frames.spec.js`
  - `개발산출물/명세/화면계약_TPL_작업공간.md`(신규), `개발산출물/진행_TPL.md`
- **4단계 주니어 CI 실패 수정(2개):**
  - `test/e2e/align.spec.js`, `test/e2e/groups.spec.js` (편집기 좌측 44px 레일 추가로 무대 폭 812px 유지를 위해 `setViewportSize` `1272` → `1316`px 갱신)

## 2. 구현·계약 요약

- `App.tsx`: 화면 값에 `templates`를 추가하고, 숨은 편집기 차단(`inert`·드롭·캔버스/내보내기 단축키·상단 상태·협업 연결)을 `nonEditor` 경계로 분리. `goHome` → `goPage('home' | 'templates')` 전환.
- 저장 실패 시 편집기에 남고 알림에 `다시 시도` 제공(저장 충돌은 기존 안내 유지).
- 브라우저 뒤로·앞으로는 `history.state.dyhPage`로 템플릿과 최근 항목을 구분하며 URL에는 검색어·경로를 추가하지 않음.
- 프로젝트 검색은 Home 도구 줄에서 사이드바로 이동(명세 §2.1). 템플릿 본문은 `TPL-1b` 범위로 제목·빈 상태(`TODO(stub)`)만 배치.
- 화면 이동 전 `Editor.finishText()`로 캔버스 글자 편집을 확정하도록 기존 결함 함께 수정.

## 3. 검증 결과 및 미실행 범위

### 시니어 구현 검증
- `npx tsc --noEmit`: 오류 0
- `node --test test/design_rules.test.js test/guardrail_checklist.test.js`: 9 통과
- `PW_PORT=3201 npx playwright test test/e2e/templates-nav test/e2e/home-tabs test/e2e/layout test/e2e/canvas test/e2e/frames-view test/e2e/design-files-cloud test/e2e/projects`: 107 통과
- 변이 4종(드롭·캔버스 키·내보내기 키·`inert` 가드 개별 무력화): 4종 모두 V1 테스트 실패 확인 후 원상 복구
- 로컬 dev 서버 1150·1413 수동 조작: 가져오기 → 저장 실패 → `다시 시도` → 템플릿 → 같은 파일 복귀 → 덮개 확인

### 4단계 주니어 검증·수정
- `$env:PW_PORT='3201'; npx playwright test layout/frames cloud.spec -g "배치|Home|홈|계정|URL|링크"`: **19 passed (20.1s)** (시니어 마지막 알림 조건 수정 이후 재실행 통과 확인)
- `$env:PW_PORT='3201'; npx playwright test test/e2e/align.spec.js test/e2e/groups.spec.js`: CI(`dddd735`)에서 44px 레일 추가로 초기 배율이 `189%`로 측정되어 `200%` 단언 실패 → 뷰포트 `1272` → `1316`px 갱신 후 **7 passed (7.1s)** (`0386fdb`)

### 흐름 점검 (F1~F5)
- `화면계약_TPL_작업공간.md` §5 핵심 과업(편집기→템플릿→같은 파일 복귀 2회, 편집기→최근 항목 1~2회, 저장 실패 뒤 이동 2회) 및 F1~F5 기준 막힌 곳 없음(시니어 로컬 확인 및 V1 E2E 통과).

### 미실행 범위
- 전체 회귀 미실행 — 중간 step 끝(`TPL-1d` 4단계)에서 일괄 실행 예정
- 전체 `npm test`, `npm run build` 스크립트 자체(`tsc`·Playwright webServer 빌드로 대체 확인)
- 실제 클라우드 계정, mac·Safari, 다른 회사 모델의 적대적 리뷰(대기능 경계 관문에서 수행)

## 4. PR · CI · 리뷰 판정

- **PR:** [#58](https://github.com/choise-hun/drawyourhtml/pull/58) (`step/TPL-1a` → `main`)
- **최신 제품 코드 커밋:** `0386fdb` (`test(e2e): TPL-1a 레일 44px 반영해 align·groups 뷰포트 1316px로 갱신`)
- **CI 결과:** `pr-wait.sh 58` 기준 체크 **20/20 통과** (대기 0·실패 0, `CI ok` 및 `E2E (Playwright) (1)~(16)` 등 전부 통과)
- **에이전트 리뷰 판정:** `chatgpt-codex-connector[bot]` 코드 리뷰 완료(`dddd735`, `has_any_findings: false`), 미해결 리뷰 스레드 0건
