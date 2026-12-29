# 진행 — EDIT 편집기 실사용 개선

- 2026-12-29 사용자 요청 범위는 명세화. [계획 §2](../계획/상용_서비스_계획.md) · [명세](명세/EDIT_확대와_그리기_AI표시.md) · [기존 AI 전달](명세/화면계약_TPL_AI구현요청.md)
- 입력은 실사용 제보 3항과 빨간 사각형 네 개·설명 세 개를 붙인 첨부. 재현 기준은 명세 V3에 기록했다.
- 조사 기준은 chore/remove-old-hosting의 21d53ae. 기존 미추적 backend/bin/ 보존. 실서비스 배포본과의 일치 여부 미확인.

## 조사와 결과

git status -sb, git rev-parse --short HEAD, rg 및 sed로 요구사항·App·editor·model·handoff·클라우드 변환·Kotlin 허용 키를 대조했다. P1~P5에 근거 기록. 명세 초안 작성, 요구사항·계획·인수인계 연결. 실행 코드·시안·빌드·시험·외부 전달·Git 게시 없음.

## 재개

| 범위 | 상태 | 입력과 완료 조건 |
| --- | --- | --- |
| EDIT-1 배율 | [PR #83](https://github.com/choise-hun/drawyourhtml/pull/83) 사용자 머지 대기 · [결과](결과/EDIT-1_배율.md) | P1~P2, V1·V7 |
| EDIT-2 그리기 | 구현 전 | P3~P4, V2·V5·V7 |
| EDIT-3 AI 표시 | 구현 전 | P4~P5, V3~V7 |

EDIT-2 시니어는 [PR #83](https://github.com/choise-hun/drawyourhtml/pull/83) 사용자 머지를 실제 확인하고 변경을 보존해 main을 안전하게 동기화한 뒤 별도 브랜치에서 시작한다. 명세 §3의 저장 확장·구버전 호환·공유 범위 및 MCP 노출 경계를 먼저 대조하고 미승인 계약을 확정한 뒤 그리기 범위만 구현한다. EDIT-3은 별도다.

## 후속 요청 — HTML 시안 비교

2026-12-29 ‘다음 단계’에 따라 [EDIT_시안.html](시안/EDIT_시안.html) 추가, 명세 §6에 두 선택의 후보와 기본값 기록. 위 명세 단독 단계 이후의 작업이다. Playwright Chromium으로 파일을 직접 열어 A+A·B+B·C+C 모두 두 영역과 설명 한 개 생성, 예시 중 속도 제외 시 세 영역, 돋보기 100→125→100%, 수치 137%, 390·768·1150·1280 가로 넘침 없음을 확인했다. 1280×900 캡처 육안 확인. 제품 검수 V1~V7·빌드·저장·외부 AI·게시 미실행.

## A+A 확정 및 게시

사용자 ‘추천 조합 커밋 push PR 게시까지 진행’에 따라 두 A안을 기본 선택으로 확정하고 차선 없이 B·C 비교 기능 유지. 시안·명세·요구사항·계획·인수인계·이 진행 기록을 docs/edit-aa에서 main 대상 PR로 게시한다. 열린 호스팅 PR #79와 분리했다. 제품 구현·배포·머지는 이번 범위에 포함하지 않는다.

[PR #81](https://github.com/choise-hun/drawyourhtml/pull/81) 첫 CI 필수 검사 통과, 자동 리뷰 2건 재현 후 시안 수정. Playwright에서 펜·형광펜 설명 후 지우기와 B 용도 전환(타원·화살표·펜)이 수정 전 실패하고 수정 후 통과했다. 기존 세 조합과 배율·미리보기·4폭 검사도 재통과했다.

## EDIT-1 시니어 · 2026-12-29

PR #82 MERGED 확인, git fetch origin main → merge-base --is-ancestor → main merge --ff-only → feat/edit-1-zoom (707380e). 미추적 backend/bin/ 제외. P1·P2, A+A, V1·V7 중 배율만 적용.

### 배치 약속 (구현 전)

| 상태 | 폭과 열 | 맞춤 그룹 |
| --- | --- | --- |
| 편집기 전체 | 390·768×900 안내 1열, 편집 도구 숨김 | 없음 |
| 빈 화면·로드 중 | 1150·1280×900 레이어·무대·속성 3열, 배율 — 비활성 | 상단 탭·배율 tbRow:center-y@1150 |
| 열린 화면·입력·오류 | 같은 3열, 상단 기존 숫자 자리, 하단 이동 다음 돋보기, 폭 맞춤 유지 | 버튼·입력 tbRow:center-y@1150, 하단 8버튼 editTools:center-y@1150 |

### 변경 및 자체 검토

- frontend/src/App.tsx:237,776,1937,2187,2728–2809 — 상단 숫자 버튼·전체 선택 입력, Enter/blur 정수 적용, 미수정·Esc 실수 유지, IME와 단축키 격리, 오류 Enter 유지·이탈 3초 안내 후 해제. 빈 화면·로딩 비활성, 보기 전용 허용, 미리보기·이력·비교에서 신규 조작 제한. 하단 이동 다음 돋보기와 눌림·설명, 8개 버튼 정렬, 폭 맞춤 빈 화면·로드 차단. 시험 전용 viewState.offset 추가. 새 문구 ‘배율 직접 입력’, ‘배율 (%)’, ‘—’, ‘10~400 사이의 정수를 입력하세요’, ‘돋보기’, ‘좌클릭 확대 · 우클릭 축소’.
- frontend/src/canvas/editor.ts:32–44,90,127–166,186–191,392,730,775–800 — tool/setTool에 zoom 추가. 실제 배율과 13단계를 비교해 포인터 고정, 직접 입력은 중앙 고정. zoomAt으로 수동 10~400% 제한을 휠과 공유. 일반 휠 이동·기존 맞춤 수식 유지. Fabric 기본 메뉴 차단 해제 후 돋보기에서만 차단. 포인터 캡처·더블클릭 격리, Space 이동과 복귀, 키보드 도구 활성화·Esc 선택 복귀, 보기 전용 쓰기 차단 유지. 저장·이력·내보내기 계약 변경 없음.
- frontend/src/styles/app.css:868–888 — 배율 72×28 중앙 정렬·고정폭 숫자, 오류 안내를 파일 선택 버튼 왼쪽에 표시.
- test/e2e/canvas.spec.js:144 — 기존 빈 화면 줌·폭 맞춤 허용 기대를 명세의 ‘—’·비활성·실제 보기 불변으로 변경. 열린 문서 맞춤 복구는 아래 시험에 포함.
- test/e2e/layout/edit-zoom.spec.js 신규 — V1·V7 4폭, 실제 배율·기준점, 선택·이력·저장 상태·장면(생성 시각·동적 파일명 제외), 입력·IME 이벤트·휠·Space, 문맥 메뉴 복귀, 로딩·가짜 클라우드 viewer·오류 가림 검사.
- 개발산출물/진행_EDIT.md — 이 배치 약속·검증·인계. 이상 6개 미커밋. backend/bin/ 보존.

### 검증 기록

1. 기본 Playwright headless shell 1255 부재로 설치된 Chrome 사용. PW_CHANNEL=chrome PW_PORT=3378 npx playwright test test/e2e/layout/edit-zoom.spec.js -g 1150 → 구현 전 돋보기 element(s) not found (실패, /tmp/edit1-red2.log). 구현 후 4폭 통과. 추가 실패에서 Esc 오류 잔류, Space 이동 시 선택 해제 수정. 빈 문서 내부 초기 맞춤값과 내보내기 시각을 고정값으로 가정한 시험 수정. 로딩 시험은 교체 확인창을 수락하도록 수정.
2. 첫 빌드 직접 조작에서 파일 줄이 오류를 가림. elementFromPoint 검사 실패(error-red.log) → 표시 위치·쌓임 수정 후 통과. 최종 명령은 아래와 같고 모두 종료 0. 로그는 test-results/edit-1/ 아래.

```sh
PW_CHANNEL=chrome PW_PORT=3378 npx playwright test test/e2e/layout/edit-zoom.spec.js test/e2e/{canvas,export-view,frames-view,align,groups}.spec.js -g 'EDIT-1|빈 화면 줌|확대·이동|초장형|확대 2배|그룹 만들기|V2 미리보기|V3 비교|진행 중 취소'
npm run build
node test-results/edit-1/operate.cjs
LAYOUT_SHOTS=1 PW_CHANNEL=chrome PW_PORT=3378 npx playwright test test/e2e/layout/edit-zoom.spec.js
git diff --check
```

- target.log 17/17 통과. 100→125→100, 137→150/125, 양 끝·모든 단계와 포인터·중앙 오차 ≤1px, 수치·미수정·잘못된 입력·조합·Esc, Ctrl+휠·일반 휠·Space·폭 맞춤, 메뉴 복귀, PNG 전체 픽셀 동일, 그룹·맞춤선·미리보기·비교 포함.
- build.log tsc 및 Vite 성공. frontend/dist/index.html과 연결된 index-BsHrZ0v8.js(924242 B), index-CvLczMmO.css(52631 B) 확인. 500 kB 초과 청크 경고. operate.log 로컬 Vite preview, Chrome으로 실제 dist 파일 가져오기·입력·좌우 클릭 100→125→100, 137→125, 401 오류·Esc 125 유지, 맞춤 52%, 페이지 예외 0. 임시 조작 스크립트·로그·캡처는 게시 제외.
- shots.log 9/9 통과(타깃 중 EDIT-1 재실행). test-results/layout-shots/edit-zoom-{390,768,1150,1280}.png 각 높이 900 및 test-results/edit-1/invalid.png 육안 확인. 좁은 두 폭 안내 유지, 넓은 두 폭 버튼 정렬·순서·활성·잘림 없음, 오류와 파일 버튼 모두 보임.
- 미실행은 EDIT-2·3, 전체 회귀를 포함하는 원격 verify, 백엔드·렌더 워커·실서비스·실계정·실물 한글 입력기, 커밋·push·PR·CI·배포. 이번 요청은 시니어 작업만 승인. 다음은 사용자 지시로 주니어 EDIT-1 §4(중간 step 끝)에서 전체 회귀 1회, 결과 문서·게시·CI 및 리뷰 확인. 머지는 사용자 담당.

## EDIT-1 주니어 4단계 · 2026-12-29

사용자가 중간 step 종료 회귀 1회와 EDIT-1 커밋·push·main PR·CI 및 리뷰 처리·결과 문서 게시를 승인했다. feat/edit-1-zoom 시작 HEAD 707380e와 origin/main 일치, 인계 6파일 일치, 열린 PR 없음. 미추적 backend/bin/은 제외했다. 제품·시험 5파일은 65087fa, 진행·결과·인수인계는 별도 문서 커밋으로 분리한다.

- 명세·시안과 diff, 공통·React 체크리스트 대조. 원격 verify 종료 0, Chrome 전체 E2E 종료 1, 실패 6건만 지정 Chromium 재검증 종료 0. 기존 단언과 구현 유지.
- 2b767de 게시 후 main 대상 PR #83을 생성했다. bash ~/config/bin/pr-wait.sh 83 종료 3. P2 두 건 중 일반 휠 이동 후 미리보기 클릭 영역 불일치 재현, Space 활성화는 기존 헤더 가드로 통과했다.
- 523879b에서 frontend/src/canvas/editor.ts 일반 휠 이동 후 notify 복원, test/e2e/frames-view.spec.js에 썸네일 갱신 후 버튼·캔버스 이동량 검사, test/e2e/layout/edit-zoom.spec.js에 Space 진입·Esc 복귀 검사를 추가했다. 제품 문구 변경 없음. 타깃 12/12 및 npm run build 성공. 두 답글과 resolve 후 같은 대기 명령 종료 0. [결과](결과/EDIT-1_배율.md)에 세부 명령·판정 기록, 인수인계 메모 §1·2·7 갱신. 문서 push 후 최종 확인은 세션 보고에 남긴다. 사용자 머지·EDIT-2·3·배포 제외.
