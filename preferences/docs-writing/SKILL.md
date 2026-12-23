---
name: docs-writing
description: 사람이 열어 볼 설명용 HTML 문서와 한 장짜리 시각화(분석 해석 문서, 프로세스·명세 흐름, 일정·계획, 현황 정리, 구성도·흐름도, 차트, 타임라인, 비교표, 대시보드)를 만들거나 고칠 때 쓴다. 강조 파랑 하나, 라이트·다크, 탭으로 된 이 생김새로 만들며, 내용 순서(content/)와 생김새(design/, template.html)를 함께 정한다. '시각화해줘', '한 장으로 정리해줘', '흐름도 그려줘', '일정표 만들어줘', '현황 HTML로 보여줘' 같은 요청에 쓰며, 없어진 visualize 스킬을 대신한다. 슬라이드·PPT 파일이나 앱 화면 코드에는 쓰지 않는다.
---

# docs-writing: 설명용 HTML 문서

## 언제 쓰나

- 사람이 열어 볼 설명용 HTML 한 장을 만들 때
  - 예: 분석 해석, 프로세스·명세 흐름, 일정·계획, 현황 정리, 구성도·흐름도, 차트, 타임라인, 비교표, 대시보드
- into 같은 스킬로 자료를 정리한 뒤 그 결과를 HTML 한 장으로 그릴 때
- 이미 이 템플릿으로 만든 문서를 고칠 때

## 쓰지 않는 때

- 슬라이드 · PPT · Word 같은 다른 형식 파일을 만들 때
- 이미 디자인 체계가 있는 제품 화면 · 웹 앱 코드를 고칠 때
- 그림 없이 글로 답하면 되는 짧은 질문

## 순서

1. `content/`에서 문서 형식 파일을 하나 고른다 (아래 파일 지도)
2. 큰 문서는 쓰기 전에 목차를 사용자와 먼저 맞춘다
3. `template.html`을 작업 위치에 복사한다. 원본은 고치지 않고, 토큰과 헬퍼 함수는 그대로 둔다
   - 머리글(`.hero`), 탭 쌍(`button.tab` · `div.tabpanel`), 표 행, 출처(`.src`)를 실제 내용으로 바꾼다
   - 데이터 배열: `DG_INFO` · `buildFlow`, `BAR_DATA`, `TL_*`
   - 쓰지 않는 탭은 버튼 · 패널과 그 그리기 호출(`buildFlow()` 등)을 함께 지운다
4. 내용은 `content/writing.md`(칸 순서·문장)와 `content/sources.md`(근거·값 표시·출처)를 따라 채운다
5. 차트는 `design/charts.md`, 도식은 `design/diagrams.md`, 일정은 `design/timeline.md`로 그린다
6. `checklist.md` 순서대로 검사한다 (라이트·다크, 1440 · 375px, 콘솔 0, 숫자 대조)
7. `design/dont.md`를 한 번 훑어 걸리는 것이 없는지 본다

## 파일 지도

| 파일 | 답하는 질문 |
|---|---|
| `content/analysis.md` | 분석 · 해석 문서는 어떤 칸을 어떤 순서로 두나 |
| `content/process.md` | 프로세스 · 명세 흐름 문서는 어떤 칸을 두나 |
| `content/plan.md` | 일정 · 계획 문서는 어떤 칸을 두고 날짜를 어떻게 쓰나 |
| `content/status.md` | 현황 정리 문서는 어떤 칸을 두나 |
| `content/writing.md` | 모든 문서 공통 칸 순서, 문장, 용어, 작업 방식 |
| `content/sources.md` | 숫자 · 주장의 근거, 값 표시, 원문 대조, 출처 |
| `template.html` | 무엇을 복사해서 시작하나 |
| `design/tokens.md` | 어떤 색 · 글꼴 · 크기 · 간격을 쓰나, 색을 어디에 쓰나 |
| `design/components.md` | 페이지 구조, 카드 · 탭 · 표 · 글 상자 · 범례는 어떻게 쓰나 |
| `design/charts.md` | 어떤 차트 형태를 고르고 `groupBars`로 어떻게 그리나 |
| `design/diagrams.md` | 구조 · 흐름 도식을 헬퍼로 어떻게 그리나 |
| `design/timeline.md` | 일정 타임라인을 `buildTimeline`으로 어떻게 그리나 |
| `checklist.md` | 넘기기 전에 무엇을 어떻게 검사하나 |
| `design/dont.md` | 받은 피드백 중 하지 말 것은 무엇인가 |

- 규칙은 한 파일에만 둔다. 다른 파일은 그 파일 · 절을 가리킨다
- 클래스 · 변수 · 함수 이름은 `template.html`과 같다. 새 값을 지어내지 않는다

## 다크 모드

- 기본으로 라이트 · 다크 둘 다 들어 있다
- 라이트만 쓰려면 `html.theme-dark { … }` 블록과 테마 토글(`cycleTheme()` 버튼, `applyTheme` 호출)을 지운다. 자세한 순서는 `design/tokens.md` 7절

## 이 환경

- 저장 위치: `~/Downloads` 대신 지금 작업 폴더의 `outputs/` (없으면 만든다)
- 열기: Windows 에서는 `start "" "<파일 경로>"` 로 연다(`open` · `xdg-open` 은 없음)
- 팀 공유 · 문서함 등록용이면 CDN 라이브러리를 파일 안에 넣어 오프라인에서도 열리게 한다
- 글은 한국어로 쓴다
