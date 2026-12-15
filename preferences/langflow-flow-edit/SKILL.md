---
name: langflow-flow-edit
description: Langflow(dev/prod) 플로우의 커스텀 컴포넌트를 수정·추가·교체할 때 사용. 코드 변경으로 입출력 포트가 바뀌거나 도구 모음(tools 출력) 노드를 만들 때, MCP로 연결이 안 되거나 "Build error"가 날 때, 다른 플로우의 컴포넌트 변경을 옮겨 반영할 때, 실행 trace(LangWatch RECORD) 적재·표시를 확인하거나 고칠 때.
---

# Langflow 플로우 컴포넌트 수정

아래에서 `$SKILL`은 이 스킬 폴더다(Claude Code는 `~/.claude/skills/langflow-flow-edit`). 스크립트는 Python 표준 라이브러리만 쓴다.

## 1. 수단 선택

| 작업 | 수단 | 장점 |
|---|---|---|
| 플로우 목록·조회, 값 변경(프롬프트·스키마·모델 설정), 기존 포트끼리 연결, 실행 | Langflow MCP | 스크립트 없이 도구 호출 한 번으로 끝난다. 노드 단위로 바꾸므로 JSON 전체를 덮어쓸 위험이 적다. `connect_components`가 타입을 검사하고, `get_component_output`으로 노드별 출력을 본다 |
| 코드 변경으로 입력·출력 포트가 바뀜, 사용자 정의 컴포넌트 노드 추가, 도구 모음 노드 | REST (`lf.py`) | 서버 빌드로 포트 목록까지 새로 만든다. 기존 값·ID·위치를 유지하고, 저장 전 동시 수정과 저장 후 결과를 확인한다 |
| 실행 실패 원인 확인 | REST (`lf.py run`) | 서버 오류와 traceback 원문을 보여 준다. MCP `validate_flow`·`run_flow`는 "Build error"나 "False"만 보여 준다 |

포트가 바뀌는 변경은 MCP로 하지 않는다. 이유는 다음과 같다.

- 포트는 노드 양옆의 연결 구멍이고, 코드의 `inputs`·`outputs` 목록이 곧 포트다. 항목을 추가·삭제하거나 이름·타입을 바꾸면 포트가 바뀐다(예: `Output(name="tools", types=["Tool"])` 추가). 함수 안 로직만 고치는 것은 포트 변경이 아니다.
- 플로우 JSON의 노드에는 `code`(코드 글자)와 `template`·`outputs`(서버가 코드를 빌드해 만든 포트 목록)가 따로 저장된다. 화면과 연결 검사는 저장된 포트 목록을 본다.
- 화면에서 코드를 고치고 Save하면 `/custom_component`로 빌드해 노드를 통째로 바꾼다. MCP `configure_component`는 빌드 없이 `code` 값만 바꾸므로 새 포트가 생기지 않고, 그 포트로 연결하는 `connect_components`도 실패한다.
- MCP `add_component`는 서버에 등록된 기본 타입만 이름으로 추가한다. 사용자 정의 컴포넌트는 목록에 없다. `update_flow_from_spec`도 타입 이름으로만 노드를 적으므로 사용자 정의 노드가 있는 플로우에 쓰지 않는다.
- `lf.py`의 `build` → `rebuild_node` → `publish`가 화면이 하는 일을 대신한다.

## 2. 설정

### 서버와 키

| 대상 | 주소 | 쓰는 법 |
|---|---|---|
| dev (기본) | `LANGFLOW_DEV_BASE` | 그대로 |
| prod | `LANGFLOW_PROD_BASE` | CLI `--prod`, 환경변수 `LANGFLOW_TARGET=prod`, 스크립트 `lf.use('prod')` |

- 값은 `~/.secrets/skills/langflow-flow-edit.json`에 둔다. 처음이면 `$SKILL/config.example.json`을 복사해 채운다(기존 `$SKILL/.env`도 하위 호환). Langflow 키는 각자 본인 계정으로 발급한다.
  `LANGFLOW_DEV_BASE` · `LANGFLOW_DEV_API_KEY` · `LANGFLOW_PROD_BASE` · `LANGFLOW_PROD_API_KEY`(prod는 필요한 사람만) · `LANGWATCH_ENDPOINT` · `LANGWATCH_API_KEY`
