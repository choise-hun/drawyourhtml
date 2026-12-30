# EDIT 요소 편집 · 시니어

2026-12-30 사용자 UX 피드백. 기본 모드와 AI 표시에서 시안 요소 선택·우클릭 편집을 일치시킨다. PR #87은 문서만 포함해 별도 유지, origin/main eac6827에서 feat/edit-element-menu 분기. 운영 배포 승인 재사용 없음.

## 배치 약속
| 상태 | 390·768 | 1150·1280 | 정렬 |
| --- | --- | --- | --- |
| 선택·빈 클립보드·복사 후 | 데스크톱 안내 | 포인터에서 기존 Menu 1열, 화면 안으로 보정 | 메뉴 항목 좌우 일치 |
| 크기 조정·잘못된 값 | 편집 진입 없음 | 중앙 대화상자 1열 | elementSize:left,right 입력 양끝 일치 |
| 읽기 전용·전환 중 | 안내 | 편집 메뉴 없음 | 기존 배치 유지 |

근거는 사용자 지시, ProjectMenu.tsx:62 메뉴와 :309 입력 창(S-09, S-03), canvas/editor.ts:443 선택, :963 표시 클릭, App.tsx:1952 권한. 테스트는 layout/edit-elements.spec.js, 기존 표시·그리기·배율, 프런트 빌드.

## 변경 및 결과 · EDIT-4

사용자 판정은 AI 표시의 요소 선택 차이로 혼동이 있어 수정 요청. 기존 화면과 메뉴·입력 창 양식을 재사용했다. 다른 UX 항목의 통과 판정은 받지 않았다.

1. `개발산출물/명세/EDIT_확대와_그리기_AI표시.md` — 시안 잠금과 문맥 메뉴 규칙 정정. 우선순위, 크기 입력, 편집·붙여넣기와 보드 경계를 명시.
2. `frontend/src/canvas/editor.ts` — select에서 AI 모드 유지, 표시 선·글과 시안 선택 상호 배제, 레이어·Shift 선택과 도형 이동·손잡이·키보드 지원. 작성 중 요청·명시적 글자·지우개와 새 위치 드래그는 표시 도구 유지. 숨긴 표시의 선택 간섭 방지. elementContext·elementAction·resizeElements로 우클릭 대상, 현재 보드 클립보드, 복제 ID와 묶음, 삭제·크기·이력 처리. Ctrl/⌘+X/C/V. AI 표시는 새 요청으로만 붙이고 전환·초기화 시 클립보드를 지운다.
3. `frontend/src/App.tsx` — 편집 가능한 보드에서만 메뉴를 연결하고 AI 표시 중 시안 요소 선택 시 ‘속성’과 Inspector 표시.
4. `frontend/src/ElementMenu.tsx` 신규 — ‘시안 요소 편집’·‘AI 표시 요소 편집’ 메뉴 이름, ‘잘라내기’, ‘복사’, ‘붙여넣기’, ‘크기 조정’, ‘삭제’. 대화상자 ‘너비 (px)’, ‘높이 (px)’ 또는 표시 글의 ‘글자 크기 (px)’, ‘취소’, ‘적용’. 1 이상 숫자 입력, Esc·외부 메뉴 클릭 닫기, 기본 메뉴 키보드 조작.
5. `frontend/src/styles/app.css` — 크기 창 중앙 정렬과 기존 대화상자 배경 토큰 적용.
6. `test/e2e/layout/edit-elements.spec.js` 신규 — 4폭, 두 모드 선택·편집·클립보드·이력, 표시 분리·숨김·이동, 보드 교체, 묶음 저장·복구와 미리보기 검사 12건.
7. `test/e2e/edit-annotations.spec.js` — 기존 V4 제목에서 시안 잠금 문구를 제거하고 실제 단언인 선택 모드와 숨기기 동작으로 명시. 단언 변경 없음.
8. 이 진행 파일 — 배치 약속, 피드백과 구현·검증·인계 기록. DB·서버 API·외부 의존성 변경 없음.

