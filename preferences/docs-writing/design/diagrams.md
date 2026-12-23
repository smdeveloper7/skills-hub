# 구조 · 흐름 도식

구조도와 흐름도를 SVG로 그리는 규칙이다. 헬퍼와 클래스는 모두 `../template.html`에 있다.

## 1. 뼈대

- HTML에는 빈 svg만 둔다: `<svg id="dg" class="dgx" viewBox="0 0 1280 450" role="img" aria-label="…">`. 도형은 JS가 그린다
- svg는 `.card.diagram` 안에 넣고, 범례 `.dg-legend`는 svg 바로 아래, 같은 카드 안에 둔다
- viewBox는 고정한다. 폭은 `width: 100%`로 줄어든다. 768px 이하에서는 `.dgx { min-width: 900px }`이고 카드 안에서만 옆으로 스크롤된다
- 상자 설명은 `DG_INFO` 같은 객체 하나에 두고, 상자를 누르면 도식 아래 `p.hint`(aria-live="polite")에 보여 준다
- svg의 aria-label에는 도식 전체를 한 문장으로 적는다. 예: "입력 세 개, 처리 네 단계, 활용 세 곳"

## 2. 그리는 순서 (층)

1. 영역 바탕 (`--dg-zone` 둥근 사각형)
2. 열 머리말 `head()`
3. 선 층 `L`: 선과 화살촉은 모두 여기에 그린다
4. 상자: svg에 나중에 붙여서 선 끝을 덮는다
5. 선 옆 글자

```js
var L = sv('g', {}, svg);   // 선은 상자보다 먼저 (상자가 위에 덮는다)
```

## 3. 헬퍼

| 헬퍼 | 하는 일 |
|---|---|
| `sv(tag, attrs, parent, text)` | SVG 요소 하나 만들기 |
| `txt(g, x, y, anchor, cls, str, extra)` | 글자. `extra`로 `fill` 등을 덧붙인다 |
| `head(svg, x, title, sub)` | 열 머리말. x는 열 가운데, `hd`는 y 34, `hs`는 y 53 |
| `box(svg, k, x, y, w, h, title, sub, onPick)` | 가운데 정렬 상자. `gb`는 y+h/2-3, `sb`는 y+h/2+15. g를 돌려준다 |
| `frame(g, x, y, w, h)` | 상자 테두리(rx 10)와 누르는 영역 `rect.hit` |
| `hook(g, k, label, onPick)` | g를 누를 수 있는 `.node`로 만든다. 클릭·Enter·Space |
| `icon(g, name, cx, cy)` | 44px 선 아이콘, 가운데 (cx, cy) |
| `elbow(x1, y1, mx, x2, y2)` | 직각 경로 d. x = mx에서 세로로 꺾고 모서리는 둥글다 (r ≤ 12) |
| `line(g, d, x, y, dir, cls)` | 경로와 화살촉을 함께 그린다 |
| `arrowHead(g, x, y, dir, cls)` | 끝이 (x, y)인 화살촉. dir은 `r` `l` `u` `d` |

- 아이콘 이름(`ICON`): doc, db, code, ask, warn, layers, pulse, agent, graph, chip, check, pc, sensor, wrench
- 이 목록에 없는 모양은 새로 그리지 말고 가까운 아이콘을 고른다

## 4. 열 · 영역 · 상자

- 왼쪽 → 오른쪽으로 단계가 나아간다. 열마다 `head()`로 머리말을 단다
- 표준 용어가 영어이면 열 머리말은 한글 제목 + 영문 부제, 상자는 영문 제목(`gb`) + 한글 부제(`sb`)로 쓴다. 예: 머리말 "공통 기반 / Shared Foundation", 상자 "Data Contract / 데이터 계약"
- 영역 바탕은 묶어서 봐야 할 열에만 둔다. 모든 열에 깔지 않는다

```js
sv('rect', { x: 252, y: 110, width: 226, height: 288, rx: 28, fill: 'var(--dg-zone)', stroke: 'var(--dg-zone-stroke)' }, svg);
```

- 상자는 `frame()` 그대로: 바탕 `var(--surface)`, 테두리 `var(--dg-line)` 1.4, rx 10. 상자·영역에 파랑·주황 바탕을 칠하지 않는다. 강조는 선택 테두리와 알약으로만 한다
- 아이콘 상자(200×72): 아이콘 가운데 x+32, 글자는 x+64에서 시작. `lb` y+26, `sb` y+44, 상태 `hs` y+62
- 상태 글자색: 완료 `var(--positive)`, 진행 `var(--accent)`, 미정 `var(--text-secondary)`. 색과 함께 글자로도 쓴다
- 역할 알약: 높이 22, rx 11, `fill: none`, `stroke: var(--dg-key)`. 글자는 `hs`, `fill: var(--dg-key)`. 상자 하나에 하나만
- 한 열에 세로로 쌓을 때는 위 → 아래로 갈수록 더 다듬어진 것을 둔다. 사이를 짧은 세로 실선 화살표로 잇고, 열 부제에 "아래로 갈수록 다듬어진 형태"처럼 적는다

