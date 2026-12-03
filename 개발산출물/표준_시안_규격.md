# 표준 시안 규격 `dyh-spec v1` — AI가 만드는 3종 시안 HTML

> **누가 쓰나:** drawyourhtml 사용자. AI에게 시안을 요청할 때 §6 "복사할 프롬프트"를 붙여 넣는다.
> **왜 필요한가:** 시안 HTML 하나에 **3종 후보(A·B·C)와 각 후보의 상태 화면(기본·모달·빈 상태 등)**을 담고, 설명 문구는 HTML 밖(AI 채팅 답변)으로 뺀다. 앱은 이 표시를 읽어 후보·상태를 전환하고, 후보별 수정본을 따로 저장하고, 버튼 동작을 미리보기로 확인하게 한다(F4 예정 — [상용 서비스 계획](../계획/상용_서비스_계획.md) §1).
> **근거 코드:** `frontend/src/import/sandbox.ts`(스크립트·`meta`·`template` 등 제거, `data-*` 속성은 유지), `frontend/src/import/read.ts`(리프 판정, 숨은 요소 건너뜀, 리프 2,000개 상한), `frontend/src/import/sandbox.ts` `withSandbox`(렌더 iframe 높이 = 문서 전체 높이), `frontend/src/import/spec.ts`(v1 구조 판정·프레임별 문서, F4-1). 판정 규칙이 바뀌면 이 문서도 같이 고친다.
> **이 문서의 범위:** 앱이 **받는** 시안 파일의 규격이다. 이 저장소 개발용 시안 양식(`.team_docs/templates/시안.html`, 명세 패널 포함)은 바꾸지 않는다.

## 1. 역할 나누기

| 어디에 | 무엇을 |
| --- | --- |
| **HTML 파일** | 순수 화면만. 후보 3개 × 상태 화면 + 앱이 읽을 `data-dyh-*` 속성 |
| **AI 채팅 답변** | 3종 방향 요약, 후보별 얻는 것/포기하는 것, 추천 이유, 유저 플로우("누르면 이렇게 이어져요"), 상태 화면 목록 |
| **앱(F4 예정)** | 후보·상태 전환 바, 후보별 수정본 저장, 편집/미리보기 전환, 버튼 동작(`goto`·`toast`) 실행, 비교 보기 |

HTML에 설명·라벨·명세 표를 넣지 않는 이유: 앱은 `body` 안의 보이는 글자·버튼을 모두 편집 객체(리프)로 뽑는다(`read.ts`). 설명이 섞이면 편집 대상이 아닌 객체가 캔버스에 쌓이고, 리프 상한(2,000개)을 먼저 써 버린다.

## 2. 파일 구조

```text
<body data-dyh-spec="1" data-dyh-width="1440">
  <section data-dyh-variant="A" data-dyh-label="…" data-dyh-recommended>   ← 후보
    <div data-dyh-state="default" data-dyh-state-label="기본 화면">…</div>  ← 상태 화면(프레임)
    <div data-dyh-state="delete-modal" data-dyh-state-label="삭제 확인" data-dyh-kind="overlay" data-dyh-base="default">…</div>
  </section>
  <section data-dyh-variant="B" …>…</section>
  <section data-dyh-variant="C" …>…</section>
</body>
```

- 모든 프레임은 **보이는 상태로 위에서 아래로 쌓는다.** `<template>`·`hidden`·`display:none`으로 숨기지 않는다.
  - 이유 1: 격리 렌더가 `<template>`와 `<meta>`를 통째로 지운다(`sandbox.ts`). 숨긴 요소는 리프 판정에서 건너뛴다(`read.ts`).
  - 이유 2: 그대로 쌓아 두면 **지금 앱**에서도 3안이 세로로 이어진 한 장으로 열리고, **브라우저**로 열어도 3안을 한눈에 비교할 수 있다. F4 앱은 프레임을 하나씩 따로 렌더해 나눈다.
- 규격 정보는 `<meta>`가 아니라 `<body>` 속성에 둔다(`meta`는 지워지고, `data-*` 속성은 남는다).

### 2.1 속성

