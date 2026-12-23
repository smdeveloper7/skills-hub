# 토큰: 색 · 글꼴 · 크기 · 간격

토큰은 색·글꼴·크기 같은 값에 붙인 이름표다. 값은 이름표가 붙은 한 곳에서만 바꾸면 그 이름을 쓰는 모든 곳이 함께 바뀐다.

설명용 HTML 문서의 색·글꼴·크기·간격 값을 정리한다. 값은 모두 `../template.html`과 같다.

## 1. 테마 변수 (그대로 붙여 넣기)

`../template.html`의 `<style>` 맨 위 블록이다. `<html lang="ko" class="theme-light">`와 함께 쓴다.

```css
    html.theme-dark {
      --bg: #0b0b0b; --surface: #191919; --surface-hover: #262626;
      --border: rgba(255,255,255,0.10);
      --text: #efefef; --text-secondary: #9c9c9c;
      --accent: #338ced; --accent-secondary: #e76624;
      --positive: #53c556; --negative: #dc3c3d; --warning: #7a5a1c;
      --accent-soft: rgba(51,140,237,0.14); --warning-soft: #2a2214;
      --line: #474747; --neutral: #8a8a8a; --neutral-soft: #262626; --warn-text: #e0b25a;
      --dg-zone: #202020; --dg-zone-stroke: rgba(255,255,255,0.10); --dg-icon: #9c9c9c; --dg-line: #5a5a5a; --dg-key: #338ced; --dg-key-fill: rgba(51,140,237,0.14);
    }
    html.theme-light {
      --bg: #f9f9f9; --surface: #ffffff; --surface-hover: #efefef;
      --border: rgba(11,11,11,0.10);
      --text: #191919; --text-secondary: #666666;
      --accent: #257de0; --accent-secondary: #f47230;
      --positive: #006c10; --negative: #dc3c3d; --warning: #f2c46d;
      --accent-soft: rgba(37,125,224,0.10); --warning-soft: #fff7e6;
      --line: #c2c2c2; --neutral: #8f8f8f; --neutral-soft: #efefef; --warn-text: #8a5a00;
      --dg-zone: #f4f4f4; --dg-zone-stroke: rgba(11,11,11,0.10); --dg-icon: #666666; --dg-line: #b5b5b5; --dg-key: #257de0; --dg-key-fill: rgba(37,125,224,0.10);
    }
```

## 2. 변수 역할

| 변수 | 역할 |
|---|---|
| `--bg` | 페이지 바탕. 탭 막대 바탕도 이 색 |
| `--surface` | 카드·표·설명 상자 바탕. SVG 글자 halo, 빗금 바탕도 이 색 |
| `--surface-hover` | 마우스 올림, 표 머리 칸(`.matrix thead th`), 빗금 줄 |
| `--border` | 카드·표 테두리, 차트 격자선, 타임라인 날짜 칸 선 |
| `--text` | 본문 글자, 차트 값·기준선 |
| `--text-secondary` | 설명·라벨·출처·눈금 같은 보조 글자 |
| `--accent` | **강조 파랑 하나.** 강조 대상, 선택된 탭, 포커스, 링크성 글자(`summary`) |
| `--accent-soft` | 옅은 파랑 바탕. 도식 노드 hover·선택(`.hit`) |
| `--accent-secondary` | 주황. **피드백 선(`.fb`, `.loop` 아이콘)과 타임라인 오늘 선.** 차트에서 꼭 필요할 때만 두 번째 구분 대상 |
| `--positive` | 상태 "완료·통과"에만 (`.s-ok`, `.dot.done`, 완료 막대) |
| `--warning` / `--warning-soft` / `--warn-text` | 주의 상자(`.callout`) 테두리 / 바탕 / 글자. `--warning`은 관문 선(`.gt`)에도 |
| `--negative` | 위험·실패. 템플릿에서는 쓰지 않는다 |
| `--neutral` | 비교 대상 회색 막대, "문서 작성" 막대 |
| `--neutral-soft` | 옅은 회색 바탕. 템플릿에서는 쓰지 않는다 |
| `--line` | 차트 0선, `.loop` 점선 테두리 |
| `--dg-*` | 도식 전용: 영역 바탕(`zone`)·테두리(`zone-stroke`), 아이콘(`icon`), 연결선(`line`), 핵심(`key`·`key-fill` = accent와 같은 값, 도식 역할 알약에 쓴다) |

