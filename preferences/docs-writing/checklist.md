# 확인 체크리스트

설명 HTML 문서를 다 만든 뒤, 넘기기 전에 화면·숫자·동작을 한 번에 검사하는 순서다.

## 1. 무엇을 보나

| 항목 | 기준 | 보는 법 |
|---|---|---|
| 모드 | 라이트 · 다크 둘 다 | `html` 클래스를 `theme-light` / `theme-dark`로 바꾼다. `prefers-color-scheme` 흉내는 쓰지 않는다 |
| 폭 | 1440px · 375px | viewport 두 가지로 연다 |
| 콘솔 | error · warning · 실패한 `console.assert` 0개 | `console`(type error, warning, assert)과 `pageerror` 수집 |
| 쪽 넘침 | `scrollWidth == clientWidth` | 가로 스크롤은 `.diagram` · `.ch-card` · `.tl-card` · `.matrix-wrap` 안에서만 허용 |
| SVG 글자 | viewBox 밖으로 안 나감 | `getBBox()`를 `svg.viewBox.baseVal`과 비교 |
| 상자 안 글자 | `.node`의 `rect.hit`, `.bar`의 `rect.b` 안에 들어감 | 같은 `getBBox()` 비교 |
| 글자 겹침 | 두 글자 상자가 겹치지 않음 | bbox 위아래 18%를 잘라 줄 간격 여유를 뺀 뒤 비교 |
| 탭 | 눌러서 바뀜, `aria-selected` · 보이는 패널 · `#해시`가 맞음 | `#tab-키` 클릭 후 `#p-키` 확인 |
| 깊은 링크 | `문서.html#키`로 열면 그 탭 | `goto(URL + '#키')`, `location.hash` 바꾸기(`hashchange`) |
| 누르기 · 올리기 | 상자 클릭에 `.sel`과 설명, 막대에 `.tl-tip` | 클릭 · hover 후 상태 확인 |
| 메뉴 | 실제 메뉴 버튼으로 테마가 바뀜 | `.viz-menu-toggle` → `#themeLabel` 버튼 |
| 숫자 | 데이터 배열 합계 = 화면 글자 = 원문 | `console.assert` + 원문 대조 |

## 2. 순서

1. 아래 스크립트를 돌려 넘침 0, 문제 목록 빈칸, 콘솔 0, `interactions ok`를 본다
2. 찍힌 캡처를 직접 열어 눈으로 본다 (아래 4절)
3. 고친 뒤 1로 돌아간다. 문제가 없으면 캡처 폴더를 지운다
4. 숫자를 원문과 대조한다 (아래 5절)

- 설치가 안 돼 있으면: `pip install playwright` 뒤 `python -m playwright install chromium`
- 코드는 파일로 저장하지 않고 heredoc으로 넘긴다. 문서 경로는 인자로 준다
  - 예: `python -I - C:/작업/문서.html <<'PY'` … `PY`
- 탭 키 · 클릭할 id(`#dg`, `#dgPick`, `#ch1`, 깊은 링크 검사의 `#tl` · `#tb`)는 문서에 맞게 바꾼다

## 3. 검사 스크립트 (Python Playwright)

```python
import sys, pathlib, tempfile
sys.stdout.reconfigure(encoding='utf-8')
from playwright.sync_api import sync_playwright

URL = pathlib.Path(sys.argv[1]).resolve().as_uri()
SHOT = pathlib.Path(tempfile.mkdtemp(prefix='doc-check-'))
MEASURE = r"""() => {
  const d = document.documentElement, out = { overflow: d.scrollWidth - d.clientWidth, bad: [] };
  const inside = (a, h) => a.x >= h.x - 0.5 && a.r <= h.x + h.width + 0.5 && a.t >= h.y - 0.5 && a.b <= h.y + h.height + 0.5;
  document.querySelectorAll('svg').forEach(svg => {
    if (!svg.getClientRects().length) return;            // 숨은 탭은 getBBox 가 0
    const vb = svg.viewBox.baseVal, name = svg.id || svg.getAttribute('class');
    const T = [...svg.querySelectorAll('text')].filter(e => e.textContent.trim()).map(e => {
      const k = e.getBBox(), cut = k.height * 0.18;      // 위아래 18% 잘라 줄 간격 여유를 뺀다
      return { e, s: e.textContent.slice(0, 14), x: k.x, r: k.x + k.width, t: k.y + cut, b: k.y + k.height - cut };
    });
    T.forEach(a => {
      if (vb && vb.width && !inside(a, vb)) out.bad.push(name + ' viewBox 밖: ' + a.s);
      const box = a.e.closest('.node, .bar')?.querySelector('rect.hit, rect.b');
      if (box && !inside(a, box.getBBox())) out.bad.push(name + ' 상자 밖: ' + a.s);
    });
    T.forEach((a, i) => T.slice(i + 1).forEach(c => {
      if (a.x < c.r && c.x < a.r && a.t < c.b && c.t < a.b) out.bad.push(name + ' 겹침: ' + a.s + ' / ' + c.s);
    }));
  });
  return out;
}"""

with sync_playwright() as p:
    b = p.chromium.launch()
    for theme in ('light', 'dark'):
        for w in (1440, 375):
            pg = b.new_page(viewport={'width': w, 'height': 900})
            logs = []
            pg.on('console', lambda m: m.type in ('error', 'warning', 'assert') and logs.append(m.type + ': ' + m.text))
            pg.on('pageerror', lambda e: logs.append('pageerror: ' + str(e)))
            pg.goto(URL)
            pg.evaluate("t => document.documentElement.className = 'theme-' + t", theme)
            for k in pg.evaluate('TAB_KEYS'):
                pg.click('#tab-' + k)                         # 탭을 먼저 보여야 잴 수 있다
                assert pg.is_visible('#p-' + k) and pg.get_attribute('#tab-' + k, 'aria-selected') == 'true', k
                assert pg.evaluate('location.hash') == '#' + k, k
                r = pg.evaluate(MEASURE)
                print(theme, w, k, 'overflow', r['overflow'], *r['bad'], sep=' | ')
                pg.screenshot(path=SHOT / f'{theme}-{w}-{k}.png', full_page=True)
            print(theme, w, 'console', logs or 0)
            pg.close()
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    pg.goto(URL + '#tl'); assert pg.is_visible('#p-tl')                      # 깊은 링크
    pg.evaluate("location.hash = '#tb'"); pg.wait_for_timeout(100); assert pg.is_visible('#p-tb')  # hashchange
    pg.click('#tab-dg'); pg.click('#dg .node'); assert pg.inner_text('#dgPick').startswith('선택')
    assert pg.locator('#dg .node.sel').count() >= 1
    pg.click('#tab-ch'); pg.hover('#ch1 .bar'); assert pg.is_visible('.tl-tip')
    pg.click('.viz-menu-toggle'); pg.click('#vizMenuDropdown button:has(#themeLabel)')
    assert pg.evaluate('document.documentElement.className') == 'theme-dark'
    print('interactions ok')
    b.close()
print('캡처:', SHOT)
```