- 우선순위: 프로세스 환경변수 > `~/.secrets/skills/langflow-flow-edit.json` > `$SKILL/.env`. prod 키가 없어도 dev 키로 대신하지 않는다.
- 키 값은 출력·문서·커밋·답변에 넣지 않는다. 시크릿 파일은 저장소 밖(`~/.secrets/skills/`)에 둔다. 오류 메시지는 `lf.redact`로 가린다.
- 확인: `python $SKILL/lf.py ping` (prod는 `--prod ping`). 회사 SSO로 넘어가면 접근 경로 문제이고, 403 `Invalid API key`면 키 문제다.

### dev에서 고치고 prod는 읽기만

- 고치는 곳은 dev다. prod 반영은 infra `release:flow`(스킬 `langflow-release`)로 한다. release 때 dev 판이 prod를 덮으므로 prod에서만 고친 내용은 사라진다.
- `lf.py`는 prod에 GET 외 요청(PATCH 저장, run 실행, custom_component 빌드)을 `LANGFLOW_PROD_WRITE=1`일 때만 보낸다. 사용자가 이번 요청에서 운영 직접 수정·실행을 명시했을 때만 켜고, 그때도 `get` 백업을 먼저 받는다. dev 접근이 실패했다고 prod로 바꾸지 않는다.

### MCP 연결

MCP 도구를 쓰기 전에 연결된 서버를 확인하고, 없거나 prod면 에이전트가 dev로 등록한다.

- MCP 서버는 에이전트가 시작할 때 설정 파일을 읽어 별도 프로세스로 뜨고, 설정의 `env`를 환경변수로 받는다. 설정을 고치면 에이전트를 다시 시작해야 반영되니 사용자에게 재시작을 요청한다.
- MCP에는 prod 쓰기 차단이 없다. 항상 dev로 둔다.
- 값: 실행 `uvx --from lfx lfx-mcp`, `LANGFLOW_SERVER_URL`은 `.env`의 `LANGFLOW_DEV_BASE`, `LANGFLOW_API_KEY`는 `LANGFLOW_DEV_API_KEY`. 키는 파일에서 읽어 설정 파일에만 쓰고 명령행 인자에 넣지 않는다.
- Claude Code: 설정은 `~/.claude.json`의 `mcpServers.langflow`(전역)와 `projects.<경로>.mcpServers.langflow`(폴더별, 같은 이름이면 이쪽이 우선)다.
  - 확인: `python $SKILL/lf.py mcp`. 모든 항목이 `server=dev key=dev`여야 한다.
  - 등록·교체: `python $SKILL/lf.py mcp-set dev`. 원본은 `~/.claude.json.bak-mcp`에 남는다.
  ```json
  "mcpServers": { "langflow": { "type": "stdio", "command": "uvx", "args": ["--from", "lfx", "lfx-mcp"],
    "env": { "LANGFLOW_SERVER_URL": "<LANGFLOW_DEV_BASE>", "LANGFLOW_API_KEY": "<LANGFLOW_DEV_API_KEY>" } } }
  ```
- Codex: 설정은 `~/.codex/config.toml`이다. `[mcp_servers.langflow]`가 없거나 주소가 prod면 파일을 백업하고 아래 내용을 넣는다. 다른 항목은 건드리지 않는다.
  ```toml
  [mcp_servers.langflow]
  command = "uvx"
  args = ["--from", "lfx", "lfx-mcp"]
  env = { LANGFLOW_SERVER_URL = "<LANGFLOW_DEV_BASE>", LANGFLOW_API_KEY = "<LANGFLOW_DEV_API_KEY>" }
  ```
- 재시작 뒤에도 langflow 도구가 안 보이면(Claude Code는 ToolSearch `+langflow` 결과 없음) 등록 누락, `uvx` 미설치, 서버 다운 중 하나다. `lf.py ping`으로 서버부터 본다. MCP가 없어도 `lf.py` 작업은 된다.

