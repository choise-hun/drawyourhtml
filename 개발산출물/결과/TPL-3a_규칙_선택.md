# TPL-3a 결과 — AI 규칙 선택·충돌 판정

- **대상:** 브랜치 `step/TPL-3a`, 커밋 `6e7c734` (`feat` `dcda0b0` · `test` `bcc10a8` · `docs` `fc8d60a` · `fix` `6e7c734` + 마감 `docs`), PR [#67](https://github.com/choise-hun/drawyourhtml/pull/67)
- **환경:** PC win, Windows, Node v26.8.1(로컬) / v22(CI 기준), Docker 미사용(프론트엔드·단위/E2E)
- **수행:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감, 2026-12-17

## 1. 바꾼 파일

| 경로 | 변경 | 줄 수 |
| --- | --- | --- |
| `frontend/src/templates/rules.ts` | 신규(규칙 카탈로그 파싱·`resolveRules`·`planBundle`·충돌 판정·트랙 분리) | 244 |
| `frontend/src/templates/RulesPanel.tsx` | 신규(AI 규칙 3분할 화면·빠른 시작 3종·모델/팩/단계·고치기·잠긴 규칙·테마 선택) | 240 |
| `frontend/public/templates/catalog.json` | 수정(규칙 29개 `kind: rule` 추가: base 8·design 6·model 4·pack 11) | 1646 |
| `frontend/src/templates/catalog.ts` | 수정(규칙 항목 검증·손상 항목 제외·`CatalogRule` 타입) | 288 |
| `frontend/src/templates/Gallery.tsx` | 수정(조립 안 이동 `디자인 조립`/`AI 규칙`·`GalleryMemory.rules`·테마/후보 `rev` 연동) | 543 |
| `frontend/src/templates/brief.ts` | 수정(`FIXED_RULES` 유지 사유 주석 갱신) | 542 |
| `frontend/src/styles/templates.css` | 수정(AI 규칙 3분할·빠른 시작·고치기·잠긴 규칙·오른쪽 칸 스타일) | 1215 |
| `test/templates-rules.test.js` | 신규(단위 13건: 카탈로그 규칙·모델 15조합·잠긴 규칙·본문 검증·단계 충돌·트랙·번들) | 219 |
| `test/e2e/templates-rules.spec.js` | 신규(E2E 9건: V10 모델/팩/잠긴 규칙/고치기/충돌/번들/디자인 규격·조립 이동·V7 로그아웃 폐기) | 205 |
| `test/e2e/layout/templates-rules.spec.js` | 신규(배치 3건: 1150·1280·1413 3분할·오른쪽 칸·출력 보기) | 63 |
| `개발산출물/명세/화면계약_TPL_AI규칙.md` | 신규(AI 규칙 화면 계약·상호작용·판정 코드·기본값) | 75 |
| `개발산출물/명세/화면계약_TPL_선택함.md` | 수정(조립 안 `디자인 조립`/`AI 규칙` 이동 반영) | 106 |
| `개발산출물/명세/TPL_템플릿_AI_통합_구현명세.md` | 수정(§5.1 링크 반영) | 262 |
| `개발산출물/진행_TPL.md` | 수정(§1 단계 표·§3-10 인계 및 마감 기록·§4 다음 지시) | 455+ |
| `개발산출물/인수인계_메모.md` | 수정(최신 상태·다음에 할 일) | 101 |

## 2. 확인 명령과 출력

### 4단계 주니어 타깃 재검증 (리뷰 지적 반영 `6e7c734` 기준)

```text
$ git diff --check
(출력 없음)

$ node --test test/templates-*.test.js
ℹ tests 46
ℹ suites 0
ℹ pass 46
ℹ fail 0

$ npm run build
> tsc --noEmit && vite build frontend
✓ 274 modules transformed.
✓ built in 280ms

$ PW_PORT=3317 npx playwright test templates-rules layout/templates-rules
  12 passed (7.6s)
```

### 시니어 선행 검증 (`진행_TPL.md` §3-10)

- `node --test test/*.test.js`: 105 통과(기존 92 + 신규 13).
- `PW_PORT=3315 npx playwright test templates- layout/templates workspace-nav home-tabs`: 120 통과(신규 E2E 9·배치 3 포함).
- 변이 14종(잠금 2·카탈로그 잠금·Local 상한 전파·고정 누락·0단계·단계 의존·본문·트랙 분리·정렬 순서·번들 편집 유지·모델 대상·번들 취소·세 칸 제목 줄): 전부 실패로 잡음 후 원상 복구.
- 로컬 dev 서버(테스트 모드 아님, 1280) 직접 조작: 키보드 선택 → 번들 적용 → 단계 충돌 → 해소 → 테마 변경 → 최근 항목 왕복, 콘솔 오류 0.
- **미실행:** 전체 E2E 회귀(최소 step으로 중간 step 끝 `TPL-3c` 4단계에서 일괄 실행 예정), 계정 A→B 직접 교체(로그아웃 경로만 확인), 앱 다크 모드(Q9), mac·Safari, 다른 모델의 적대적 리뷰, 사용자 화면 판정, V12 실제 외부 AI 왕복.

## 3. 스크린샷 검토·시안 대조 (화면 step)

- **자가 채점 금지:** 시안 대조와 화면 판정은 사용자 확인 대상.
- 시안 캡처: [TPL 확정 시안](../시안/TPL_시안.html) / 구현 캡처: 배치 E2E(`test/e2e/layout/templates-rules.spec.js`) 3건 1150·1280·1413 통과.

### 3-1. 시안 대조표

| 요소 | 시안 | 구현 | 같음/다름·사유 |
| --- | --- | --- | --- |
| 조립 안 이동 | 본문 위 `디자인 조립`·`AI 규칙` 버튼(정할 것 3 후보 A) | 같음(`통합 내보내기`는 `TPL-3c`에서 추가) | 같음(명세 §2.1 글의 사이드바 하위 항목과 다름 — 사용자 확인 대상) |
| AI 규칙 3분할 | 왼쪽(빠른 시작·모델·범위·단계) / 가운데(팩·잠긴 규칙) / 오른쪽(확인할 점·모델별 적용 규칙) | 같음(1279px 이하는 `출력 보기`로 전환) | 같음(본문·토큰·복사는 `TPL-3b` 범위) |

### 3-2. 4폭 스크린샷 Q1~Q13

- 배치 E2E(`layout/templates-rules.spec.js`, 1150·1280·1413) 3건 통과(3분할·오른쪽 칸·출력 보기). 390/768은 기존 진입 안내 폭. Q9 다크 모드 미실행.
- 명세 §5.1의 `G10`은 저장소 규격(`G0~G9`)에 정의가 없어 번호 대신 검사 내용으로 검증했다.

### 3-3. 운영 확인

- 운영 미확인 (배포 전 PR 단계).

## 4. 리뷰·CI

| 지적(링크) | 판단(반영/미반영/이미 해소/범위 밖) | 근거·검증 |
| --- | --- | --- |
| `chatgpt-codex-connector[bot]` P2 — 모델별 적용 팩 기준 단계 의존·충돌 판정 ([r4958981720](https://github.com/choise-hun/drawyourhtml/pull/67#discussion_r4958981720)) | **반영** | `rules.ts` `applies(m, id)`로 선택 모델별 적용 팩 기준 `STAGE_CONFLICT`·`STAGE_PACK_MISSING` 판정으로 수정, `test/templates-rules.test.js` 회귀 테스트 추가 후 `6e7c734`에서 단위(46/46)·빌드·E2E(12/12) 통과 및 스레드 `outdated` 해소 |

- **최신 코드 head CI:** [Run 50006078896](https://github.com/choise-hun/drawyourhtml/actions/runs/50006078896) (`6e7c734`, 체크 20개: CI ok·Detect code changes·Test Node 22·E2E 16개 통과, Kotlin test skip)
- **적대적 리뷰:** 해당 없음 (`TPL-3c` 완료 후 TPL-3 관문에서 진행 예정)

## 5. 명세와 달라진 점

- 조립 안 이동을 시안(정할 것 3 후보 A)대로 본문 위 `디자인 조립`·`AI 규칙` 두 버튼으로 두었다(명세 §2.1 글은 사이드바 하위 항목으로 기재되어 있어 사용자 확인 대상).
- 명세 §5.1의 `G10`은 정의가 없어(`G0~G9`까지만 존재) 번호 대신 검사 내용을 적었다.
- 파일 본문·토큰·복사·`짧게 쓰기` 실제 효과·단계 멘트·설정 저장은 `TPL-3b`, `통합 내보내기`·사용자 규칙·ZIP은 `TPL-3c` 범위다.

## 6. 다음 step에 넘길 것

- **선행 조건:** PR [#67](https://github.com/choise-hun/drawyourhtml/pull/67) 사용자 머지 및 `main` 안전 동기화.
- **다음 작업 (`TPL-3b` 시니어 직접 구현):** 파일별 컴파일·단계 멘트·토큰·압축·복사·설정 저장과 복원(명세 §5.2, V10 나머지·V11). `resolveRules`의 `RuleFile.limit`를 컴파일할 때 반드시 함께 출력해야 한다.
- **사용자 확인 유지 항목:** `AI 규칙` 진입 위치(본문 위 버튼 vs 사이드바), `G10` 미정의 처리, 번들 3종의 디자인 규격·테마 미선택 시 안내, V12 실제 외부 AI 왕복, `DEF-059`, `AI 요청` 창 형태, "필수 UX 세트" 해석.
