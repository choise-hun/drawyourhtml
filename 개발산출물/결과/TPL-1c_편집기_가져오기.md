# TPL-1c · 화면·파츠 원본 적재 및 기존 세션 비파괴 추가 결과

- **일시:** 2026-12-16
- **담당:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감
- **기준 커밋:** `main` (`d4f57dc`, PR #59 머지 반영)
- **작업 브랜치 / PR:** `step/TPL-1c` / [#60](https://github.com/choise-hun/drawyourhtml/pull/60) (`main` 대상)

## 1. 변경 파일

- **시니어 구현(제품 코드·자산):**
  - `frontend/src/App.tsx`, `frontend/src/styles/templates.css`
  - `frontend/src/templates/Gallery.tsx`, `frontend/src/templates/catalog.ts`
  - `frontend/src/templates/importTemplate.ts`(신규), `frontend/src/templates/ImportTarget.tsx`(신규), `frontend/src/templates/SourcePreview.tsx`(신규)
  - `frontend/public/templates/sources/*.html` 8개(신규: `card-list.html`, `data-table.html`, `help-document.html`, `mobile-checkout.html`, `order-list.html`, `reservation-list.html`, `search-bar.html`, `service-landing.html`)
- **4단계 리뷰·CI 수정:**
  - `frontend/src/store/db.ts`, `frontend/src/cloud/sync.ts`, `frontend/src/store/session.ts`, `frontend/src/App.tsx` (`addPart` / `putPart` 취소 시그널 전파 및 트랜잭션 abort)
  - `frontend/src/templates/Gallery.tsx` (`openItem` 시 `box.current?.scrollTop` 즉시 반영으로 `onScroll` 비동기 레이스 제거)
- **테스트:**
  - `test/e2e/templates-import.spec.js`(신규, 4단계 파츠 트랜잭션 취소 회귀 테스트 1건 추가)
  - `test/e2e/layout/templates-gallery.spec.js`
- **명세·진행:**
  - `개발산출물/명세/화면계약_TPL_템플릿_탐색.md`
  - `개발산출물/진행_TPL.md`
  - `개발산출물/결과/TPL-1c_편집기_가져오기.md`(신규)

## 2. 구현·계약 요약

- 자체 제작 원본 HTML 8종(`/templates/sources/<sourceKey>.html`, 화면 5·부품 3)을 추가하고, `data-dyh-template="키@버전"`이 카탈로그와 일치할 때만 적재하도록 검증(없는 파일에 앱 HTML이 200으로 응답해도 차단).
- 상세 화면에서 폭·후보(A/B/C)·상태 전환 미리보기(정제 후 `sandbox=""` iframe, 문서마다 iframe 키를 새로 생성해 `뒤로`·`전체` 히스토리 누적 방지) 제공. 화면은 `편집기로 가져오기`, 부품은 `파츠로 추가`, 동작은 버튼 없음.
- 대상 선택 창(`ImportTarget`)은 편집 가능한 설치 프로젝트(최근순)와 `새 프로젝트`를 노출하며, 원본 준비 → 대상 진입 → 쓰기 권한·파일 추가 가능 확인 → `addImportedDocument` 또는 `addPart` 순으로 비파괴 추가(취소·뒤로·계정 교체 시 추가 0건, 기존 문서 교체 경로 미사용).
- 파츠 추가 시 편집기의 `파츠` 탭을 열고 알림 표시. 정제·렌더 도구와 미리보기는 지연 로드.
- 승인 경계에 따라 `조합에 추가`·후보 체크·선택함(`TPL-2a`), 테마 전환(`TPL-2`), 미설치 원격 전용 프로젝트 목록 노출은 제외.

## 3. 검증 결과 및 미실행 범위

### 시니어 구현 검증
- `PW_PORT=3201 npx playwright test templates-import` (V3·V4·V7): 8 통과
- `PW_PORT=3201 npx playwright test test/e2e/templates-import test/e2e/templates-gallery test/e2e/layout test/e2e/templates-nav test/e2e/home-tabs test/e2e/design-files-cloud test/e2e/projects test/e2e/frames-view test/e2e/parts`: 135 통과
- `npm run build`: 성공(기존 500kB 청크 경고), `frontend/dist/templates/sources` 8개 포함 확인
- `node --test test/design_rules.test.js test/guardrail_checklist.test.js`: 9 통과
- `git diff --check`: 출력 없음
- 변이 3종(iframe 키, 진입 뒤 쓰기 권한 재확인, 파일 추가 가능 확인 무력화): 3종 모두 테스트 실패로 검출 후 복구
- 로컬 dev 서버 1280 수동 조작: 표준 시안 미리보기 → 가져오기 → 주문 목록 가져오기 → 검색 바 파츠 추가, 파일 2개, 콘솔 오류 0

### 4단계 주니어 검증
- `git diff --check`: 출력 없음
- `npx tsc --noEmit`: 오류 0
- `node --test test/design_rules.test.js test/guardrail_checklist.test.js`: **9 pass / 0 fail**
- `npm run build`: 성공 (`vite build frontend` 207ms, 기존 500kB 청크 경고)
- `$env:PW_PORT='3201'; npx playwright test test/e2e/templates-import.spec.js test/e2e/templates-gallery.spec.js test/e2e/parts.spec.js`: **23 passed (21.8s)** (파츠 저장 트랜잭션 취소 회귀 1건 포함)

### 흐름 점검 (F1~F5)
- 카드 → `편집기로 가져오기` → 프로젝트 선택으로 새 파일이 열리며, 실패·취소 시 템플릿 상세에 머무르고 창을 닫으면 호출 버튼으로 초점이 복귀함(시니어 로컬 확인 및 E2E V3·V4·V7).

### 미실행 범위
- 전체 회귀 미실행 — 중간 step 끝(`TPL-1d` 4단계)에서 일괄 실행 예정
- 전체 `npm test`, `canvas`·`cloud`·`editor` 등 나머지 E2E, 로그인 상태 표준 시안 동기화 및 협업(`editor` 역할) 대상, 배포 호스팅 `/templates/sources/` 응답, 실제 클라우드 계정, mac·Safari, 다른 모델의 적대적 리뷰

## 4. PR · CI · 리뷰 판정

- **PR:** [#60](https://github.com/choise-hun/drawyourhtml/pull/60) (`step/TPL-1c` → `main`)
- **CI 결과:**
  - 초기 커밋(`2ec0118`): 18/20 통과, `E2E (Playwright) (15)`(`templates-gallery.spec.js:95` 스크롤 복원 400 vs 0 레이스) 및 `CI ok` 실패 → `Gallery.tsx` `openItem`에서 `box.current?.scrollTop` 즉시 저장으로 수정.
  - 수정 커밋(`9c49929`): **20/20 통과** (`pr-wait.sh 60` 확인).
- **에이전트 리뷰 판정 (`chatgpt-codex-connector[bot]` `@2ec0118`, 1건 타당 → 반영 완료):**
  1. `frontend/src/App.tsx:1329` (P2, `outdated`) — 파츠 저장 트랜잭션 진행 중 취소/뒤로 가기 시 `closeImport()`가 `job`을 중단해도 `ps.addPart()`에 `signal`이 전달되지 않아 로컬 `putPart()` 및 클라우드 `sync.addPart()`가 커밋·업로드 대기 큐에 적재될 수 있음 → **반영(`9c49929`):** `App.tsx` → `Session.addPart` → `Sync.addPart` / `DB.putPart`로 `AbortSignal`을 전달해 커밋 전 트랜잭션을 중단하도록 수정하고, 회귀 E2E(`test/e2e/templates-import.spec.js`) 추가 후 통과 확인.