| 속성 | 둘 곳 | 값 | 필수 | 뜻 |
| --- | --- | --- | --- | --- |
| `data-dyh-spec` | `body` | `1` | 예 | 규격 버전. 없으면 앱은 일반 HTML 한 장으로 읽는다. 있는데 `1`이 아니면 가져오기를 반려한다 |
| `data-dyh-width` | `body` | 정수(px) **320~1920**, 예 `1440`·`390`. 공백·소수·단위(`px`) 없이 | 예 | 프레임 폭. 앱이 렌더 폭으로 쓰고, 렌더된 상태 `div` 폭이 이 값과 다르면 반려한다 |
| `data-dyh-variant` | `body`의 **직접 자식** `section` | `A`·`B`·`C` | 예 | 후보 ID. 정확히 3개, 이 순서 |
| `data-dyh-label` | 후보 `section` | 짧은 이름(예 `A · 카드형`). 공백만이면 안 됨 | 예 | 전환 바에 보일 이름(화면에는 그리지 않는다) |
| `data-dyh-recommended` | 후보 `section` | 값 없음 | 예(1개만) | 추천 후보. 3개 중 정확히 하나 |
| `data-dyh-state` | 후보 `section`의 **직접 자식** `div` | 영문 소문자·숫자·`-` | 예 | 상태 ID. 후보마다 `default` 필수, 후보 안에서 겹치지 않음 |
| `data-dyh-state-label` | 상태 `div` | 짧은 이름(예 `삭제 확인`). 공백만이면 안 됨 | 예 | 상태 바에 보일 이름 |
| `data-dyh-kind` | 상태 `div` | `screen`(기본) · `overlay` | 아니오 | `overlay`면 모달·시트·토스트처럼 다른 화면 위에 뜨는 층 |
| `data-dyh-base` | `overlay` 상태 `div` | 같은 후보의 상태 ID(자기 자신·순환 금지) | overlay면 예 | 앱이 이 상태 화면을 편집 불가 배경으로 깔고 그 위에 overlay를 편집하게 한다. base도 overlay면 아래에서 위로 쌓는다 |
| `data-dyh-goto` | `button`·`a`만 | 같은 후보의 상태 ID | 아니오 | 미리보기에서 누르면 그 상태로 이동. 없는 ID면 이동만 무시(경고). 다른 요소에 붙이면 무시(경고). 동작 속성이 있는 `a`는 배경·테두리가 없어도 버튼으로 뽑는다 |
| `data-dyh-toast` | `button`·`a`만 | 짧은 문구(바깥 공백 제거, 일반 텍스트) | 아니오 | 미리보기에서 누르면 앱이 토스트를 띄움. 공백뿐이면 무시 |

- 상태 수: 후보당 `default` 포함 **1~4개**, 파일 전체 **3~12 프레임**. 후보마다 상태 구성이 달라도 된다.
- `body`의 직접 자식은 후보 `section` 3개와 `<style>`·공백·주석만, 후보 `section`의 직접 자식은 상태 `div`와 `<style>`·공백·주석만 둔다. 그 밖의 보이는 요소·글자나 숨긴(`hidden`·`display:none`·크기 0) 상태 화면이 있으면 가져오기를 반려한다(F4 앱).
- 리프 상한 2,000개는 F4 앱에서 **프레임마다** 적용된다. 지금 앱은 파일 전체에 적용되므로, 3안 합계가 크면 일부가 배경으로 남는다.

### 2.2 프레임 배치 규칙

1. 상태 `div`는 `position:relative; width:<data-dyh-width>px; min-height:<높이>px; overflow:hidden;`으로 둔다. 같은 후보의 overlay는 `data-dyh-base` 화면과 같은 높이로 한다. 높이가 다르면 F4 앱은 overlay를 base의 렌더 높이로 맞춰 렌더하고 경고한다(base 높이 밖 내용은 잘린다).
2. 프레임 사이 간격은 `body`의 `display:flex; flex-direction:column; gap:48px;`로만 준다. 프레임 밖에 제목·구분선 같은 요소를 넣지 않는다.
3. **`position:fixed`·`position:sticky`와 `vh` 단위를 쓰지 않는다.** 렌더 iframe 높이는 문서 전체 높이라서(`withSandbox`) `100vh`가 쌓인 전체 길이가 되고, `fixed` 요소는 모든 프레임을 덮는다. 모달 배경은 overlay 프레임 안에서 `position:absolute; inset:0`으로 그린다.
4. overlay 프레임에는 뒤 화면을 다시 그리지 않는다. 반투명 배경막 + 모달만 둔다(뒤 화면은 앱이 `data-dyh-base`로 깐다).
5. CSS 선택자는 후보끼리 섞이지 않게 `[data-dyh-variant="A"] .card`처럼 범위를 걸거나 후보별 클래스 접두어(`a-`, `b-`, `c-`)를 쓴다.

### 2.3 편집 가능한 구조 (파츠 규칙과 같음)