| 클래스 | 크기 · 굵기 | 쓰는 곳 |
|---|---|---|
| `hd` | 19px 800 | 열 제목 |
| `hs` | 12.5px 600 | 열 부제, 상태, 알약 글자 (fill은 따로 준다) |
| `gb` | 13.5px 700 | 가운데 상자 제목 |
| `lb` | 14.5px 700 | 아이콘 상자 제목 (왼쪽 정렬) |
| `sb` | 12px 400 | 부제, 선 옆 설명 |
| `big` | 19px 800 | 따로 서 있는 큰 이름 |
| `ic` | 선 1.4 | 아이콘 |

## 5. 선

| cls | 뜻 | 모양 | 범례 |
|---|---|---|---|
| `sl` | 흐름 | `--dg-line` 실선 2 | `<i class="sol"></i>` |
| `fl` (기본) | 의존: 앞 단계 결과를 쓴다 | `--dg-line` 점선 6 5, 1.6 | `<i></i>` |
| `fb` | 피드백: 사용 결과로 앞 단계를 고친다 | `--accent-secondary` 점선 6 5, 1.8. 화살촉도 주황 | `<i class="fbk"></i>` |
| `gt` | 관문 경계 | `--warning` 점선 3 5, 2.2 | `<i class="gte"></i>` |

- 도식에 쓴 선 종류만 범례에 넣는다. 범례 글은 뜻을 짧게 쓴다. 예: "의존 (앞 단계 결과를 씀)"
- `gt`에는 `fill: none`이 없다. `sv('line', …)`으로 그리고 `line()`에는 넣지 않는다
- 화살촉 끝은 상자 테두리에 닿게 둔다 (0~2px 앞)
- 가로·세로 선만 쓴다. 대각선·곡선 화살표는 쓰지 않는다. 높이가 다른 두 점은 `elbow()`로 잇고, 꺾는 x(mx)는 두 열 사이 빈 곳에 둔다
- 여러 상자가 한 곳으로 모이면 경로만 여러 개 그리고 화살촉은 하나만 그린다

```js
sv('path', { d: elbow(465, 338, 487, 508, 175), 'class': 'sl' }, L); arrowHead(L, 510, 175, 'r', 'sl');
line(L, 'M365,222 V300', 365, 300, 'd', 'sl');
```

- 의존선은 두 줄 사이 빈 통로로, 피드백선은 도식 맨 아래 바깥으로 돌린다. 직접 쓰는 경로의 모서리는 `Q`로 12px 둥글린다

```js
line(L, 'M1195,398 V420 Q1195,432 1183,432 H772 Q760,432 760,420 V404', 760, 402, 'u', 'fb');
```

- 선 옆 글자(`sb`)는 가로 구간의 가운데 x에, 선보다 8~10 위에 둔다. 상자나 다른 선과 겹치면 경로를 옮긴다

## 6. 누르는 상자와 표 연결

- 누를 상자는 `box()` 또는 `hook()` + `frame()`으로 만든다. 마우스를 올리면 `.hit`에 옅은 파랑(`--accent-soft`)만 깔린다. 테두리(`--accent`)는 누른 뒤 `.node.sel`에서만 생긴다. 처음 열 때 `.sel`을 넣지 않는다
- 키보드 포커스는 `.node:focus-visible .hit` 테두리로 보인다
- 같은 키 `k`를 여러 상자에 주면 함께 선택된다. 예: 활용처 세 곳이 표의 한 행을 가리킬 때
- 표 행과 연결할 때(템플릿에는 없다): 행에 `data-k`를 달고 아래처럼 양쪽을 함께 바꾼다. 행은 바탕을 칠하지 않고 왼쪽 막대와 글자색으로만 표시한다

```js
function pickRow(k, fromDiagram) {
  document.querySelectorAll('#dg .node').forEach(function (n) { n.classList.toggle('sel', n.getAttribute('data-k') === k); });
  document.querySelectorAll('#dgTbl tbody tr').forEach(function (tr) { tr.classList.toggle('on', tr.getAttribute('data-k') === k); });
  if (fromDiagram) { var tr = document.querySelector('#dgTbl tr[data-k="' + k + '"]'); if (tr) tr.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
}
```

- 행 표시(`.matrix tr.on`) CSS는 components.md 6절. 행에는 `.matrix tbody tr { cursor: pointer; }`를 더한다
- 상자의 `onPick`에는 `function (k) { pickRow(k, true); }`를, 행 클릭에는 `pickRow(k, false)`를 건다

## 7. 좌표

- 좌표는 손으로 하나씩 쓰지 않는다. 열 x와 줄 y를 정하고 배열 순번으로 계산한다
  - 예: `var x = 510 + i * 150;` 상자 폭 128, 사이 22에 화살표
  - 예: `var y = 100 + i * 92;` 상자 높이 72, 사이 20
- 두 줄로 나눌 때는 줄 가운데 y를 정하고(예: 175, 365) 상자 y = 가운데 − h/2로 둔다. 가로선은 그 가운데 y로 긋는다
- 글자 폭을 어림해(tokens.md 4절) 제목이 상자 폭 − 16을 넘으면 상자를 넓히거나 부제로 나눈다
- 다 그린 뒤 글자가 상자 · viewBox 안에 있는지, 서로 겹치지 않는지는 ../checklist.md 3절 스크립트로 잰다
