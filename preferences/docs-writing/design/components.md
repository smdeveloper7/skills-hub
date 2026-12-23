# 구성요소

설명 문서의 페이지 구조와 구성요소마다 쓰는 곳 · 클래스 · 최소 HTML을 정리한다. 이름과 코드 조각은 `../template.html`과 같다.

## 1. 페이지 구조

| 순서 | 요소 | 클래스 · id | 할 일 |
|---|---|---|---|
| 1 | 메뉴 | `.viz-menu` · `#vizMenuDropdown` · `#themeLabel` | 손대지 않는다 (테마 바꾸기 · 인쇄) |
| 2 | 머리글 | `section.hero` (`.eyebrow` · `h1` · `p.lead` · `.now-bar`) | 결론을 lead에 먼저 쓴다 |
| 3 | 탭 막대 | `nav.tabs` > `button.tab` | 위에 붙는다 (sticky) |
| 4 | 탭 패널 | `div.tabpanel#p-키` > `section` > `.sec-head` + 본문 | 탭 하나에 주제 하나 |
| 5 | 출처 | `p.src` | `main` 맨 끝, 패널 밖에 둔다 |

- 모두 `main#main-content.wrap` 안에 둔다. 폭은 최대 1240px
- 머리글 요소에는 `.animate`와 `.delay-1`~`.delay-4`를 붙여 차례로 나타나게 한다. 움직임 줄이기 설정이면 꺼진다

## 2. 카드 `.card`

- 도식 · 차트 · 일정을 담는 흰 상자. 모서리 8px, 안쪽 24px, 테두리 1px
- 용도 클래스를 함께 붙인다: `.diagram` · `.ch-card` · `.tl-card`. 768px 이하에서는 이 카드 안에서만 가로로 밀린다

```html
<div class="card ch-card">
  <svg id="ch1" class="chx" viewBox="0 0 880 240" role="img" aria-label="예시 묶음 막대: 팀별 지난달과 이번달 처리 건수"></svg>
  <details class="tl-fold"><summary>표로 보기</summary><table class="tl-table" id="ch1Tbl"></table></details>
</div>
```

## 3. 구역 머리 `.sec-head`

- 탭 패널 맨 위. `h2` 제목 + 읽는 순서 · 강조 규칙을 한두 문장으로 쓴 `p` (보조 글자색)
- 설명은 여기에 넣는다. 설명 상자를 따로 늘리지 않는다

```html
<div class="sec-head">
  <h2 id="t-tb">상태 표 (예시)</h2>
  <p>행 머리(th)에 이름과 작은 부제를 두고, 상태는 글자색으로만 나눈다. 행과 열의 내용을 실제 항목으로 바꾼다.</p>
</div>
```

## 4. 칩과 점 `.chip` `.dot`

- 머리글 `.now-bar` 안에 진행 상태를 한 줄로 보인다. 칩 3개 안쪽이 좋다
- 점: `.done` 초록 채움, `.now` 파랑 채움, `.next` 빈 원(회색 테두리)

```html
<div class="now-bar animate delay-3">
  <span class="chip"><i class="dot done"></i>완료: 요구 정리</span>
  <span class="chip"><i class="dot now"></i>현재: 설계 (6/2 ~ 6/5)</span>
  <span class="chip"><i class="dot next"></i>다음: 구현 (6/8 ~ 6/10)</span>
</div>
```

## 5. 탭 `.tabs` `.tab` `.tabpanel`

- 내용이 셋 이상 주제로 나뉘고 한 화면에 다 보일 필요가 없을 때 쓴다
- `button.tab#tab-키[data-tab=키][aria-controls=p-키]` 와 `div.tabpanel#p-키` 를 한 쌍으로 늘리거나 줄인다. JS는 고치지 않는다 (`TAB_KEYS`가 버튼에서 키를 읽는다)
- 첫 탭만 `aria-selected="true"` `tabindex="0"`, 나머지는 `"false"` `-1`, 패널은 `hidden`

| 동작 | 처리 |
|---|---|
| 클릭 | `showTab(k)` 후 `tabTop()` |
| 키보드 | ← → 는 돌아가며 이동, Home · End 는 처음 · 끝. 포커스도 옮긴다 |
| 주소 | 바꿀 때마다 `history.replaceState`로 `#키`. 열 때 `location.hash`를 읽고, `hashchange`에도 바뀐다. 모르는 키는 첫 탭 |
| 스크롤 | 탭 막대가 위에 붙은 채 바꾸면 `tabTop()`이 새 탭의 처음으로 올린다 |
| 인쇄 | 탭 막대를 숨기고 모든 패널을 펼친다 |

```html
<nav class="tabs" role="tablist" aria-label="문서 구역">
  <button class="tab" role="tab" id="tab-dg" aria-controls="p-dg" aria-selected="true" tabindex="0" data-tab="dg">도식</button>
  <button class="tab" role="tab" id="tab-ch" aria-controls="p-ch" aria-selected="false" tabindex="-1" data-tab="ch">차트</button>
</nav>
<div class="tabpanel" id="p-dg" role="tabpanel" aria-labelledby="tab-dg" tabindex="0">…</div>
<div class="tabpanel" id="p-ch" role="tabpanel" aria-labelledby="tab-ch" tabindex="0" hidden>…</div>
```

