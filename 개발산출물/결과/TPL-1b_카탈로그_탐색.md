# TPL-1b · 버전 카탈로그·3열 16:9 탐색·검색/필터/정렬·본문 상세 결과

- **일시:** 2026-12-16
- **담당:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감
- **기준 커밋:** `main` (`0a118a2`, PR #58 머지 반영)
- **작업 브랜치 / PR:** `step/TPL-1b` / [#59](https://github.com/choise-hun/drawyourhtml/pull/59) (`main` 대상)

## 1. 변경 파일

- **시니어 구현(제품 코드·자산):**
  - `frontend/src/App.tsx`, `frontend/src/styles/templates.css`
  - `frontend/src/templates/Gallery.tsx`(신규), `frontend/src/templates/catalog.ts`(신규)
  - `frontend/public/templates/catalog.json`(신규), `frontend/public/templates/thumbs/*.svg` 8개(신규)
- **테스트:**
  - `test/e2e/templates-gallery.spec.js`(신규), `test/e2e/layout/templates-gallery.spec.js`(신규), `test/e2e/support/catalog.js`(신규)
  - `test/e2e/templates-nav.spec.js` (템플릿 화면 검색칸 수 단언을 `프로젝트 검색` 하나로 좁힘)
- **명세·진행:**
  - `개발산출물/명세/화면계약_TPL_템플릿_탐색.md`(신규)
  - `개발산출물/진행_TPL.md`

## 2. 구현·계약 요약

- 자체 카탈로그(`/templates/catalog.json`: 화면 5·부품 3·동작 3)와 대표 썸네일 8종을 추가하고, 리소스 키 기반 조회·10초 타임아웃·형식 오류 차단(`템플릿을 열 수 없어요`)·손상/중복/누락/순환 항목 제외 로직 구현.
- 3열 16:9 카드 목록, 분류 칩, 템플릿 검색, 필터 덮개(종류·폭·상태·편집), 정렬(추천·최신·이름) 및 0건 `조건 초기화` 구현.
- 카드 선택 시 본문 상세 화면(큰 16:9 그림 + 정보 표 + 지원 폭·상태 목록)으로 전환. 검색·분류·필터·정렬·스크롤·초점은 탭 메모리에 두고 `history.state`에는 항목 ID(`dyhTpl`)만 남겨 계정 전환 시 초기화.
- 승인 경계에 따라 카드 체크/`선택함`(TPL-2a), `편집기로 가져오기`·원본 HTML·상태/폭/테마 전환 미리보기(TPL-1c), 테마 프리셋/슬롯(TPL-2)은 제외.

## 3. 검증 결과 및 미실행 범위

### 시니어 구현 검증
- `PW_PORT=3201 npx playwright test test/e2e/templates-gallery test/e2e/layout test/e2e/templates-nav test/e2e/home-tabs test/e2e/design-files-cloud test/e2e/projects test/e2e/frames-view`: 114 통과
- `npx tsc --noEmit`: 오류 0
- `npm run build`: 성공, `dist/templates` 포함 확인
- `node --test test/design_rules.test.js test/guardrail_checklist.test.js`: 9 통과
- 로컬 dev 서버 1280 수동 조작: 분류 → 한글 검색 → 상세 → 브라우저 뒤로(카드 초점) → 편집기 → 템플릿 → 동작 상세, 콘솔 오류 0

### 4단계 주니어 검증
- `npx tsc --noEmit`: 오류 0
- `node --test test/design_rules.test.js test/guardrail_checklist.test.js`: **9 pass / 0 fail**
- `npm run build`: 성공 (`vite build frontend` 406ms, 기존 500kB 청크 경고)
- `$env:PW_PORT='3201'; npx playwright test test/e2e/templates-gallery.spec.js test/e2e/layout/templates-gallery.spec.js test/e2e/templates-nav.spec.js`: **19 passed (8.8s)** (리뷰 수정 후 회귀 2건 추가 포함)

### 흐름 점검 (F1~F5)
- `화면계약_TPL_템플릿_탐색.md` §5 핵심 과업(상세 확인 후 이전 복귀 2회, 검색 후 카드 선택 1회) 및 브라우저 뒤로/앞으로·상태 복원 흐름이 E2E(V2) 및 시니어 로컬 확인에서 막힘 없이 동작.

### 미실행 범위
- 전체 회귀 미실행 — 중간 step 끝(`TPL-1d` 4단계)에서 일괄 실행 예정
- 전체 `npm test`, `canvas`·`cloud`·`parts`·`editor` 등 나머지 E2E, 배포 호스팅 `/templates/` 응답, 실제 클라우드 계정 전환, mac·Safari, 변이 검사, 다른 모델의 적대적 리뷰

## 4. PR · CI · 리뷰 판정

- **PR:** [#59](https://github.com/choise-hun/drawyourhtml/pull/59) (`step/TPL-1b` → `main`)
- **CI 결과:** 초기 커밋(`88cb1e8`) 20/20 통과. 리뷰 지적 4건 반영 후 재검증 대기.
- **에이전트 리뷰 판정 (`chatgpt-codex-connector[bot]` `@88cb1e8`, 4건 모두 타당 → 반영 완료):**
  1. `frontend/src/templates/catalog.ts:84` (P2) — `pattern` 등 일부 kind에서 선택 필드(`presetRefs: {}`, `widths: 1280` 등) 검증 누락으로 전체 카탈로그 파싱/렌더 실패 → **반영:** `validItem` 공통부에서 모든 소비 선택 필드 타입 검증 추가.
  2. `frontend/src/templates/Gallery.tsx:242` (P2) — 상세 → 사이드바 최근 항목(`goPage('home')`) → 브라우저 뒤로가기 후 이전 슬롯의 `다음` 버튼이 최근 항목으로 이동 → **반영:** `detachGalleryEntry`로 덮어쓴 슬롯을 `detached` 표시해 앞뒤 화살표 비활성화(사이드바 템플릿 재진입 시 복구).
  3. `frontend/src/templates/Gallery.tsx:163` (P2) — 최근 항목 방문 후 사이드바 `템플릿` 복귀 시 `App.tsx`의 `templates-title` 포커스가 복원된 `scrollTop`을 맨 위로 되돌림 → **반영:** `App.tsx`에서 `view === 'templates'`일 때 `focus({ preventScroll: true })` 적용.
  4. `frontend/src/templates/Gallery.tsx:305` (P2) — 모든 항목이 손상되어 `total === 0`일 때 손상 경고 배너와 `다시 읽기` 버튼 미노출 → **반영:** 배너를 `!total` 분기 밖으로 이동해 전량 손상 시에도 경고·재시도 유지.