## 3. 절차

작업 스크립트는 작업 폴더의 `temp/<작업명>/`에 두고 `lf.py`를 import한다.

```python
import sys, os; sys.path.insert(0, os.path.expanduser('~/.claude/skills/langflow-flow-edit'))
import lf            # 기본 dev. prod를 읽을 때만 lf.use('prod')
```

1. 백업: `python $SKILL/lf.py get <flow_id> temp/<작업명>/backup.json`
2. 비교: 다른 플로우의 변경을 옮길 때는 `lf.py codes <flow_id>`로 양쪽 노드별 코드 해시를 비교해 달라진 컴포넌트만 고른다.
3. 빌드 검사: `lf.py build <component.py>`. 실패하면 서버 traceback 원문이 나온다.
4. flow JSON 준비(`base = lf.get_flow(id)`, `data = copy.deepcopy(base['data'])`)
   - 일반 컴포넌트는 `lf.rebuild_node(node, code)`로 교체한다. ID·위치·입력값·DB 설정은 유지되고, 없어진 필드는 정리된다.
   - Agent 노드는 재빌드하지 않는다. 모델 설정이 날아갈 수 있으니 `template['code']['value']`와 필요한 값만 바꾼다.
   - 도구 모음 노드는 빌드 결과의 `tools_metadata`를 `lf.tools_metadata_field(code)`로 채운다. `database_config`와 `_frontend_node_*` 필드는 같은 플로우의 다른 노드에서 복사한다. `data['selected_output'] = 'tools'`로 두고, 연결선은 `lf.make_edge(..., 'tools', ['Tool'], agent_id, 'tools', ['Tool'])`로 만든다.
   - 옛 노드와 그 연결선은 지운다. 마지막에 `lf.broken_edges(data)`로 끊긴 연결선이 없는지 본다.
   - 검토용으로 `lf.masked(data)`(코드·비밀값 제거)를 저장한다.
5. 저장: `lf.publish(id, base, data)`. 준비한 뒤 다른 곳에서 플로우가 바뀌었으면 저장하지 않고, 저장 후 다시 읽어 비교한다.
6. 실행 확인
   - `lf.run(id, "안녕")`으로 도구 없이 답하는지 본다.
   - 실제 분석 요청을 한 번 실행한다.
   - MCP `get_component_output`으로 Tool Results에 도구 호출 기록이 남는지 본다.

## 4. 도구 모음 컴포넌트 규칙 (WF3 분석 에이전트)

- 구조는 `TOOLS` 목록, pydantic 인자 스키마, `StructuredTool.from_function(args_schema=..., coroutine=메서드)`다. 출력은 `Output(name="tools", method="build_tools", types=["Tool"])` 하나이고, `build_tools`는 `self.to_toolkit()`을 반환한다. `_update_template`에서 `tools_metadata`를 채운다.
- 도구 실행 기록은 `sys.modules`의 공유 저장소에 `(user_id, graph.run_id)` 키로 남긴다. Tool Results 컴포넌트는 같은 저장소 이름을 읽어야 하므로, 이름을 바꾸면 양쪽을 함께 바꾼다.
- Request Context·Catalog는 요청 상태용 공유 저장소를 쓴다. 도구 기록 저장소와 섞지 않는다.

## 5. 함정

- `typing.Literal` 금지. pydantic 필드에 쓰면 lfx 동적 로더가 `is not fully defined`로 빌드에 실패하고, 플로우 전체가 원인 표시 없는 "Build error"가 된다. `str`로 받고 코드에서 검증한다. `datetime` 같은 전방 참조는 `model_rebuild(_types_namespace=...)`를 쓴다.
- `/custom_component`는 빌드만 한다. 저장하려면 PATCH까지 해야 한다.
- 연결선 handle 문자열은 JSON의 `"`를 `œ`로 바꾼 형식이다(`lf.handle`). `sourceHandle.dataType`은 노드 `data.type`(빌드 결과 타입)과 같아야 한다.
- 템플릿에 남은 옛 필드는 실행을 막지 않지만 화면을 헷갈리게 한다. 재빌드하면 정리된다.
- MCP로 코드만 바꾼 노드는 재빌드 전까지 화면의 포트와 실제 코드가 다르다.

