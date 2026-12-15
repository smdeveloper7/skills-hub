---
name: langflow-release
description: NIPA Langflow flow 를 dev → prod 로 옮기는 infra `release:flow` 실행 링크(GitLab Run pipeline)를 WF3 · WF4 기준으로 바로 준다. "langflow 배포", "flow 배포 링크", "WF3 WF4 prod 반영", "release:flow 링크 줘" 같은 요청에 사용. 파이프라인은 사용자가 직접 누른다.
---

# langflow-release — WF3 · WF4 flow 를 prod 로 옮기는 링크

NIPA ax-flow 의 flow 는 코드 배포(`TARGET=release`)로 안 옮겨진다. infra 파이프라인 `release:flow`(`TARGET=flow-release`)가
dev Langflow 의 **프로젝트(폴더)** 를 prod 에 같은 id 로 덮어쓴다(dev 판이 이긴다). `FLOW_PROJECT` 에 넣은 프로젝트만 옮기고
다른 프로젝트(WF1 · WF2 · WF5 …)는 건드리지 않는다. **`FLOW_PROJECT` 를 비우면 전 프로젝트가 나가니 링크는 항상 값을 채운다.**

## 대상 및 환경 설정 (`~/.secrets/skills/langflow-release.json`)

- 프로젝트별 ID, 로컬 `infra` 저장소 경로(`infra_repo_dir`), GitLab 파이프라인 기본 주소(`gitlab_pipeline_base`)는 저장소 밖 `~/.secrets/skills/langflow-release.json`(양식: `config.example.json`) 또는 환경변수(`LANGFLOW_INFRA_DIR`, `LANGFLOW_PIPELINE_BASE`)에서 읽는다.
- 인자가 없으면 기본 작업판 둘(`wf3` · `wf4`). `(NIPA)` 판은 요청할 때만 넣는다.
- 같은 이름 프로젝트가 prod 에 있으면 `project_name_conflict` 로 막히므로, 이름을 넘겨받는 경우는 기존 프로젝트를 먼저 따로 반영한다.

## 절차

1. infra main 이 프로젝트 여럿(`,` 구분)을 받는지 본다(MR `feat/flow-release-multi-project` 머지 여부). 읽기만 한다.
   Bash · PowerShell 어디서나 아래 두 줄을 차례로 돌리고, 둘째 출력에 `split_projects` 가 있으면 `multi`, 없으면 `single`.
   fetch 가 실패하면(네트워크 · 샌드박스) `single` 로 본다 — 따로 링크는 머지 전후 모두 동작한다.

   ```
   git -C <infra_repo_dir> fetch -q origin main
   git -C <infra_repo_dir> show origin/main:ansible/playbooks/files/flow_release.py
   ```

2. 링크를 만든다. 기본 주소 `B = <gitlab_pipeline_base>` (`~/.secrets/skills/langflow-release.json` 또는 `LANGFLOW_PIPELINE_BASE`)
   - 미리 보기: `B&var[FLOW_PROJECT]=<값>&var[FLOW_APPLY]=false` — prod flow 는 안 바뀌고 옮길 목록만 job 로그에 나온다.
   - 반영: `B&var[FLOW_PROJECT]=<값>` — 바로 prod 에 쓴다.
   - `multi` 면 `<값>` = id 를 `,` 로 이은 것 하나(링크 2개). `single` 이면 프로젝트마다 따로(WF3 미리 보기 · 반영, WF4 미리 보기 · 반영 = 4개).
   - 구분자는 URL 에서 `,` 만 쓴다(`;` 는 쿼리 구분자로 잘릴 수 있다).

3. 아래 형식으로 답한다. 링크는 코드 블록이 아니라 그대로 눌리게 쓴다.

   ```
   WF3 · WF4 flow → prod (release:flow)
   1) 미리 보기: <링크>
   2) 반영:     <링크>
   ```
   그리고 짧게:
   - Run pipeline 화면에서 값이 채워진 것을 보고 **Run** → `release:flow` job 로그를 본다.
   - 미리 보기 목록에서 확인할 것: `[다름 → dev 판으로]` 는 prod 를 덮는다(prod 에서만 고친 것도 사라짐). `[dev 에 새로 생김]` 에
     `[TEST-…]` · `[시험]` · `(backup)` 처럼 dev 에만 둔 시험 flow 가 섞여 prod 에 생기는지. `[막힘]` 이 있으면 그 프로젝트는 안 써진다
     (이유: plaintext_secret · name_conflict · missing_ref 등 — infra `site/agent/flow-release.md`).
   - 되돌리기 백업: prod 서버 `/root/flow-release/<job id>/prod-before/<프로젝트 id>.json`.
   - 새 컴포넌트를 쓰는 flow 면 ax-flow 앱을 먼저 `TARGET=release` 로 내보낸 뒤 이 job 을 돌린다.

## 하지 말 것

- 파이프라인을 API 로 직접 만들거나 job 을 누르지 않는다 — 운영 반영은 사용자가 링크로 직접 한다.
- `FLOW_PROJECT` 를 비운 링크를 주지 않는다.
- 토큰 · 비밀번호를 링크나 답변에 넣지 않는다(이 링크에는 필요 없다).
- 프로젝트 id 가 의심되면(job 로그에 "프로젝트를 못 찾았다") dev 프로젝트 목록을 읽기 전용으로 다시 조회해 표를 고친다
  (`flow/.env` 의 `LANGFLOW_BASE` · `LANGFLOW_API_KEY` 를 메모리로만 읽어 `GET /api/v1/projects/`).