쓰는 원칙:

- 강조할 것 하나만 파랑, 나머지는 회색(`--neutral`, `--text-secondary`)
- 주황은 피드백·오늘 표시에 쓴다. 차트의 두 번째 구분 대상은 꼭 필요할 때만. 장식으로 쓰지 않는다
- 초록·노랑·빨강은 상태에만 쓰고, 색만으로 뜻을 전하지 않는다. 글자 라벨을 꼭 붙인다
  - 예: `<span class="s-ok">완료</span>`, `<i class="dot done"></i>완료: 요구 정리`
- 넓은 영역·표 행에 배경색을 칠하지 않는다. 구분은 글자색·테두리·선으로 한다
- 색은 SVG 속성·화살촉에도 `var(--accent)`처럼 변수로 넣는다. `#…` 값을 직접 쓰지 않는다 (흰 글자만 예외). 그래야 모드를 바꿔도 다시 그릴 필요가 없다 (`onThemeChange()`는 비워 둔다)
- 흰 글자(`#fff`)는 바탕이 늘 진한 곳에만 쓴다 (타임라인 막대 글자, 오늘 알약)
- 빗금은 쉬는 날·세지 않음·해당 없음에만 쓴다. pattern 안 바탕 rect는 `var(--surface)`로 칠한다. 흰색을 박으면 다크에서 튄다
- 신호등처럼 빨강·노랑·초록으로 칸을 나누지 않는다. 회색 단계 + 파랑 하나, 해당 없음은 빗금
- 장식용 그림자·그라데이션을 넣지 않는다. 구분은 테두리 1px(`--border`)로 한다

## 3. 글꼴

| 쓰임 | 글꼴 | 토큰 | 어디에 |
|---|---|---|---|
| 본문 | Noto Sans KR | `--font-body` | body, 탭, 구성도(`.dgx`) |
| 숫자·영문 강조 | Inter (한글은 Noto Sans KR 로 넘어감) | `--font-em` | `b` `strong` `.eyebrow` `.chip` `.num`, 차트·일정(`.chx` `.tlx`) |
| 코드 | D2Coding | `--font-code` | `code` `pre` `kbd` `samp` |

- 글꼴은 `<head>` 의 링크로 불러온다: Google Fonts(Noto Sans KR · Inter), jsDelivr(D2Coding). 인터넷이 없으면 Malgun Gothic · Consolas 로 보인다
- 글꼴 이름을 직접 쓰지 말고 세 토큰만 쓴다. 숫자·영문을 따로 강조할 때는 `.num` 을 붙인다
- 숫자 폭 맞춤: `font-variant-numeric: tabular-nums` (body, `.chx`, `.tlx`)
- 본문: `line-height: 1.6`, `word-break: keep-all` (한글 단어 중간에서 줄바꿈 안 함)
- 제목: `letter-spacing: -0.03em`, `line-height: 1.15`

## 4. 글자 크기

HTML:

| 요소 | 크기 | 굵기 |
|---|---|---|
| h1 | 3rem (≤768px 2.5rem) | 800 |
| h2 | 2rem | 700 |
| h3 | 1.5rem | 600 |
| 머리글 lead (`.hero p.lead`) | 1.125rem, 보조 글자색 | - |
| 본문 | 1rem | - |
| 탭, 표 칸 (`.tab`, `.matrix td`) | 0.9375rem | 탭 600, 선택 700 |
| 작은 글 (`.eyebrow` `.chip` `.callout` `.hint` `.src` `summary` 표 머리) | 0.875rem | eyebrow·summary 700, chip·callout 600 |
| 표 보조 줄 (`.matrix tbody th .sub`) | 0.8125rem | 500 |
| 마우스 설명 (`.tl-tip`) | 13px | 제목 `<b>` |

SVG (viewBox 단위):

