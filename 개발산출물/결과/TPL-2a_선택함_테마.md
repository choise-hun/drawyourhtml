# TPL-2a 결과 — 선택함·테마 4종·슬롯 계약

- **대상:** 브랜치 `step/TPL-2a`, 커밋 `07f5c21` (`feat` `3350c70` · `test` `e3e5197` · `docs` `07f5c21`), PR [#63](https://github.com/choise-hun/drawyourhtml/pull/63)
- **환경:** PC win, Windows, Node v22(CI 기준), Docker 미사용(프론트엔드·단위/E2E)
- **수행:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감, 2026-12-17

## 1. 바꾼 파일

| 경로 | 변경 | 줄 수 |
| --- | --- | --- |
| `frontend/src/templates/selection.ts` | 신규(선택·함께 필요함 closure·버전 고정·테마·`rev` 관리) | 125 |
| `frontend/src/templates/SelectionPanel.tsx` | 신규(선택함 본문·테마 라디오·미지원 경고·빼기) | 118 |
| `frontend/src/templates/Gallery.tsx` | 수정(카드 후보 체크·선택함 칩·본문 전환·상세 토글·`.tpl-sr` 공지) | 498 |
| `frontend/src/templates/catalog.ts` | 수정(테마 4종·슬롯·동작 참조 교차 검증) | 261 |
| `frontend/public/templates/catalog.json` | 수정(테마 4종 `preset`·화면 슬롯 `search`/`list` 추가) | 933 |
| `frontend/src/styles/templates.css` | 수정(선택함 본문·테마 라디오·후보 체크 32px·경고 스타일) | 773 |
| `test/templates-selection.test.js` | 신규(단위 9건: 테마·슬롯·선택함·함께 필요함·버전 고정) | 189 |
| `test/e2e/templates-selection.spec.js` | 신규(E2E 10건: V2 선택 수·복원·함께 필요함·테마·V7 로그아웃 폐기) | 246 |
| `test/e2e/layout/templates-selection.spec.js` | 신규(배치 6건: 1150/1280/1413 겹침·중앙선·32px·빈·긴 제목·경고) | 87 |
| `개발산출물/명세/화면계약_TPL_선택함.md` | 신규(선택함 화면 계약) | 65 |
| `개발산출물/명세/화면계약_TPL_템플릿_탐색.md` | 수정(후보 체크·선택함 칩·`.tpl-sr` 반영) | 59 |
| `개발산출물/진행_TPL.md` | 수정(§1 단계 표·§3-6 인계 및 마감 기록·§4 다음 지시) | 282+ |
| `개발산출물/인수인계_메모.md` | 수정(최신 상태·다음에 할 일) | 96 |

## 2. 확인 명령과 출력

### 4단계 주니어 타깃 재검증 (커밋 전)

```text
$ git diff --check
(출력 없음)

$ npx tsc --noEmit
(오류 0)

$ npm run build
✓ 267 modules transformed.
✓ built in 357ms

$ node --test test/design_rules.test.js test/guardrail_checklist.test.js test/templates-selection.test.js
ℹ tests 18
ℹ suites 0
ℹ pass 18
ℹ fail 0

$ PW_PORT=3213 npx playwright test templates- layout/templates workspace-nav home-tabs --reporter=list
  84 passed (26.0s)
```

### 시니어 선행 검증 (`진행_TPL.md` §3-6)

- 변이 3종(함께 필요함 가드 제거, 계정 교체 시 메모리 폐기 제거, 테마 변경 시 미지원 후보 자동 제거): 3종 모두 단위 또는 E2E 실패로 잡음 후 원상 복구.
- 로컬 dev 서버(5199, 테스트 모드 아님) 1150·1280 조작: 담기 → 선택함 → 테마 → 상세 → 뒤로, 콘솔 오류 0.

- **미실행:** 전체 회귀 미실행 — 중간 step 끝(`TPL-2c` 4단계)에서 일괄 실행 예정. 전체 `npm test`·`npm run test:e2e`, 배포 호스팅 `/templates/catalog.json` 응답, 같은 페이지에서 계정 A→B 직접 교체(가짜 인증이 `?code=` 재진입이라 로그아웃 경로만 검사), mac·Safari, 다크 모드(Q9), 다른 모델의 적대적 리뷰, 사용자의 선택함 화면 판정.

## 3. 스크린샷 검토·시안 대조 (화면 step)

- **자가 채점 금지:** 시안 대조와 화면 판정은 사용자 확인 대상.
- 시안 캡처: [TPL 확정 시안](../시안/TPL_시안.html) / 구현 캡처: 배치 E2E(`test/e2e/layout/templates-selection.spec.js`) 6건 1150·1280·1413 통과(별도 정적 시안 나란히 첨부는 생략).

### 3-1. 시안 대조표 (`다름`이 있고 사용자 미승인이면 Step 미완료)

| 요소 | 시안 | 구현 | 같음/다름·사유 |
| --- | --- | --- | --- |
| 카드 후보 체크 | 카드 위 체크 | 썸네일 오른쪽 위 32px `role="checkbox"` 별도 버튼 | 같음(카드 열기와 분리) |
| 선택함 화면 | 선택함 클릭 → 디자인 조립 3분할 | 본문 한 열(`View.bag`, 템플릿 기록 쌓임) | 다름 — 2b/2c 요청·프리뷰 미구현으로 한 열 배치(사용자 확인 대상) |
| 상세 후보 버튼 | `후보 적재됨 ✓` 칩 | 상태 토글 버튼(`후보 담기`/`후보에서 빼기`) | 다름 — 토글 동작 명시(사용자 확인 대상) |

### 3-2. 4폭 스크린샷 Q1~Q13

- 배치 E2E(`layout/templates-selection.spec.js`, 1150·1280·1413) 6건 통과(겹침·중앙선·32px·빈·긴 제목·경고). 390/768은 진입 안내 폭(사이드바·본문 안내). Q9 다크 모드 미실행.

### 3-3. 운영 확인

- 운영 미확인 (배포 전 PR 단계).

## 4. 리뷰·CI

| 지적(링크) | 판단(반영/미반영/이미 해소/범위 밖) | 근거·검증 |
| --- | --- | --- |
| `chatgpt-codex-connector[bot]` ([comment](https://github.com/choise-hun/drawyourhtml/pull/63#issuecomment-7794010797)) | 지적 0건 (`has_any_findings: false`) | `@07f5c21` 기준 자동 리뷰 완료, 미해결 스레드 0건 |

- **최신 head CI:** [Run 49967994097](https://github.com/choise-hun/drawyourhtml/actions/runs/49967994097) (`07f5c21`, 체크 20개: CI ok·Detect code changes·Test Node 22·E2E 16개 통과, Kotlin test skip)
- **적대적 리뷰:** 해당 없음 (중간 step 완료 및 TPL-2 관문에서 진행 예정)

## 5. 명세와 달라진 점

- 선택함은 시안의 `디자인 조립 3분할` 대신 본문 한 열(`View.bag`)로 두었다(요청·프리뷰·출력이 `TPL-2b`/`TPL-2c` 범위라 3분할이 비기 때문).
- 상세의 후보 버튼은 시안 `후보 적재됨 ✓` 칩 대신 토글 버튼으로 두었다.
- 배치 spec을 구현 뒤에 작성해 `spec 실패 확인 → 구현` 순서를 지키지 못했으나, 변이 3종으로 단언 실패를 확인했다.

## 6. 다음 step에 넘길 것

- **선행 조건:** PR [#63](https://github.com/choise-hun/drawyourhtml/pull/63) 사용자 머지 및 `main` 안전 동기화.
- **다음 작업 (`TPL-2b` 시니어 직접 구현):** `brief.ts`·`ChoiceDialog.tsx` — 기획·초안 요청(`dyh.brief/v1`) 복사와 응답 붙여넣기 검증(`validateChoice`, `selected`/`partial_fit`/`no_fit`, 오류 코드, `proposedAdditions`). 입력은 2a의 `Selection`(`picks`·`theme`·`rev`)이며 `rev` 변경 시 `STALE_REQUEST` 차단, 폭 선택·유효 조합 0개 차단 포함.
- **사용자 화면 판정 유지 항목:** `AI 구현 요청` 버튼 위치(`DEF-059`), 선택함 한 열 배치 및 상세 후보 토글 버튼.
