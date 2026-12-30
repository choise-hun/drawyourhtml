# EDIT-1 배율 검증 · 2026-12-29

대상은 feat/edit-1-zoom의 최초 구현 65087fac4fee1cb3d07c4407eb51840e4b0e1374와 리뷰 수정 523879bbf47051ae0dbf1c5e8a6221eca66a32d4, 기준은 main 707380e. [명세](../명세/EDIT_확대와_그리기_AI표시.md) P1·P2와 A+A [시안](../시안/EDIT_시안.html)을 대조했다. 파일별 변경과 시니어 타깃 명령은 [진행 기록](../완료/진행_EDIT.md)에 있다.

## 명세 대조 (최초 구현 기준)

- V1 · frontend/src/canvas/editor.ts:32,127–166,189,392의 실제 배율 비교와 zoomAt, App.tsx:237의 입력 종료 처리를 test/e2e/layout/edit-zoom.spec.js:54–171과 대조했다. 13단계와 양 끝, 포인터·중앙 오차 1px 이내, 문맥 메뉴 복귀, 선택·장면·저장·이력 유지, 잘못된 값과 미수정 종료, 휠·Space·맞춤을 확인한다.
- V7 중 배율 · App.tsx:1937–1943,2187과 frontend/src/styles/app.css:868–888, 위 spec:16–42,174–237에서 4폭 정렬·로드 잠금·보기 전용·오류 가림을 확인한다. test/e2e/canvas.spec.js:144의 빈 화면 확대 허용 기대는 명세 §2의 비활성 요구와 충돌해 ‘—’와 버튼 비활성·보기 불변으로 교체했다. 열린 화면 맞춤 복원은 새 spec:171에서 검사한다.
- 시니어 기록과 target.log 17/17, shots.log 9/9, operate.log PASS 및 dist 산출물을 대조했다. 별도 직접 조작·촬영은 반복하지 않았다. 정적 대조와 회귀 검증으로, 실제 변이 검사는 수행하지 않았다.

## 중간 step 종료 회귀

- Mac에서 `~/Documents/RemoteBuild/project drawyourhtml verify` 종료 0. tsc·Vite 빌드 성공, Node 141/141, skip 0. index-BsHrZ0v8.js와 index-CvLczMmO.css가 기존 빌드와 일치했다. JS 500 kB 초과 경고가 있다.
- `PW_CHANNEL=chrome PW_PORT=3378 npm run test:e2e` 1회, 15 workers, 종료 1. 353 passed / 6 failed (2.2m). EDIT-1 9건 모두 통과. NO_COLOR·FORCE_COLOR 중복과 Vite preview의 outDir 경고가 있었다.
- 변경 전 707380e를 git archive로 분리하고 Chrome에서 실패 항목만 대조했다. canvas.spec.js:117 글자 높이 46.6(기대 22.6), home-tabs.spec.js:334 이름 변경 뒤 썸네일 0, layout/templates-gallery.spec.js:80 상세 배치 1150·1280의 경계 초과는 기존 코드에서도 실패했다. templates-gallery.spec.js:109 스크롤 0(기대 400)과 oauth-consent.spec.js:145 취소 안내 미노출은 기존 코드 개별 시험에서 재현되지 않았다.
- 임시 디렉터리에 `npx playwright install chromium --only-shell`로 v1255 설치. 기준 사본에 변경한 제품·시험 5개를 복사하고 cmp로 일치를 확인했다. 이 사본에서 다음 명령으로 실패 항목만 재검증했다.

```sh
PLAYWRIGHT_BROWSERS_PATH="$d/browsers" PW_WORKERS=2 PW_PORT=3380 npx playwright test -g 'DEF-001|썸네일 렌더 경합|TPL V2 상세에서 돌아오면|TPL 표준 시안 상세 배치 (1150|1280)|T4 Google 콜백'
```

- 종료 0, 6 passed (8.1s). 브라우저와 병렬도가 모두 달라 Chrome 실패의 단일 원인은 미확정이다. EDIT-1 변경으로 인한 결함을 확인하지 못해 별도 수정이나 단언 완화 없이 유지했다. 로그는 로컬 test-results/edit-1/의 verify.log, full.log, baseline.log, base-tpl.log, base-auth.log, retry.log에 있다.
- 이번 로컬 검증에서 Kotlin·렌더 워커·실계정·실서비스·실물 한글 입력기·외부 AI 전달은 미실행. EDIT-2·3 구현과 사용자 UX 판정, 머지·배포는 범위 밖이다.

## PR 검증

[PR #83](https://github.com/choise-hun/drawyourhtml/pull/83) · feat/edit-1-zoom → main. 결과 문서 커밋 후 같은 명령을 다시 실행하고 최신 판정은 최종 보고에 남긴다.

- 2b767de · `bash ~/config/bin/pr-wait.sh 83` 종료 3. CI 19 성공, Kotlin 1 생략. 리뷰 본문과 일반 코멘트 확인, P2 두 건에 답글 후 resolve 상태를 조회했다.
- [휠 이동](https://github.com/choise-hun/drawyourhtml/pull/83#discussion_r5085647456) 반영. FrameViews.tsx:65에서 렌더 시점에 읽는 viewportTransform이 갱신되지 않았다. 첫 시험은 저장 후 썸네일 갱신과 겹쳐 통과했다. test/e2e/frames-view.spec.js:96–108에서 thumbsSettled를 기다린 뒤 휠로 20px 이동해 캔버스 offset은 이동했으나 버튼 y는 기대 191.46875, 실제 211.46875로 실패했다. frontend/src/canvas/editor.ts:190–193 일반 휠 분기에 notify()를 복원했다. Ctrl+휠은 zoomAt에서 한 번만 알린다.
- [Space 활성화](https://github.com/choise-hun/drawyourhtml/pull/83#discussion_r5085647468) 기존 가드로 해소됨. TopTabBar.tsx:76의 data-canvas-keys="off" 조상을 Editor.key가 제외한다. 수정 전 Space 진입 성공. test/e2e/layout/edit-zoom.spec.js:112–115에 입력 포커스와 Esc 복귀 단언을 추가했다. 제품 키 처리 변경 없음.
- v1255에서 아래 첫 명령은 수정 전 1 failed, 뒤 두 명령은 523879b에서 각각 12 passed, 빌드 성공(종료 0). index.html이 참조한 index-_py58oSa.js 924258 B와 index-CvLczMmO.css 52631 B를 확인했다. 청크 크기 경고 유지. 로그는 wheel-red.log, review-green.log, review-build.log. 로컬 전체 회귀는 반복하지 않았다.

```sh
PLAYWRIGHT_BROWSERS_PATH="$d/browsers" PW_PORT=3381 npx playwright test test/e2e/layout/edit-zoom.spec.js test/e2e/frames-view.spec.js -g 'EDIT-1 미리보기 일반'
PLAYWRIGHT_BROWSERS_PATH="$d/browsers" PW_PORT=3381 npx playwright test test/e2e/layout/edit-zoom.spec.js test/e2e/frames-view.spec.js -g 'EDIT-1|V1 미리보기 경로|V2 미리보기'
npm run build
```

- 523879b · `bash ~/config/bin/pr-wait.sh 83` 종료 0. CI 19 성공(Playwright 16개 shard 포함), Kotlin 1 생략. 새 자동 리뷰 없음. 일반 코멘트의 has_unresolved_findings는 2b767de 당시 기록이며 현재 GraphQL reviewThreads 두 건 모두 isResolved=true, 미해결 0건이다.