- 숨은 탭(`.tabpanel[hidden]`) 안의 SVG는 `getBBox()`가 0을 돌려준다. 그래서 탭마다 먼저 누르고 잰다
- `getBBox()`는 그 요소의 좌표계 값이다. 글자를 `transform` 붙은 `g` 안에 넣으면 viewBox 비교가 틀어진다. 템플릿은 아이콘(`.ic`)에만 `transform`을 쓴다
- 검사기가 제대로 잡는지 의심되면 일부러 틀린 글자를 넣어 본다
  - 예: `txt(document.getElementById('dg'), 1275, 30, 'start', 'gb', '밖으로 나감')` → `viewBox 밖`이 떠야 한다
- 캡처는 임시 폴더(`doc-check-…`)에 쌓인다. 다 본 뒤 폴더째 지운다. 문서 옆에 남기지 않는다

## 4. 캡처를 눈으로 볼 것

- 375px 맨 위: 오른쪽 위 메뉴가 h1을 덮지 않는다
- 375px `.callout`: 굵은 라벨이 따로 한 칸으로 떨어지지 않는다 (글은 안쪽 `<div>` 하나에)
- 기준선(점선)이 값 라벨을 지나가지 않는다. 지나가면 라벨 위치나 값을 옮긴다. halo만 믿지 않는다
- 일정: 오늘 선이 막대 뒤에 있다. 마일스톤 라벨이 오른쪽 끝에서 잘리지 않는다
- 다크 모드
  - 빗금 pattern 바탕, 화살촉, 선 색이 CSS 변수를 따라간다. 흰 바탕이 튀지 않는다
  - 흰 글자(`#fff`)는 진한 바탕 위에만 있다
- 마우스 설명(`.tl-tip`)이 창 오른쪽 · 아래 끝을 넘지 않는다
- 인쇄가 필요하면 `pg.emulate_media(media='print')`로 탭 막대가 숨고 패널이 모두 보이는지 본다

## 5. 숫자 확인

- 화면의 합계 · 비율은 데이터 배열에서 계산한다. 글자로 따로 쓰지 않는다
- 계산한 값은 `console.assert`로 검사한다. 실패하면 위 스크립트의 콘솔 수집에 `assert:`로 잡힌다

```js
var BAR_TOTAL = BAR_DATA.reduce(function (a, d) { return a + d.last + d.now; }, 0);
console.assert(BAR_TOTAL === 188 && BAR_DATA.length === 3, 'BAR_DATA 합계', BAR_TOTAL);
```

- 일정 데이터 범위 검사 예는 design/timeline.md 10절
- 합계뿐 아니라 개수 · 범위 · 정렬도 건다
  - 예: 행 수 7개, 최솟값 97, 앞 행보다 값이 작아지지 않음
- 원문과 한 줄씩 대조한다: 숫자, 단위, 기간, 쪽 번호, 용어
  - 본문 · 표 · 차트 라벨 · 마우스 설명 · "표로 보기" 표를 모두 본다
  - 가능하면 다른 에이전트가 원문을 다시 읽고 대조한다
- 가상 데이터 표시는 design/charts.md 9절, 원문에 없는 해석은 design/dont.md 3절