## 6. 실행 trace (LangWatch RECORD)

WF3는 WF1(공정최적화)과 같은 방식으로 trace를 적재한다. 개념과 검증 결과는 nipa 작업 폴더의 `docs/trace/README.md`, RECORD 필드 계약은 `docs/trace/workflow_trace_cases.md`에 있다. 아래 백엔드 경로는 ax-flow 저장소 기준이다.

- 적재 대상은 백엔드가 정한다. `backend/src/agent_flow/trace_slim.py`의 `WF3_FLOW_IDS`(WF3 메인, A1~A4)에 든 flow는 한 trace로 묶이고, 루트 span metadata에 RECORD 키별로 저장되며, span은 workflow·llm·tool만 남는다. 새 단독 에이전트 flow를 만들면 이 목록에 id를 넣어 MR과 배포를 거친다. Run Flow로만 불리는 노드(A5 Aggregator)는 부모를 따르므로 넣지 않는다.
- `workflow_code`는 `nipa_trace/export.py`의 `_workflow_code()`가 정한다. WF1·WF3 id 목록을 먼저 보고, 없으면 `scenario_group_id`(일반 실행은 flow 이름) 앞의 `WF숫자`를 쓴다. flow 이름을 WF3로 바꿀 필요는 없다.
- 배포: ax-flow main에 머지하면 infra 저장소 파이프라인이 생기고, `deploy:agentflow` job의 ▶를 수동으로 눌러야 EC2에 반영된다.
- 컴포넌트 쪽은 `runtime.active_run()`만 부르면 된다. 평가 API 문맥이 없으면 백엔드가 일반 실행 문맥(`current_run`)을 찾아 준다. RECORD 역할명은 코드의 `_wf3_trace_role`("Supervisor", "A1"…"A5")이다.
- span `metadata.agent_role`은 노드 표시 이름이 아니라 컴포넌트 클래스의 `display_name`이다. 에이전트 코드는 노드마다 복사본이므로 클래스 이름은 두고 `display_name`만 에이전트별로 쓴다(WF3 Supervisor, A1 수집상태 분석 … A5 결과 취합). 다른 에이전트 코드를 옮겨 올 때 `display_name`과 `_wf3_trace_role` 두 줄을 그 에이전트에 맞게 바꾼다.
- RECORD `agent_id`는 `flow_id:노드ID`다. A1과 A3는 노드 id가 같아서(`Agent-B09F9`) flow id로 구분한다.
- 루트 metadata 키 하나의 한도는 약 250KB다. WF3 에이전트 한 번 호출에 `agents`가 약 97KB이므로, 여러 에이전트를 부르는 요청은 한도를 확인한다. 넘으면 `record_key_over_limit` 이슈가 남고 LangWatch에서 잘린다.
- 확인
  - 평가 API `POST /api/v1/nipa/run/{flow_id}`(body `nipa`: run_kind·scenario_group_id·balance_class)는 응답에 RECORD와 trace id를 준다. 평가 API는 WF1도 별도 RECORD trace로 저장하므로, WF1과 구조를 비교할 때는 일반 실행(`/api/v1/run`) trace를 쓴다.
  - 일반 실행은 trace id를 돌려주지 않는다. `python $SKILL/find_traces.py <session_id>`로 찾는다(`--days N`으로 기간 지정).
  - trace 하나 받기: `python $SKILL/find_traces.py --trace <trace_id> out.json`. LangWatch API를 `.env`의 `LANGWATCH_ENDPOINT`·`LANGWATCH_API_KEY`로 직접 부른다(읽기 전용).
- 서버 파일을 직접 바꾸는 핫패치는 하지 않는다. `custom_component`로 서버 소스를 덮으면 재배포 때 사라지고 권한에도 막힌다. 백엔드 변경은 ax-flow 브랜치, MR, 배포 순서로 한다.