[파츠 생성 프롬프트](파츠_생성_프롬프트.md) §1의 규칙 1·3~11을 그대로 따른다. 요약:

- `<script>`·외부 URL(CSS·폰트·이미지) 금지, 스타일은 `<style>` 한 곳.
- 배경·테두리·곡률·그림자는 **글자를 직접 담은 요소**에 준다. 글자 없는 바탕 상자는 인라인 `<svg>`로 그린다.
- 버튼은 `<button>`, 입력칸은 `<input>`·`<textarea>`·`<select>`. 링크 모양 버튼은 배경이나 테두리가 있는 `<a>`.
- 한 글자 요소 안에서 부분 서식을 바꾸지 않는다. `transform`(회전·기울기·scale)과 `opacity:0`·`visibility:hidden` 요소는 쓰지 않는다.
- 아이콘은 인라인 `<svg>`, 이모지 금지. 글꼴 `"Noto Sans KR", system-ui, sans-serif`. 색은 `#RRGGBB` 또는 `rgba()`.

## 3. 예시

```html
<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<style>
  body { margin:0; padding:48px; display:flex; flex-direction:column; gap:48px; background:#F2F2F0;
         font-family:"Noto Sans KR", system-ui, sans-serif; }
  [data-dyh-state] { position:relative; width:390px; min-height:844px; overflow:hidden; background:#FFFFFF; }
  [data-dyh-kind="overlay"] { background:transparent; }
  .backdrop { position:absolute; inset:0; background:rgba(0,0,0,0.4); }
  .a-modal { position:absolute; left:24px; right:24px; top:300px; }
  /* … 후보별 스타일 … */
</style>
</head>
<body data-dyh-spec="1" data-dyh-width="390">
  <section data-dyh-variant="A" data-dyh-label="A · 카드형" data-dyh-recommended>
    <div data-dyh-state="default" data-dyh-state-label="기본 화면">
      <h1 class="a-title">내 메모</h1>
      <button class="a-del" data-dyh-goto="delete-modal">삭제</button>
      <button class="a-save" data-dyh-toast="저장했어요">저장</button>
    </div>
    <div data-dyh-state="delete-modal" data-dyh-state-label="삭제 확인" data-dyh-kind="overlay" data-dyh-base="default">
      <div class="backdrop"></div>
      <div class="a-modal">
        <svg width="342" height="180"><rect width="342" height="180" rx="18" fill="#FFFFFF"/></svg>
        <h2 class="a-modal-title">이 메모를 삭제할까요?</h2>
        <button class="a-cancel" data-dyh-goto="default">취소</button>
        <button class="a-confirm" data-dyh-goto="default" data-dyh-toast="삭제했어요">삭제</button>
      </div>
    </div>
    <div data-dyh-state="empty" data-dyh-state-label="빈 상태">…</div>
  </section>
  <section data-dyh-variant="B" data-dyh-label="B · 목록형">
    <div data-dyh-state="default" data-dyh-state-label="기본 화면">…</div>
  </section>
  <section data-dyh-variant="C" data-dyh-label="C · 타일형">
    <div data-dyh-state="default" data-dyh-state-label="기본 화면">…</div>
  </section>
</body>
</html>
```

## 4. 호환

| 열어 보는 곳 | 결과 |
| --- | --- |
| 브라우저 | 12개 이하 프레임이 세로로 쌓여 보인다(비교용). 버튼 동작은 없다 |
| 지금 앱(F3까지) | 쌓인 한 장으로 가져온다. `data-dyh-*`는 무시되고 편집은 정상 |
| F4 앱 | `data-dyh-spec="1"`이면 프레임별로 나눠 후보·상태 전환, 없으면 기존처럼 한 장 |
| 규격 없는 일반 HTML | 모든 버전에서 기존과 같이 한 장 |

## 5. AI 채팅 답변 형식 (HTML 밖)

HTML 코드 블록 **앞에** 아래만 짧게 쓴다.

```text
A · <이름> (추천) — 방향 한 줄 / 얻는 것 / 포기하는 것
B · <이름> — 방향 한 줄 / 얻는 것 / 포기하는 것
C · <이름> — 방향 한 줄 / 얻는 것 / 포기하는 것
추천 이유: 한두 줄
유저 플로우: 후보별 "삭제 → 삭제 확인 → 취소/삭제 → 기본 화면(토스트)"처럼 goto 연결 순서
상태 화면: A(기본·삭제 확인·빈 상태) / B(기본) / C(기본)
```

## 6. 복사할 프롬프트

