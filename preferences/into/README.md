# into

자료를 설명할 때 무엇을 어떤 순서로 쓸지(뼈대)를 정하는 스킬이다. 원본은 [jha0313/skills_repo `into`](https://github.com/jha0313/skills_repo/tree/7bc2f5620e482bfef88c9c3b1c7524ff7c1f4952/into)(MIT)이다.

## 원본과 다른 점

- `pr`, `community-post`, `skill` 포맷을 뺐다. PR·커밋, 커뮤니티 글, 에이전트 스킬 설명에는 into 를 쓰지 않는다.
- 기본 말투를 ASD-STE100 으로 바꿨다. "항공언어", "STE100" 이라고 해도 같다. ELI5 를 부르면 ELI5 로 쓴다.

## 하는 일

| 정하는 것 | 누가 |
|---|---|
| 무엇을 어떤 순서로 | into (`formats/`) |
| 말투 | 기본 ASD-STE100, 부르면 ELI5 |
| 모양 | docs-writing(HTML 한 장), 퀴즈·쇼츠·롱폼 대본 표, 없으면 대화 |

## 자료 포맷 (9개)

| 자료 | 파일 |
|---|---|
| 저장소 | `formats/codebase.md` |
| 설계 문서·RFC·ADR | `formats/design-doc.md` |
| 논문 | `formats/paper.md` |
| 개념 | `formats/concept.md` |
| 영상 | `formats/video.md` |
| X·스레드 글 | `formats/social-post.md` |
| 파일 하나 | `formats/local-file.md` |
| 도메인 전문가 과정 | `formats/curriculum.md` |
| 그 밖·에이전트 답 | `formats/general.md` |

## 쓰는 법

- `/into <자료>` 또는 "이 논문 정리해 줘"처럼 자료와 함께 부탁한다.
- 깊이: `간단히`(기본) · `자세히` · `아주 자세히`.
- 말투를 바꾸려면 `ELI5 로` 를 붙인다.
- 그림이 필요하면 docs-writing 을 함께 부른다. 예: `/docs-writing into <자료> 간단히`.

## 설치

skills-hub 의 `preferences/` 스킬이라 따로 내려받지 않는다.

```bash
skills-hub sync into
```
