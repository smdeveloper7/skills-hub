---
name: eval-fail-dataset
description: Use when NIPA 평가 결과(evaluation-files 폴더, evaluation-llm.json·execution-evidence.json·통합평가 xlsx)에서 틀린 행을 지표·유형별로 모아 LangWatch 데이터셋으로 만들거나 고칠 때. "틀린 유형별 데이터셋", "fail-types 데이터셋", "평가 id 로 오답 데이터셋", "gemma 조언·trajectory 컬럼 넣어줘", "처리방법 칸" 같은 요청.
---

# eval-fail-dataset — 평가 id 별 '틀린 유형' 데이터셋

평가 하나(평가 id)에서 fail·미평가인 (시나리오, 지표)마다 한 행을 만들어 LangWatch ax-flow-prod 에 둔다.
사용자는 이 데이터셋을 보고 `처리방법` 칸을 직접 채운다. 도구: 이 폴더의 `fail_types_dataset.py`.

## 고정 규칙

| 항목 | 값 |
| --- | --- |
| 이름 | `fail-types-<평가id 앞 8자>(<원본 데이터셋 slug들, 쉼표>)` 예 `fail-types-307bf1fe(wf3-a1)` |
| slug | 서버가 만든다. 괄호는 하이픈으로 바뀐다 → `fail-types-307bf1fe-wf3-a1` (사용자 승인된 동작) |
| 위치 | `<LANGWATCH_TARGET_PROJECT>` (`~/.secrets/skills/eval-fail-dataset.json` 또는 환경변수, 헤더 `X-Project-Id`). 원본 데이터셋 프로젝트에는 만들지 않는다 |
| 인증 | 환경변수 > `~/.secrets/skills/eval-fail-dataset.json` > `<NIPA_DIR>/.env` 의 `LANGWATCH_API_KEY`·`LANGWATCH_ENDPOINT`(조직 키, 헤더 `X-Auth-Token`). 값 출력 금지 |
| 링크 | `<LANGWATCH_DATASET_URL_TEMPLATE>` (양식: `config.example.json`) |

컬럼 10개, 이 순서(`source_row` number, `trajectory_ground_truth` json, 나머지 string):

`agent | source_row | fail_type | metric | input | expected_output | trajectory_ground_truth | gemma_조언 | output | 처리방법`

- `agent·input·expected_output·trajectory_ground_truth`: 원본 데이터셋 행 그대로. 평가 시나리오 `wf3-a1-row-N` = 원본 N번째 행(input 일치로 확인).
- `metric`: 응답정확도 · 환각발생률 · 다단계추론안정성 (· 응답일관성). 한 시나리오가 여러 지표에서 틀리면 지표마다 한 행.
- `fail_type`: 평가기 고정 보기 문구. 추론 `추론① 허용 경로 밖`·`② 금지 행동 수행`·`③ 필수 행동 누락`·`④ 입출력·상태·완료 불일치`, `추론 GT 검토 미통과`, `추론 미평가 · <사유>` / 환각 `환각② 근거 없음`·`환각② 객관적 근거와 상충` / `응답정확도① 정답과 다른 응답` / 일관성은 사유의 `①~④ …: 실패` 항목만 모아 `일관성① 결과 일관성 / 일관성② 판단 일관성` 처럼. 보기 정의는 llmops `metric_runtime/observability/reasoning_reason_choices.py`.
- `output`: 추론 → 그 실행의 실제 trajectory(LangWatch trace `spans[0].params.metadata.trajectory` 를 축약: step·tool_calls·arguments·결과 앞 300자·최종 답변, 시스템 프롬프트 제외). 응답정확도·환각 → `actual_output`.
- `gemma_조언`: 평가기(gemma) 판정 사유. 추론 = `reason` + 엑셀 '행별실제입출력'의 '평가기 사유 원문(진단용)' 의 reason, 응답정확도 = `reason`, 환각 = `reason` + 엑셀 '환각발생률 근거' 의 unsupported 주장·사유.
- `처리방법`: 비운다. 사용자가 채운다. PM 이 원인을 추정해 적고 싶으면 로컬 초안에만.

## 절차

1. **build(쓰기 없음)**: `python -X utf8 -I fail_types_dataset.py build "<evaluation-files 폴더>" <nipa/temp/작업폴더>` → `plan.json`, `초안.xlsx`, `traces/`. 출력의 이름·행 수·유형별 건수를 사용자에게 보여 준다.
2. **사용자 확인**: 이름·행 목록·포함 여부(GT 검토 미통과·미평가 행도 기본 포함)를 확인받는다. 확인 전에는 LangWatch 에 쓰지 않는다.
3. **apply**: `python -X utf8 -I fail_types_dataset.py apply <작업폴더>`
   - 같은 이름이 없으면 `POST /api/dataset`(name·columnTypes) → `POST /api/dataset/{id}/records`.
   - 있으면 `PATCH /api/dataset/{id}`(columnTypes) → 행마다 `PATCH .../records/{recordId}`. (agent, source_row, metric) 으로 맞춘다.
   - 끝에 GET 으로 이름·slug·컬럼·행 수·값을 대조해 `계획과 다른 행 0` 과 링크를 출력한다. 이 줄을 보고에 그대로 쓴다.

## 흔한 실수

- **사용자 수정 덮어쓰기**: 이미 있는 데이터셋은 사용자가 화면에서 `처리방법`·`trajectory_ground_truth` 등을 고쳐 둔다. 도구는 `처리방법·trajectory_ground_truth·expected_output·input` 에 값이 있으면 그 값을 지키고 "유지한 칸" 으로 출력한다. 직접 PATCH 스크립트를 짜면 이 처리를 빠뜨리기 쉽다.
- **source_row 타입**: 화면에서 고친 행은 `source_row` 가 문자열(`'3'`)로 돌아온다. 숫자로 맞춰 비교한다.
- **307bf1fe… 를 데이터셋 id 로 착각**: 평가 id 다. LangWatch 에서는 ax-flow-prod 실험 이름 `metric-http-<평가id>-<에이전트>` 에 들어 있다.
- **엑셀 trajectory 사용**: '추론안정성 경로비교' 의 실제 trajectory 셀은 30,000자에서 잘린다. trace 를 GET 해서 쓴다.
- **평가 파일에 없는 에이전트**: 데이터셋 이름의 괄호에는 그 평가에 실제로 들어 있는 원본 slug 만 넣는다.
