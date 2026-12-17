# TPL-3b 결과 — 파일별 컴파일·단계 멘트·토큰·설정 저장과 복원

- **대상:** 브랜치 `step/TPL-3b`(기준 `2146863`), 커밋 `bebc054`(feat)·`f861645`(test)·docs 커밋, PR [#68](https://github.com/choise-hun/drawyourhtml/pull/68)
- **환경:** PC win, Windows, Node v26.8.1(로컬) / v22(CI), Docker 미사용(프론트엔드·단위·E2E)
- **수행:** 시니어 직접 구현 + 주니어(Gemini) 4단계 마감, 2026-12-17

## 1. 바꾼 파일

| 경로 | 변경 | 줄 수 |
| --- | --- | --- |
| `frontend/src/templates/compile.ts` | 신규(`compileAll`·토큰 추정·단계 멘트·`DESIGN.md`) | 157 |
| `frontend/src/templates/config.ts` | 신규(`builder-config.json` 쓰기·`readConfig` 전수 검증) | 200 |
| `frontend/src/templates/RulesPanel.tsx` | 파일 탭·복사·토큰·설정 영역 | +231(순변경) |
| `frontend/src/templates/rules.ts` | `Line.group` 추가 | 8 |
| `frontend/src/templates/Gallery.tsx` | `catalogVersion` 전달 | 2 |
| `frontend/src/styles/templates.css` | 출력 탭·설정 영역 스타일 | +84 |
| `test/templates-compile.test.js` | 신규 단위 10건 | 194 |
| `test/templates-config.test.js` | 신규 단위 9건 | 198 |
| `test/templates-rules.test.js` | `Line.group` 반영 1줄 | 2 |
| `test/e2e/templates-output.spec.js` | 신규 E2E(V10 탭·복사 본문 일치, V11 설정) | 373 |
| `test/e2e/templates-rules.spec.js`·`layout/templates-rules.spec.js` | 파일이 탭으로 바뀐 것에 맞춤(단언 약화 없음) | 25·25 |
| `개발산출물/명세/화면계약_TPL_AI규칙.md`·`화면계약_TPL_선택함.md`·`진행_TPL.md`·`인수인계_메모.md` | 문서 | — |

## 2. 확인 명령과 출력

```text
$ git diff --check
(출력 없음, CRLF→LF 안내만)

$ node --test test/templates-*.test.js
ℹ tests 65 / ℹ pass 65 / ℹ fail 0

$ npm run build
✓ built in 265ms (기존 500kB 청크 경고만)

$ PW_PORT=3341 npx playwright test templates-output templates-rules layout/templates-rules
22 passed (10.8s)
```

- 미실행: 전체 회귀(`TPL-3c` 4단계에서 일괄), 390·768 화면, 다크 모드, mac·Safari, 실제 외부 AI 왕복(V12), 다른 모델의 적대적 리뷰, 사용자 화면 판정.
- 시니어 변이 12종은 진행 파일 §3-11에 기록(이번 단계에서 재실행하지 않음).

## 3. 스크린샷 검토·시안 대조

- 이번 4단계에서 스크린샷 판정은 하지 않았다. 구현자 자체 점검은 진행 파일 §3-11, 최종 화면 판정은 사용자 몫이다.

## 4. 리뷰·CI

| 지적(링크) | 판단 | 근거·검증 |
| --- | --- | --- |
| Codex 자동 리뷰 [코멘트](https://github.com/choise-hun/drawyourhtml/pull/68#issuecomment-7802325005) | 범위 밖(리뷰 미수행) | Codex 사용 한도 초과 안내만 있고 지적 본문 0건. 미해결 스레드 없음. 자동 리뷰는 미수행으로 기록 |

- 최신 head `ac9f70e` CI: 체크 20개 대기 0·실패 0 통과(`pr-wait.sh 68`, 이 기록 커밋 push 후 재확인 예정)

## 5. 명세와 달라진 점

- 설정의 `selection`은 항상 `null`(`null`이 아니면 읽기 거부), `custom`은 항상 빈 목록(3c).
- 디자인 조립 출력 칸의 `DESIGN.md` 탭은 `TPL-3c`로 미뤘다(화면계약 선택함 머리글이 3b라고 한 것을 변경).
- `Local 토큰 예산` 입력·`설정 파일`(접힘) 영역은 명세·시안에 위치가 없어 정한 배치다(사용자 확인 대상).

## 6. 다음 step에 넘길 것

- `TPL-3c`(사용자 규칙·프리셋 편집·ZIP·통합 내보내기, TPL-3 끝 전체 회귀).
- 시작 전 사용자 결정: 설정 `selection`(AI 조합) 저장·복원 여부, 출력 칸 `DESIGN.md` 탭 위치.