### 실행 증거
- Red: PW_PORT=3193 PW_WORKERS=3 npx playwright test test/e2e/layout/edit-elements.spec.js → 초기 7건 중 작은 폭 2 통과, 데스크톱 5 실패(메뉴 없음 4, AI 선택 없음 1). 첫 구현에서 단일 크기 소수 연산 오차로 2 실패, 단일 요소는 입력 치수를 직접 적용. 추가 선택 후 이동 Red(x=552 유지) → Fabric에 선택 대상 변형을 맡겨 Green. 보드 교체 시험은 기존 교체 확인 창을 승인하도록 보완.
- 최종 npm run build 종료 0, frontend/dist/index.html과 index-BsbAQVPb.js, index-DYcQnsRx.css 생성. Vite 500 kB 초과 경고. 로그 /tmp/dyh-elem-build.log.
- LAYOUT_SHOTS=/tmp/dyh-elem-shots PW_PORT=3193 PW_WORKERS=3 npx playwright test test/e2e/layout/edit-elements.spec.js test/e2e/edit-annotations.spec.js test/e2e/edit-drawing.spec.js test/e2e/layout/edit-zoom.spec.js test/e2e/layout/edit-annotations.spec.js test/e2e/layout/edit-drawing.spec.js test/e2e/groups.spec.js test/e2e/canvas.spec.js → 종료 0, Chromium 58/58, 24.8초. 로그 /tmp/dyh-elem-final.log. 390·768 안내, 1150·1280 메뉴와 대화상자 캡처 검토. 잘림·겹침 없음.
- 빌드 결과를 vite preview frontend --host 127.0.0.1 --port 4193 로 열어 Chrome 조작. 기기 전용 ‘요소 편집 확인.html’ 두 버튼 중 첫 요소 선택, 손잡이 너비 180→239.29, 실행 취소 180, 모드 유지와 메뉴 직접 확인. /tmp/dyh-elem-shots/chrome-ai.png. 사용자 재판정 대기.
- git diff --check 통과. 시니어 타깃 범위라 Node 전체 시험 포함 RemoteBuild verify와 전체 회귀, 백엔드·워커, 이 변경의 운영 배포·실계정 검증, 외부 전달, Git 게시·결과 파일은 미실행. 기존 미추적 backend/bin/ 보존.

### 다음 행동
주니어 §4, 중간 step 끝. 위 8개만 구현 인계 대상. 전체 회귀 1회, 결과 파일·인수인계, 별도 기능 PR과 CI·자동 리뷰 확인. PR #87은 선행 배포 기록용 문서 PR이므로 여기에 기능을 추가하지 않는다. 머지·운영 배포 제외.

## 주니어 4단계 마무리 · 2026-12-30

- 상태: **리뷰 대기** (PR 머지 시 완료; 사용자 UX 재판정 및 운영 웹 배포는 머지 후 별도 진행)
- 기준 브랜치 동기화: 이미 머지된 PR #87(`31f1c92`)을 반영해 `feat/edit-element-menu`를 `origin/main`(`31f1c92`)으로 fast-forward 동기화. 기존 미추적 `backend/bin/` 보존.
- 전체 회귀 1회:
  - 원격 프런트엔드 빌드·Node 테스트(`~/Documents/RemoteBuild/project drawyourhtml verify`): 종료 0, `tsc --noEmit && vite build frontend` 성공, Node `144/144` 통과(fail 0, skip 0).
  - 로컬 전체 E2E(`PW_PORT=3401 npm run test:e2e`): 종료 0, Chromium `404/404` 통과(1.5m, 실패 0).
  - `git diff --check` 종료 0, `/tmp/dyh-elem-shots/` 4폭 스크린샷 검토 완료.
- 산출물: [EDIT-4 결과](결과/EDIT-4_요소편집.md), [인수인계 메모](인수인계_메모.md) 갱신.
