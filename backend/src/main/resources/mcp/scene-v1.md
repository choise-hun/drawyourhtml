## 5. 데이터 계약 — 내보내기 JSON `drawyourhtml.scene/v1`

**메뉴얼 항목**이다(필드 이름·의미 변경은 사용자 승인 후 `v2`로 올린다). 좌표 단위는 **아트보드 CSS px, 원점은 아트보드 왼쪽 위**. PNG 픽셀 좌표 = 값 × `image.pixelRatio`.

```json
{
  "schema": "drawyourhtml.scene/v1",
  "exportedAt": "2026-12-02T15:30:00+09:00",
  "coordinateSystem": "css-px, origin=artboard top-left, png-px = value * image.pixelRatio",
  "source": { "fileName": "WP_시안.html", "viewportWidth": 1440, "pageHeight": 5230, "sha256": "…" },
  "artboard": { "width": 1440, "height": 5230, "background": "#ECEEF0" },
  "image": { "fileName": "WP_시안_edit_20261202-1530.png", "pixelRatio": 2 },
  "nodes": [
    {
      "id": "n12",
      "kind": "button",
      "name": "button · 담기",
      "origin": "imported",
      "source": { "tag": "button", "selector": "main > section:nth-of-type(2) > button.primary", "text": "담기",
                  "bbox": { "x": 120, "y": 640, "w": 96, "h": 40 } },
      "bbox": { "x": 140, "y": 640, "w": 120, "h": 40, "rotation": 0 },
      "z": 7,
      "style": { "fill": "#1D1D1F", "stroke": null, "strokeWidth": 0, "radius": 9999, "opacity": 1, "shadow": null },
      "text": { "content": "담기", "fontFamily": "Noto Sans KR", "fontSize": 15, "fontWeight": 500,
                "color": "#F1F4F7", "align": "center", "lineHeight": 1.4, "letterSpacing": 0 },
      "children": [],
      "change": { "status": "modified", "fields": ["bbox.x", "bbox.w"], "before": { "bbox": { "x": 120, "w": 96 } } }
    }
  ],
  "removed": [ { "id": "n31", "kind": "text", "source": { "tag": "p", "selector": "…", "text": "삭제한 문장" } } ],
  "warnings": [ "스크립트 1개는 실행하지 않았어요", "부분 서식 3곳을 문단 서식으로 합쳤어요" ]
}
```

| 필드 | 규칙 |
| --- | --- |
| `kind` | `text` · `box` · `button` · `input` · `image` · `mask` · `group`(가져온 "배경 있는 글자" 리프 — F3 사용자 그룹과 무관). 배경 이미지는 `nodes`에 넣지 않는다. 글래스는 `kind`가 아니라 `style.glass`로 표현한다(F3, 가져온 상자를 유리로 바꿔도 `kind`·출처·변경 추적 유지) |
| `groupId` (F3) | 노드별 `string \| null`. 사용자 그룹에 속하면 그룹 id |
| `groups` (F3) | 최상위 `[{ id, name, bbox }]`. 그룹이 없으면 `[]` |
| `style.glass` (F3) | 있을 때만 `{ blur, tint, tintOpacity, highlight }`(px·`#RRGGBB`·0–1). 없으면 키 자체를 두지 않는다(`null`로 채우면 변경 판정이 오판) |
| `origin` | `imported`(가져오기) · `drawn`(앱에서 그림: 마스킹 등) · (F2) `library` |
| `source` | `origin=imported`일 때만 객체, 나머지는 `null` |
| `text` | 글자가 없는 객체는 `null`. 그룹은 대표 글자 하나를 올리고 전체는 `children`에 |
| `style.*` 색 | `#RRGGBB` 또는 투명도가 있으면 `rgba(r,g,b,a)` 문자열 |
| `change` | `added`는 `fields`·`before` 없음. 숫자 비교 허용 오차 0.5px |
| 정렬 | `nodes`는 `z` 오름차순(뒤 → 앞) |
| `frame` (F4-3, 표준 시안만) | `{ variantId: 'A'\|'B'\|'C', stateId, kind: 'screen'\|'overlay', baseStateId: string\|null }`. 오버레이 PNG는 base 합성, `nodes`는 오버레이 범위. 일반 HTML·이관 작업은 키 생략. 사용자 승인 2026-12-03(R13) |

