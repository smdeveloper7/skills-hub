# Skill Graph Router 동작 원리

`skills-hub`의 기본 기능은 스킬을 저장하고 각 에이전트에 링크하는 일입니다.
스킬 수가 수십 개 이상으로 늘어나면 모든 스킬을 에이전트에 한꺼번에 노출하기 부담스러워집니다.
Skill Graph Router는 이럴 때 켜서 쓰는 선택 기능으로, [Graph of Skills](https://github.com/davidliuk/graph-of-skills)의 아이디어를 참고해 외부 의존성 없이 `lib/router.mjs`에 경량 구현했습니다.

![Skill Graph Router 동작 원리](skill-graph-flow.svg)

## 왜 단순 벡터 검색만으로는 부족한가

스킬이 많아지면 두 가지 문제가 생깁니다.

1. 전부 노출 방식: 모든 스킬 설명이 매 대화마다 프롬프트에 올라가 컨텍스트가 커지고, 모델이 엉뚱한 스킬을 고를 확률이 높아집니다.
2. 단순 벡터 검색: 질문과 표현이 비슷한 스킬 하나는 잘 찾지만, 실제 실행에 함께 필요한 선행 스킬이나 후속 배포 스킬을 놓치기 쉽습니다.

Graph Router는 스킬끼리의 의존 관계와 의미 유사도를 미리 그래프로 만들어 두고, 검색 시 점수를 그래프 선을 따라 전파해 연관 스킬까지 함께 끌어올립니다.

## 1. 오프라인 인덱싱 (`skills-hub index`)

스킬을 추가하거나 수정한 뒤 `skills-hub index`를 실행하면 로컬 파일 `.gos-index.json`이 생성됩니다.

### 노드 생성과 임베딩
LLM을 호출하지 않고 `capabilities/`와 `preferences/` 아래의 각 `SKILL.md`를 규칙 기반으로 파싱합니다.

* 메타데이터: 폴더명(`name`), 분류(`cap` 또는 `pref`), YAML frontmatter의 `description`, 본문 상위 제목(`headings`), 스크립트 목록(`scripts`)
* 임베딩 입력(`passage`): `name`, `description`, 상위 제목 6개를 합쳐 620자 이내로 구성합니다. `e5-multilingual-large`처럼 입력 길이가 512토큰으로 제한된 모델에서도 잘림이나 오류 없이 동작하도록 맞춘 길이입니다.
* Bi-Encoder 임베딩: 설정한 임베딩 서버(`/v1/embeddings`)에 `PASSAGE_PREFIX`를 붙여 벡터를 받아 저장합니다.

### 관계선(Edge) 연결
노드 임베딩이 끝나면 두 종류의 선을 자동으로 연결합니다.

| 관계 종류 | 생성 방식 | 예시 |
| :--- | :--- | :--- |
| `depends_on` | `SKILL.md` 본문에 다른 스킬 이름이 직접 언급된 경우 | `langflow-flow-edit`에서 `langflow-release` 언급 |
| `related_to` | 전체 쌍 코사인 유사도 분포(`평균 + 1.15 * 표준편차`) 이상인 상위 이웃 2개 | `chan-humanizer`와 `humanizer`, `ui-design`과 `impeccable` |

임계치를 고정 숫자로 두지 않고 분포 기반으로 계산하므로, 임베딩 모델이나 스킬 개수가 바뀌어도 밀도가 자동으로 맞춰집니다.

## 2. 온라인 검색 (`skills-hub query`)

작업 요청이 들어오면 `.gos-index.json`을 메모리로 읽어 두 단계로 순위를 매깁니다.

1. 하이브리드 시드(Seed) 계산: 질의 문장에 `QUERY_PREFIX`를 붙여 1회 임베딩한 뒤, 전체 스킬과의 코사인 유사도(정규화, 가중치 0.72)와 한국어/영문 키워드 일치 점수(가중치 0.28)를 합칩니다.
2. 그래프 전파: 상위 시드(최대 3개)에서 뻗어 나가는 선을 따라 이웃 노드에 점수를 더합니다. `depends_on`은 0.45배, `related_to`는 0.18배를 전파해 직접 의존하는 스킬이 우선적으로 상위에 올라오도록 합니다.

`--bundle` 옵션을 붙이면 상위 스킬의 `SKILL.md` 본문과 실제 파일 경로(`Source:`)를 정해진 글자 수 예산(기본 9,000자) 안에서 묶어 출력합니다.

## 3. 설정 파일 형식

설정은 OS 환경변수가 최우선이며, 없을 때 `~/.secrets/skills/graph-of-skills.json`을 읽습니다. 양식은 [graph-of-skills.example.json](graph-of-skills.example.json)을 참고하세요.

```json
{
  "OPENAI_BASE_URL": "https://<your-embedding-host>/v1",
  "OPENAI_API_KEY": "<your-api-key>",
  "GOS_EMBEDDING_MODEL": "e5-multilingual-large",
  "GOS_EMBEDDING_DIM": 1024,
  "QUERY_PREFIX": "query: ",
  "PASSAGE_PREFIX": "passage: ",
  "MAX_PASSAGE_CHARS": 620
}
```

* OpenAI 호환 `/v1/embeddings` 엔드포인트라면 사내 vLLM 서버, OpenAI, OpenRouter 모두 그대로 쓸 수 있습니다.
* E5 계열 모델처럼 `query: `, `passage: ` 접두사가 필요한 경우 `QUERY_PREFIX`, `PASSAGE_PREFIX`에 지정하고, 접두사가 필요 없는 모델이면 빈 문자열(`""`)로 두면 됩니다.

## 4. 원본 `davidliuk/graph-of-skills`와의 차이

| 항목 | 원본 `graph-of-skills` | `skills-hub` 내장 Router (`lib/router.mjs`) |
| :--- | :--- | :--- |
| 실행 환경 | Python, `fast-graphrag`, `hnswlib` (C++ 빌드 필요) | Node.js 내장 기능만 사용 (외부 패키지 0개) |
| 그래프 구축 | LLM 2회 호출로 입출력 스키마와 4종 관계 라벨링 | 규칙 기반 `depends_on`과 임베딩 기반 `related_to` (LLM 불필요) |
| 검색 방식 | 하이브리드 시드 + 역방향 Personalized PageRank | 하이브리드 시드 + 의존성/유사도 가중 전파 |
| 적합한 규모 | 수백에서 수천 개 대규모 스킬 라이브러리 | 개인과 팀 단위 `skills-hub` (10~500개) |