```text
drawyourhtml 표준 시안 규격 dyh-spec v1로 시안 HTML을 만들어 줘.
[만들 화면]: (예: 메모 목록 화면, 모바일 390px)
[꼭 넣을 상태]: (예: 삭제 확인 모달, 빈 상태 — 없으면 AI가 필요한 것만)

답변 형식:
- 먼저 짧게: 후보 A·B·C 각각 방향 한 줄·얻는 것·포기하는 것, 추천 후보와 이유, 후보별 유저 플로우, 상태 화면 목록.
- 그다음 HTML 코드 하나. 설명·제목·라벨·명세 표는 HTML 안에 넣지 마. HTML에는 실제 화면만 둔다.

HTML 구조 규칙:
1. <body data-dyh-spec="1" data-dyh-width="<폭>">. body는 display:flex; flex-direction:column; gap:48px; padding:48px.
2. 후보 3개 = <section data-dyh-variant="A|B|C" data-dyh-label="A · 이름">, 이 순서. 추천 하나에만 data-dyh-recommended.
3. 후보 안의 상태 화면 = <div data-dyh-state="id" data-dyh-state-label="이름">. 후보마다 default 필수, 후보당 최대 4개.
   상태 div는 position:relative; width:<폭>px; min-height:<높이>px; overflow:hidden.
4. 모달·시트는 data-dyh-kind="overlay" data-dyh-base="<뒤 화면 상태 id>"인 별도 상태 div로 만든다.
   그 안에는 뒤 화면을 다시 그리지 말고 position:absolute; inset:0 반투명 배경막 + 모달만 둔다.
5. 모든 상태 div는 보이게 세로로 쌓는다. <template>, hidden, display:none으로 숨기지 마. <meta>로 정보를 넣지 마.
6. 버튼 동작은 속성으로만: data-dyh-goto="<같은 후보의 상태 id>", data-dyh-toast="<문구>". 스크립트는 쓰지 마.
7. position:fixed, position:sticky, vh 단위 금지.
8. CSS는 후보끼리 섞이지 않게 [data-dyh-variant="A"] 범위나 a-/b-/c- 접두어를 쓴다.
9. 외부 CSS·폰트·이미지 URL 금지, 스타일은 <style> 한 곳.
10. 배경·테두리·곡률·그림자는 글자를 직접 담은 요소에 준다. 글자 없는 바탕 상자는 인라인 <svg>로 그린다.
11. 버튼은 <button>, 입력칸은 <input>/<textarea>/<select>. 한 글자 요소 안에서 부분 서식을 바꾸지 마.
12. transform, opacity:0, visibility:hidden 금지. 아이콘은 인라인 <svg>, 이모지 금지.
13. 글꼴 "Noto Sans KR", system-ui, sans-serif. 색은 #RRGGBB 또는 rgba().
```

## 7. 결과 확인 (가져오기 전에 사용자가 볼 것)

| 확인 | 왜 |
| --- | --- |
| `body`에 `data-dyh-spec="1"`·`data-dyh-width`(320~1920 정수, 단위 없이)가 있다 | 없으면 앱이 일반 HTML 한 장으로 읽는다. 폭이 범위 밖이면 반려 |
| `body` 바로 아래 `section[data-dyh-variant]`가 A·B·C 순서로 3개, `data-dyh-recommended`가 하나, 이름(`data-dyh-label`·`data-dyh-state-label`)이 비어 있지 않다 | 전환 바·추천 표시 근거. 어기면 반려 |
| 후보마다 `data-dyh-state="default"`가 있다 | 후보를 열 때 처음 보일 화면 |
| `goto` 값이 같은 후보 안의 상태 ID이고, `goto`·`toast`가 `button`·`a`에만 있다 | 없는 ID·다른 요소의 속성은 무시된다(경고) |
| 후보·상태 `div` 밖에 보이는 요소가 없고, overlay 높이가 base와 같다 | 밖의 요소는 반려, 높이 차이는 base 높이로 맞추고 경고 |
| `<template>`·`<script>`·`http` URL·`position:fixed`·`vh`가 없다 | 지워지거나 렌더가 어긋난다 |
| 화면 밖 설명 문구가 없다 | 편집 대상이 아닌 리프가 생긴다 |

## 8. 버전 규칙

- 속성을 **추가**만 하면 `v1`을 유지한다(앱은 모르는 `data-dyh-*`를 무시한다).
- 기존 속성의 뜻·필수 여부가 바뀌면 `data-dyh-spec="2"`로 올리고 앱은 두 버전을 함께 읽는다.
