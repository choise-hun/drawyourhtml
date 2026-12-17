# TPL-2c 결과 — 조립 3분할·`compose.ts`·프리뷰·편집기로 가져오기

- **대상:** 브랜치 `step/TPL-2c`, 커밋 `b707d00` (`feat` `cf262de` · `test` `34db62a` · `docs` `b1d9268` · `fix` `b707d00` + 마감 `docs`), PR [#65](https://github.com/choise-hun/drawyourhtml/pull/65)
- **환경:** PC win, Windows, Node v26.8.1(로컬) / v22(CI 기준), Docker 미사용(프론트엔드·단위/E2E)
- **수행:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감(중간 step 끝 전체 회귀 포함), 2026-12-17

## 1. 바꾼 파일

| 경로 | 변경 |
| --- | --- |
| `frontend/src/templates/compose.ts` | 신규(순수 조합 엔진: 슬롯 치환·문구 평문 삽입·테마 토큰·대비 검증·`checkSource`·`copyKeysOf`·`comboOf`) |
| `frontend/src/templates/Preview.tsx` | 신규(`useAssembly`·`Preview`: 응답 전 기본 조합/폭 전환·응답 후 폭 고정·밝기/상태 전환·원본 실패 시 `다시 읽기`) |
| `frontend/src/templates/useKit.ts` | 신규(담은 화면·부품 원본 비동기 적재·10초 제한·버전/선언 확인·재시도) |
| `frontend/src/templates/brief.ts` | 수정(`ValidateContext.copyKeys` 연결로 2b `TODO(stub)` 해소·`starterParts`·`comboOf` 연계) |
| `frontend/src/templates/importTemplate.ts` | 수정(조합 결과 `html` 직접 가져오기·버전 재확인 연결) |
| `frontend/src/templates/ChoiceDialog.tsx` | 수정(원본 적재/실패 차단·`copyKeys` 검증·`조합 미리보기` 닫기·`ChoiceDetail` 분리) |
| `frontend/src/templates/Gallery.tsx` | 수정(`useKit` 연결·원본 재시도·선택함 조립 3분할 상태 연결) |
| `frontend/src/templates/SelectionPanel.tsx` | 수정(좌 계층 요약·중 프리뷰·우 출력 3분할·머리줄 `편집기로 가져오기`/`출력 보기` 연결) |
| `frontend/src/templates/SourcePreview.tsx` | 수정(`ComposedPreview` 추가·지연 로드 유지) |
| `frontend/src/App.tsx` | 수정(선택함 `편집기로 가져오기` 대상 창·비파괴 새 파일 추가 연결) |
| `frontend/src/styles/templates.css` | 수정(조립 3분할 `.asm-*` 레이아웃·모바일/좁은 폭 출력 토글·토큰 견본 스타일) |
| `frontend/public/templates/sources/*.html` (8개) | 수정(`data-tpl-slot`·`data-tpl-part`·`data-tpl-copy`·`var(--tpl-*, 기존값)` 표식 추가) |
| `test/templates-compose.test.js` | 신규(단위 11건: 카탈로그/원본 표식·테마×밝기·4.5:1 대비·평문 문구·부품 치환·버전 고정) |
| `test/templates-brief.test.js` | 수정(문구 키 대조 단위 1건 추가) |
| `test/e2e/templates-assembly.spec.js` | 신규(E2E 7건: 기획 고정 초안·밝기/글자 위치·`partial_fit`·`rev` 무효화·응답 전 미리보기·원본 실패/다시 읽기·가져오기 취소/버전 변경) |
| `test/e2e/layout/templates-assembly.spec.js` | 신규(배치 3건: 1150·1280·1413 조립 3분할 폭·정렬·가로 스크롤 없음) |
| `개발산출물/명세/화면계약_TPL_선택함.md` | 수정(§8 조립 3분할·미리보기·가져오기 계약·배치 약속 추가, §1·§2·§5 갱신) |
| `개발산출물/진행_TPL.md` | 수정(§1 단계 표·§3-8 인계 및 마감 기록·§4 다음 지시) |
| `개발산출물/인수인계_메모.md` | 수정(최신 상태·다음에 할 일) |

## 2. 확인 명령과 출력

### 4단계 주니어 전체 회귀 및 리뷰 수정 재검증

```text
# 1) 초기 구현(b1d9268 동일 코드) 전체 회귀 1회 일괄 실행
$ git diff --check
(출력 없음)

$ npm run build
✓ 272 modules transformed.
✓ built in 317ms (tsc --noEmit 오류 0)

$ npm test
ℹ tests 92
ℹ pass 92
ℹ fail 0

$ PW_PORT=3245 npm run test:e2e
  281 passed (1.5m)

# 2) 리뷰 지적 반영(b707d00) 후 재검증
$ git diff --check
(출력 없음)

$ npm run build
✓ 272 modules transformed.
✓ built in 378ms (tsc --noEmit 오류 0)

$ npm test
ℹ tests 92
ℹ pass 92
ℹ fail 0

$ PW_PORT=3246 npx playwright test templates-assembly layout/templates-assembly --reporter=list
  10 passed (11.4s)

$ PW_PORT=3247 npx playwright test test/e2e/home-tabs.spec.js -g "T3" --repeat-each=3 --reporter=list
  3 passed (5.3s)
```

### 시니어 선행 검증 (`진행_TPL.md` §3-8)

- `node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-*.test.js`: 42 통과.
- `PW_PORT=3241 npx playwright test templates- layout/templates workspace-nav home-tabs`: 105 통과.
- 변이 검사(단위 9종·E2E/배치 9종): 모두 실패로 잡힘 후 원상 복구.
- 로컬 dev 서버(1280) 수동 조작: 담기 → 테마 변경 → 기획·초안 왕복 → 어둡게 → 가져오기 → 편집기 반영, 콘솔 오류 0.
- **미실행:** 실제 외부 AI와의 왕복(테스트는 모의 응답 사용), 배포 호스팅, mac·Safari, 앱 다크 모드(Q9), 다른 모델의 적대적 리뷰(TPL-2 관문에서 수행), 사용자 화면 판정.

## 3. 스크린샷 검토·시안 대조 (화면 step)

- **자가 채점 금지:** 시안 대조와 화면 판정은 사용자 확인 대상.
- 배치 E2E(`test/e2e/layout/templates-assembly.spec.js`) 3건(1150·1280·1413) 통과(좌 280 · 중 나머지 · 우 264/토글, 윗선 `asm:top` 정렬, 묶음 제목 간격 16px 이상, 가로 스크롤 없음). 390/768은 기존 진입 안내 폭. Q9 다크 모드 미실행.

### 3-1. 시안 대조표

| 요소 | 시안 | 구현 | 같음/다름·사유 |
| --- | --- | --- | --- |
| 조립 3분할 | 좌 계층 요약 · 중 프리뷰 · 우 출력 | 280px · 나머지 · 264px(1279px 이하 토글) | 같음 |
| 우측 출력 칸 버튼 | `기획 요청 복사`·`응답 붙여넣기` | 결과 보기 전용, 복사·붙여넣기는 `AI 요청` 창 유지 | 다름 — 명세 §2.2 유지(사용자 확인 대상) |
| 사이드바 하위·파일 탭 | 하위 항목·`DESIGN.md` 등 파일 탭 | `TPL-3` 범위라 미포함(`TODO(stub)`) | 다름 — 단계 표 경계 |

## 4. 리뷰·CI

| 지적(링크) | 판단(반영/미반영/이미 해소/범위 밖) | 근거·검증 |
| --- | --- | --- |
| `chatgpt-codex-connector[bot]` P2 — 기본 부품 원본(`data-table.html`·`search-bar.html`) 일부만 실패 시 `useKit`이 부분 `kit`을 반환해 미리보기에 `다시 읽기` 버튼이 노출되지 않음 ([r4958090101](https://github.com/choise-hun/drawyourhtml/pull/65#discussion_r4958090101)) | **반영** | `Preview.tsx` `useAssembly`에서 `if (source.failed.length) return no(SOURCE_FAILED);`를 `!kit \|\| !combo`보다 먼저 검사하도록 수정, `templates-assembly.spec.js`에 `data-table.html` 실패 직후 미리보기 `다시 읽기` 노출 및 복구 단언 추가 후 `b707d00`에서 통과 |

- **최신 코드 head CI:** [Run 49991172370](https://github.com/choise-hun/drawyourhtml/actions/runs/49991172370) (`b707d00`, 체크 20개: `CI ok`·`Detect code changes`·`Test (Node 22)`·`E2E (Playwright)` 16개 통과, `Kotlin test` skip — 초기 shard 6 `home-tabs.spec.js:119` 일시적 Escape 포커스 실패는 로컬 3회 반복 통과 및 실패 잡 재실행으로 통과 확인).
- **적대적 리뷰:** 해당 없음 (PR #65 머지 후 `TPL-2` 관문에서 구현과 다른 모델로 수행 예정).

## 5. 명세와 달라진 점

- 오른쪽 출력 칸은 결과 보기 전용으로 두고, 복사·붙여넣기는 `AI 요청` 창에 두었다(명세 §2.2).
- `partial_fit` 보완 항목은 미리보기·파일에 넣지 않고 안내로만 표시한다.
- 주문·예약 목록의 `requires`에 `data-table`이 있어 `list` 슬롯을 `card-list`로 바꾸는 응답은 `REQUIRED_MISSING`으로 막히므로 부품 치환은 단위 테스트로만 확인했다(`TPL-2b`와 동일).
- 사이드바 하위 항목·출력 칸 파일 탭(`DESIGN.md` 등)은 `TPL-3` 범위라 넣지 않았다.
- 배치 spec을 구현 뒤에 작성해 변이 검사로 단언 실패를 보완했다.

## 6. 다음 step에 넘길 것

- **선행 조건:** PR [#65](https://github.com/choise-hun/drawyourhtml/pull/65) 사용자 머지 및 `main` 안전 동기화.
- **다음 작업:** **TPL-2 관문** (구현과 다른 회사 고성능 모델의 적대적 리뷰, `TPL-2a`~`2c` 전체 대상).
- **사용자 확인 대상:** `DEF-059`(`AI 구현 요청` 버튼 위치), "필수 UX 세트"를 `requires` 닫힘으로 해석한 점, 우측 출력 칸 역할과 `AI 요청` 창 유지, `partial_fit` 보완 항목 미반영.