| 그림 | 클래스·글 | 크기 / 굵기 |
|---|---|---|
| 도식 | `.hd` 열 제목, `.big` | 19 / 800 |
| 도식 | `.lb` 상자 이름, `.gb` 상자 제목 | 14.5 / 700, 13.5 / 700 |
| 도식 | `.hs` 열 부제, `.sb` 상자 설명 | 12.5 / 600, 12 / 400 |
| 차트 | 막대 값 (halo) | 14 / 700 |
| 차트 | 묶음 이름, 묶음 머리 | 13 / 700 |
| 차트 | 막대 이름, 기준선 라벨 | 12, 12 / 700 |
| 차트 | 눈금 | 11 |
| 타임라인 | `.rl` 행 이름 | 14 / 700 |
| 타임라인 | `.dh` 날짜, `.bt` 막대 글 | 12.5 / 700 |
| 타임라인 | `.rs` 행 설명, `.dw` 요일 | 12, 11.5 |

- 값 글자 halo: `stroke: var(--surface); stroke-width: 4; paint-order: stroke`
- 라벨이 겹치면 줄을 내리거나 viewBox를 늘린다. 글자를 줄이는 것은 마지막 수단
- 자리를 잡을 때 한글 12px는 한 글자 폭을 약 12px로 어림한다

## 5. 간격 · 모서리 · 그림자

| 대상 | 값 |
|---|---|
| 본문 폭 (`.wrap`) | 최대 1240px, 여백 56px 28px 72px (≤768px 40px 16px 56px). 글 위주 문서는 920px로 줄여도 된다 |
| 섹션 간격 | `section { margin-bottom: 56px }`, `.sec-head` 아래 20px |
| 카드 (`.card`) | 안쪽 24px (≤375px 16px), 모서리 8px, 테두리 1px |
| 그림 카드 | `.diagram` 18px 18px 10px, `.ch-card` `.tl-card` 18px 18px 12px |
| 표 (`.matrix`) | 모서리 12px, 칸 14px 16px |
| 칩 (`.chip`) | 모서리 999px, 6px 12px |
| 주의·피드백 상자 (`.callout` `.loop`) | 모서리 8px, 10px 12px |
| 메뉴 버튼 | 44×44px, 모서리 12px |
| SVG 모서리 | 도식 상자 rx 10, 도식 영역 rx 28, 타임라인 막대 rx 6, 차트 막대 위 4 |
| 그림자 | 카드 hover `0 0 0 1px var(--border), 0 8px 16px rgba(0,0,0,0.08)`, 마우스 설명 `0 6px 18px rgba(0,0,0,0.12)` |
| 좁은 화면 | ≤768px에서 `.dgx` 900px, `.chx` 640px, `.tlx` 860px 최소 폭. 카드 안에서만 옆으로 스크롤 |

## 6. 다른 브랜드 색으로 바꾸기

- 1절 두 블록의 **값만** 바꾼다. 변수 이름과 구성요소 CSS는 그대로 둔다
- `--accent-soft`·`--dg-key-fill`은 accent를 라이트 0.10, 다크 0.14 투명도로 맞춘다
- `--dg-key`는 `--accent`와 같은 값으로 둔다
- 변수 밖에 박힌 색: `.skip-to-content`의 `white`, 타임라인 막대·오늘 알약 글자 `#fff`, 그림자 `rgba(0,0,0,…)`, 인쇄용 `white`·`black`·`#ddd`. accent가 옅은 색이면 흰 글자가 안 읽히니 함께 고친다
- 바꾼 뒤 라이트·다크 두 화면을 캡처해 글자 명암과 상태색 구분을 눈으로 본다

## 7. 다크 테마

- 기본은 라이트·다크 둘 다 둔다. `<html>` 클래스(`html.theme-light` / `html.theme-dark`)로 바꾼다. `prefers-color-scheme`에 맡기지 않는다
- 라이트만 쓰려면:
  - `html.theme-dark { … }` 블록을 지운다
  - 메뉴의 `cycleTheme()` 버튼(`#themeLabel` 포함)을 지운다
  - 스크립트의 `applyTheme(currentTheme);` 호출 줄을 지운다. `<html class="theme-light">`는 남긴다
  - 호출 줄을 남기면 `#themeLabel`이 없어 오류가 나고, 저장된 `'dark'`가 있으면 변수 없는 화면이 된다
