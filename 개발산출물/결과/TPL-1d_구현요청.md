# TPL-1d · 편집기 `AI 구현 요청` 모달 결과

- **일시:** 2026-12-16
- **담당:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감 (중간 step `TPL-1` 끝: 전체 회귀 포함)
- **기준 커밋:** `main` (`64d3bc5`, PR #60 머지 반영)
- **작업 브랜치 / PR:** `step/TPL-1d` / [#61](https://github.com/choise-hun/drawyourhtml/pull/61) (`main` 대상)

## 1. 변경 파일

- **시니어 구현(제품 코드):**
  - `frontend/src/App.tsx` (속성 패널 `AI 구현 요청` 버튼, 모달 상태·dirty/보기 전용/이력/비교/미리보기/연결 차단 가드 및 닫기·폐기 처리)
  - `frontend/src/export/download.ts` (`download()`가 저장한 장면을 반환하도록 확장)
  - `frontend/src/styles/app.css`, `frontend/src/styles/templates.css` (모달·버튼·피드백 스타일)
  - `frontend/src/templates/ImplementationRequest.tsx`(신규, `AI 구현 요청` 모달 UI·포커스 복귀·파일/MCP 전달 분기)
  - `frontend/src/templates/handoff.ts`(신규, 구현 요청 프롬프트 생성·검증·MCP revision 확인)
- **4단계 리뷰 수정:**
  - `frontend/src/store/session.ts` (`refreshActive`·`refreshOnReturn`·`refreshHistoryTarget`이 서버 확인 성공 여부 `Promise<boolean>`을 반환하도록 수정)
  - `frontend/src/App.tsx` (`readMcpTarget`에서 `refreshHistoryTarget()` 실패 시 fail-closed 차단 안내 반환)
  - `frontend/src/templates/ImplementationRequest.tsx` (`busy` 중 목표·범위 `textarea` 비활성화)
- **테스트:**
  - `test/e2e/templates-request.spec.js`(신규, 4단계 MCP 갱신 실패 차단·busy 중 입력 잠금 회귀 테스트 1건 추가)
  - `test/e2e/layout/templates-request.spec.js`(신규, 모달·버튼 레이아웃 검사)
- **명세·진행·결과:**
  - `개발산출물/명세/화면계약_TPL_AI구현요청.md`(신규)
  - `개발산출물/진행_TPL.md`
  - `개발산출물/인수인계_메모.md`
  - `개발산출물/결과/TPL-1d_구현요청.md`(신규)

## 2. 구현·계약 요약

- **버튼 위치(사용자 확인 대상):** 속성 패널 머리 `내보내기`(48px 전폭) **아래** 36px `AI 구현 요청` 보조 버튼 배치. 시안 후보 A는 `옆`이었으나 `내보내기` 전폭 224px(D10, `layout/home-tabs.spec.js` 단언) 유지를 위해 아래에 배치함.
- **명령 입력:** `구현 목표`·`대상 저장소 내 범위` 두 칸(각 공백 제외 1~2000자, 명세 §6.2). 입력 상태는 모달 내부에만 유지되며 계정·프로젝트·파일·프레임 변경 또는 보기 전용·이력·비교·미리보기·연결 차단 시 창을 닫고 폐기함.
- **파일 전달:** 기존 `exportSnapshot` 경로를 공유하며, 저장 중 창을 닫으면 파일·복사문 생성을 중단함.
- **MCP 읽기 전달:** `historyTarget()` + 동기화 상태 `synced`일 때만 허용하며, 복사 직전 `refreshHistoryTarget()`으로 재조회해 revision 변경 시 복사를 차단(`파일이 변경됐어요`)함. 서버·DB·MCP 도구 변경 없음.
- **승인 경계 제외:** `TPL-2` 범위인 조립 규격(프리셋·패턴) 연결은 본문에 미포함.

## 3. 검증 결과 및 미실행 범위

### 시니어 구현 검증
- `PW_PORT=3201 npx playwright test templates-request` (V5·V6·V7·배치): 10 통과
- `PW_PORT=3201 npx playwright test templates-request test/e2e/export-view test/e2e/layout test/e2e/frames-view test/e2e/history test/e2e/templates-nav test/e2e/editor test/e2e/cloud.spec test/e2e/design-files-cloud`: 157 통과
- `npx tsc --noEmit` · `npm run build`: 오류 0 · 성공
- `node --test test/design_rules.test.js test/guardrail_checklist.test.js`: 9 통과
- `git diff --check`: 출력 없음
- 변이 5종(revision 비교·dirty/sync 차단·늦은 응답 폐기·보기 전용 차단·내보내기 화면 확인 제거): 5종 모두 테스트 실패로 검출 후 복구
- 로컬 dev 서버 1280 수동 조작: 가져오기 → 창 → 파일 2개 저장·복사 → MCP 탭(게시 전 안내) → Esc 초점 복귀, 콘솔 오류 0
- (참고) 157건 실행 후 `.impl-dialog .share-feedback .invite-actions` 여백 1줄 추가됨

### 4단계 주니어 검증
- **전체 회귀 (초기 구현 기준, `a3567a5`):**
  - `git diff --check`: 출력 없음
  - `npm run build` (`tsc --noEmit && vite build frontend`): 오류 0, 성공 (`built in 240ms`, 기존 500kB 청크 경고)
  - `npm test` (`node --test test/*.test.js`): **59 pass / 0 fail** (376.75ms)
  - `$env:PW_PORT='3201'; npm run test:e2e`: **238 passed / 1 failed** (8 workers, 1.5m)
    - 실패 1건: `test/e2e/design-files-cloud.spec.js:178` (`browserContext.close` 30s timeout — 8 workers 동시 부하에 의한 지연)
    - 단독 재실행(`$env:PW_PORT='3201'; npx playwright test test/e2e/design-files-cloud.spec.js`): **3 passed (16.1s)** (178번 케이스 `7.7s` 통과)
- **리뷰 수정 후 타깃 재검증 (`adef750`):**
  - `git diff --check`: 출력 없음
  - `npm run build` · `npm test`: 오류 0 (`built in 210ms`) · **59 pass / 0 fail** (338.38ms)
  - `$env:PW_PORT='3201'; npx playwright test test/e2e/templates-request.spec.js`: **8 passed (13.2s)** (MCP 갱신 실패 차단·busy 중 입력 잠금 회귀 포함)
  - `test/e2e/history.spec.js`: `session.ts` 수정 직후 실행 **4 passed** (`adef750` 직전 테스트 코드 변경 없음)

### 흐름 점검 (F1~F5)
- 편집 → `AI 구현 요청` → 두 칸 입력 → `파일 저장 + 지시 복사` 동작 및 실패·변경 시 모달 내 입력 유지 확인(시니어 로컬 확인 및 E2E V5·V6·V7).

### 미실행 범위
- 실제 외부 AI·MCP 클라이언트 전달(V12 성격), 실제 클라우드 계정의 MCP 경로, 1280 외 폭의 로컬 수동 조작, mac·Safari(클립보드 사용자 동작 만료 포함), 다른 모델의 적대적 리뷰(`TPL-1` 관문에서 수행 예정).

## 4. PR · CI · 리뷰 판정

- **PR:** [#61](https://github.com/choise-hun/drawyourhtml/pull/61) (`step/TPL-1d` → `main`)
- **CI 결과:**
  - 초기 커밋(`a3567a5`): **20/20 통과** (`pr-wait.sh 61` 확인)
  - 리뷰 수정 커밋(`adef750`): **20/20 통과** (`pr-wait.sh 61` 확인)
- **에이전트 리뷰 판정 (`chatgpt-codex-connector[bot]` `@a3567a5`, 2건 모두 타당 → 반영 완료, `outdated`):**
  1. `frontend/src/App.tsx:1641` (P2, `outdated`) — `Session.refreshHistoryTarget()`이 `refreshActive()`에서 네트워크/갱신 오류를 삼키고 정상 resolve하여, 서버 최신 revision 확인 실패 시에도 캐시된 target으로 MCP 복사가 성공할 수 있음 → **반영 완료 (`adef750`):** `Session.refreshActive()`·`refreshHistoryTarget()`이 `Promise<boolean>`을 반환하도록 수정하고 `App.tsx` `readMcpTarget`에서 `false`일 때 차단 안내를 반환(fail-closed).
  2. `frontend/src/templates/ImplementationRequest.tsx:160` (P2, `outdated`) — PNG 저장 또는 MCP 확인 진행 중(`busy`)에도 목표·범위 입력창이 편집 가능해, 대기 중 입력을 바꾸면 클립보드에 복사된 명령과 화면 미리보기가 어긋날 수 있음 → **반영 완료 (`adef750`):** `<textarea>`에 `disabled={busy}`를 추가하고 회귀 E2E(`test/e2e/templates-request.spec.js`)를 추가·통과 확인.
