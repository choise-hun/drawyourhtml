# EDIT-4 요소 편집 검증 · 2026-12-30

대상은 `feat/edit-element-menu` 브랜치(기준 `main` `31f1c92`, PR #87 머지본 동기화 완료, PR #87과 별도 유지). [EDIT 명세](../명세/EDIT_확대와_그리기_AI표시.md) 사용자 UX 변경 절(2026-12-30)과 [진행 기록](../진행_EDIT_요소편집.md)을 대조했다.

## 바꾼 파일

| 파일 | 구분 | 내용 |
| --- | --- | --- |
| `개발산출물/명세/EDIT_확대와_그리기_AI표시.md` | 수정 | AI 표시의 기존 시안 잠금 문구 정정 및 사용자 UX 변경(요소 선택·문맥 메뉴·크기 조정·보드 내 클립보드) 규칙 추가 |
| `frontend/src/canvas/editor.ts` | 수정 | `select()` AI 모드 유지, `elementContext`·`elementAction`·`resizeElements`, 표시/시안 상호 배제 및 손잡이·끌기·`Ctrl/⌘+X/C/V` 지원, 보드 전환·초기화 시 클립보드 초기화 |
| `frontend/src/App.tsx` | 수정 | 편집 가능한 보드에서만 `ElementMenu` 연결, AI 표시 중 시안 요소 선택 시 `속성`·`Inspector` 노출 |
| `frontend/src/ElementMenu.tsx` | 신규 | `시안 요소 편집`·`AI 표시 요소 편집` 메뉴(`잘라내기`·`복사`·`붙여넣기`·`크기 조정`·`삭제`) 및 `크기 조정` 대화상자(`너비 (px)`·`높이 (px)` 또는 `글자 크기 (px)`) |
| `frontend/src/styles/app.css` | 수정 | `dialog.element-size` 중앙 정렬 및 기존 토큰 기반 backdrop |
| `test/e2e/layout/edit-elements.spec.js` | 신규 | 4폭 배치·두 모드 선택/편집/클립보드/이력·표시 분리/숨김/이동·보드 교체·묶음 복제 저장/복구·미리보기 차단 12건 |
| `test/e2e/edit-annotations.spec.js` | 수정 | V4 테스트 제목에서 시안 잠금 문구 제거(단언 변경 없음) |
| `개발산출물/진행_EDIT_요소편집.md` | 신규 | 배치 약속, 시니어 구현·타깃 증거, 주니어 4단계 회귀·인계 기록 |
| `개발산출물/결과/EDIT-4_요소편집.md` | 신규 | EDIT-4 검증 결과 및 전체 회귀 기록 |
| `개발산출물/인수인계_메모.md` | 수정 | EDIT-4 요소 편집 진행 상태 및 사용자 재판정 대기 반영 |

DB 스키마·서버 API·외부 의존성 변경 없음. 기존 미추적 `backend/bin/` 보존.

## 명세·시니어 증거 대조

- **AI 표시 요소 선택·편집 일치:** `frontend/src/canvas/editor.ts` `select()`, `pointerdown`, `endMark`, `onKeyDown` 및 `frontend/src/App.tsx`를 대조했다. AI 표시에서 보이는 표시 선·글 → 시안 요소 순으로 선택하고, 레이어 클릭·시안 선택 시 AI 표시 모드를 유지하며 `속성`·`Inspector`를 표시한다. 선택 후 끌기·손잡이 변형·방향키·삭제는 기본 모드와 동일하며, 새 위치 드래그·작성 중 요청·글자·지우개 도구는 표시 동작을 유지한다.
- **우클릭 문맥 메뉴·크기 조정:** `frontend/src/ElementMenu.tsx`가 기존 `ProjectMenu.tsx`의 `Menu`와 `name-dialog` 양식을 재사용한다. `editingElementsAllowed` 가드로 잠금·읽기 전용·미리보기·전환 중 메뉴와 단축키를 차단한다. 크기 입력은 1 이상 숫자(`min="1" required`)이며 표시 글은 `글자 크기 (px)`로 전환된다.
- **보드 내 클립보드·묶음 복제:** `editor.ts` `open()`·`clear()`에서 `this.clip = undefined`로 초기화한다. 붙여넣기 시 새 `crypto.randomUUID()`와 새 그룹 ID를 발급하며, AI 표시는 표시 모드에서만 새 요청으로 붙는다.
- **시니어 타깃 증거 대조:** `npm run build` 성공, 타깃 Playwright 8개 spec `58/58` 통과(24.8s), `vite preview` Chrome 직접 조작(`/tmp/dyh-elem-shots/chrome-ai.png`) 기록을 확인했다.
- **흐름 점검 (F1~F5):**
  - F1 진입·표시: 390·768 데스크톱 안내 유지, 1150·1280 포인터 위치 1열 메뉴 및 중앙 크기 조정 대화상자 확인.
  - F2 주 동작: 기본 선택·AI 표시 모두 시안 요소 우클릭 → 크기 조정/복사/붙여넣기/잘라내기/삭제 및 `Ctrl/⌘+X/C/V` 확인.
  - F3 보조·예외: 빈 클립보드 시 `붙여넣기` 비활성, `0` 등 잘못된 크기 입력 차단, 숨긴 표시의 선택 미가로챔 확인.
  - F4 격리·권한: 표시 복사본을 일반 선택 모드에 붙여넣기 차단, 보드 교체 시 클립보드 초기화, 미리보기 차단 확인.
  - F5 복구: 실행 취소/재실행 이력 1건 단위 복구 및 묶음 복제 후 새로고침 복원 확인.

## 4폭 스크린샷 검토 (`/tmp/dyh-elem-shots/`)

| 폭 | 상태 | 잘림·겹침·정렬 (`Q1~Q9`) | 판정 |
| --- | --- | --- | --- |
| 390px | `elements-390-blocked.png` | 데스크톱 안내 문구 중앙 1열, 넘침 없음 | 통과 |
| 768px | `elements-768-blocked.png` | 데스크톱 안내 문구 중앙 1열, 넘침 없음 | 통과 |
| 1150px | `elements-1150-menu.png`, `elements-1150-resize.png` | 포인터 위치 1열 메뉴(`붙여넣기` 비활성 구분), 대화상자 중앙 1열·입력 양끝 정렬 | 통과 |
| 1280px | `elements-1280-menu.png`, `elements-1280-resize.png` | 포인터 위치 1열 메뉴, 대화상자 중앙 1열·배경 backdrop 정상, 잘림·겹침 없음 | 통과 |

## 중간 step 종료 회귀

1. **원격 프런트엔드 빌드·Node 전체 테스트** (`~/Documents/RemoteBuild/project drawyourhtml verify`, 종료 0):
```text
frontend/dist/assets/index-DYcQnsRx.css           54.41 kB │ gzip:   9.60 kB
frontend/dist/assets/index-BsbAQVPb.js           964.14 kB │ gzip: 299.46 kB
✓ built in 258ms
...
1..144
# tests 144
# pass 144
# fail 0
# skipped 0
```
2. **로컬 전체 E2E 회귀** (`PW_PORT=3401 npm run test:e2e`, 종료 0, 15 workers, 로그 `/tmp/dyh-edit4/e2e-full.log`):
```text
Running 404 tests using 15 workers
...
  ✓  403 [chromium] › test/e2e/cloud.spec.js:2270:3 › EDIT-2 V5 서버 지원과 마지막 획 삭제 false (499ms)
  ✓  404 [chromium] › test/e2e/cloud.spec.js:2270:3 › EDIT-2 V5 서버 지원과 마지막 획 삭제 true (2.3s)

  404 passed (1.5m)
```
3. **공백·포맷 점검:** `git diff --check` 종료 0.

- **단순 결함 수정:** 없음(초회 전체 회귀 `verify` 144/144 + E2E 404/404 전원 통과).
- **미실행 범위:** 백엔드 Kotlin 빌드·테스트(백엔드 변경 없음), 렌더 워커, 실물 한글 IME, 운영 배포·실계정 저장 검증, 사용자 UX 재판정, PR 머지.

## 명세와 달라진 점

- 없음(시니어 구현이 2026-12-30 사용자 UX 변경 명세와 일치함).

## 다음 step에 넘길 것

- PR 머지 후 운영 웹 재배포(DB·API 변경 없음) 및 사용자 UX 재판정(AI 표시 요소 선택·우클릭 편집 및 기존 미판정 UX 항목).
- 최신 PR 링크·커밋·CI·자동 리뷰 판정은 최종 완료 보고에 남긴다.