## 6. 표 `.matrix` 와 상태 글자

- 항목 × 속성을 맞대어 볼 때 쓴다. `.matrix-wrap`으로 감싸면 좁은 화면에서 표만 가로로 밀린다
- 머리 행(`thead th`)만 회색 바탕. 본문 행은 칠하지 않는다
- 행 머리 `th scope="row"` 에 이름 + `<span class="sub">` 작은 부제
- 상태는 글자색으로만 (색 원칙은 tokens.md 2절): `.s-ok` 초록 굵게, `.s-part` 파랑 굵게, `.s-no` 회색. 값이 없는 칸은 `td.na`에 `—`
- 한 행을 짚을 때도 바탕을 칠하지 않는다. 행 머리에 안쪽 왼쪽 막대 3px + 글자색만 준다. 템플릿에는 없으니 필요할 때 아래 규칙을 더한다. 도식 상자와 행을 함께 고르는 법은 diagrams.md 6절

```css
.matrix tr.on th[scope=row] { box-shadow: inset 3px 0 0 var(--accent); color: var(--accent); }
```

```html
<div class="matrix-wrap">
  <table class="matrix">
    <thead><tr><th scope="col">항목</th><th scope="col">하는 일</th><th scope="col">산출물</th><th scope="col">상태</th><th scope="col">확인</th></tr></thead>
    <tbody>
      <tr><th scope="row">설계<span class="sub">Design</span></th><td>구조와 용어를 정한다</td><td>설계 문서</td><td class="s-part">진행 중</td><td class="s-no">미확인</td></tr>
      <tr><th scope="row">시험<span class="sub">Test</span></th><td>결과를 확인한다</td><td>시험 결과</td><td class="s-no">시작 전</td><td class="na">—</td></tr>
    </tbody>
  </table>
</div>
```

## 7. 글 상자

| 클래스 | 생김새 | 쓰는 곳 |
|---|---|---|
| `.callout` | 연노랑 바탕 + 노랑 테두리, 갈색 글자 | 꼭 짚을 한 가지. 페이지에 하나 정도만 |
| `.loop` | 회색 점선 테두리 + 주황 아이콘 + 굵은 머리말 | 결과가 앞 단계로 돌아가는 고리 설명 |
| `.hint` | 작은 회색 글자 한 줄 | 조작 안내, 도식 선택 결과(`aria-live="polite"`) |
| `.src` | 위쪽 구분선 + 작은 회색 글자 | 출처 · 쪽 번호 · 확인 날짜, 가상 데이터 표시 |

- `.callout` 글은 안쪽 `<div>` 하나로 감싼다. 감싸지 않으면 좁은 화면에서 `<b>`가 따로 한 열이 된다

```html
<div class="callout"><div><b>주의.</b> 꼭 짚을 한 가지만 이 상자에 쓴다. 여러 개 두지 않는다. (예시)</div></div>

<div class="loop">
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16m0 5v-5h5"/></svg>
  <span><b>피드백</b> — 사용 결과를 보고 분석 단계의 기준을 다시 고른다. (예시)</span>
</div>

<p class="hint" id="dgPick" aria-live="polite">상자를 누르면 여기에 설명이 나온다. (예시)</p>

<p class="src">근거: 자료 이름 · 쪽 번호 · 확인 날짜를 적는다. 가상 데이터가 있으면 여기와 제목에 밝힌다. (예시)</p>
```

## 8. 표로 보기 `.tl-fold` `.tl-table`

- 차트 · 일정 카드 맨 아래에 둔다. 그림을 못 보는 사람과 정확한 값을 찾는 사람용
- 표 내용은 손으로 쓰지 않는다. `groupBars`의 `opt.tableId`, `buildTimeline`의 `c.tableId`에 표 id를 주면 같은 데이터로 채운다

```html
<details class="tl-fold"><summary>표로 보기</summary><table class="tl-table" id="tlTbl"></table></details>
```

## 9. 범례 `.dg-legend`

- 선 종류나 색이 둘 이상일 때 카드 안, svg 바로 아래에 둔다. 범례에는 선 · 색 뜻만 적는다. 값 · 이름은 그림 옆에 붙인다 (charts.md 4절)
- `i` 하나가 선 견본: 기본 점선(의존), `.sol` 실선(흐름), `.fbk` 주황 점선(피드백), `.gte` 노랑 점점선(관문)
- 색 띠가 필요하면 `.sol`에 `style`로 색과 두께를 준다 (일정 범례)

```html
<div class="dg-legend"><span><i class="sol"></i>흐름</span><span><i></i>의존 (앞 단계 결과를 씀)</span><span><i class="fbk"></i>피드백 (사용 결과 → 기준 조정)</span></div>
<div class="dg-legend"><span><i class="sol" style="border-color:var(--neutral);border-top-width:6px"></i>문서 작성</span><span><i class="sol" style="border-color:var(--accent);border-top-width:6px"></i>코드 적용</span><span><i class="sol" style="border-color:var(--positive);border-top-width:6px"></i>완료</span><span>◆ 마일스톤</span><span>빗금 = 쉬는 날</span></div>
```
