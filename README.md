# skills-hub

Antigravity, Claude Code, Codex, Agents 표준(`.agents`) 등 여러 AI 코딩 도구의 스킬을 한 곳에서 관리하는 저장소입니다. Windows, macOS, Linux에서 동작합니다.

## 빠른 시작

```bash
# 외부 스킬 설치 및 활성 provider 동기화
npx github:smdeveloper7/skills-hub install

# 전역 명령어로 등록 (이후 어느 폴더에서나 skills-hub 실행 가능)
npm i -g github:smdeveloper7/skills-hub
```

`npx`로 실행할 때 `~/skills-hub` 폴더가 없으면 저장소를 자동으로 클론한 뒤 해당 경로를 기준으로 링크를 생성합니다.

## 폴더 구조

```text
skills-hub/
├── capabilities/      # [Capability Uplift] 범용 기술 및 도구 가이드 (external.json 참조, Git 제외)
├── preferences/       # [Encoded Preference] 직접 관리하는 업무 워크플로우 (Git 관리)
├── overlays/          # capabilities 원본 위에 덧붙이는 추가 규칙 (<스킬명>.md를 sync 시 LOCAL.md로 복사)
├── providers/         # 연결할 에이전트 설정 (<id>.json 파일 추가만으로 확장)
├── bin/skills-hub.mjs # 크로스플랫폼 Node CLI (Windows Junction, macOS/Linux Symlink)
├── external.json      # capabilities/에 내려받을 외부 Git 스킬 목록
└── global.json        # 전역 동기화에서 제외할 스킬 목록 (프로젝트 전용 관리용)

~/.secrets/skills/     # Git 저장소 밖 로컬 전용 환경 설정
└── <스킬명>.json      # API 키, 개인 경로, 사내 도메인, DB ID (각 스킬의 config.example.json 참고)
```

| 구분 | 역할 | Git 추적 |
| :--- | :--- | :---: |
| `capabilities/` | 범용 기술 및 도구 가이드가 설치되는 폴더 (`install`, `update` 명령으로 관리) | X |
| `preferences/` | 직접 작성해 관리하는 업무 워크플로우 스킬 (`config.example.json` 템플릿 포함) | O |
| `overlays/` | 외부 스킬 원본을 수정하지 않고 추가 규칙만 덧붙이는 폴더 | O |
| `providers/` | 에이전트별 경로 정의 (`antigravity.json`, `claude.json`, `codex.json`, `agents.json`) | O |
| `~/.secrets/skills/<스킬명>.json` | API 키, 개인 경로, 사내 도메인 등 로컬 설정 (OS 환경변수 우선) | X (저장소 밖) |

## 사용법

### 1. 외부 스킬 설치와 업데이트 (`external.json`)
```bash
skills-hub install               # external.json 중 미설치 외부 스킬 전체 내려받기 + sync
skills-hub install <스킬명>      # 특정 외부 스킬 1개만 내려받기 + sync
skills-hub update                # 외부 스킬 전체 최신 버전으로 다시 받기 + sync
skills-hub update ui-design      # 특정 외부 스킬만 최신화
```

### 2. 전역 동기화와 켜기/끄기
```bash
skills-hub sync                  # 활성 provider 전체 동기화
skills-hub sync <스킬명>         # 특정 스킬만 동기화
skills-hub disable <스킬명>      # 전역 비활성화 (원본 유지)
skills-hub enable  <스킬명>      # 전역 다시 활성화
```

### 3. 프로젝트 전용 활성화 (현재 작업 폴더)
```bash
skills-hub use   <스킬명>        # 현재 프로젝트(.agents/skills, .claude/skills)에 연결
skills-hub use   <스킬명> --json # Antigravity용 .agents/skills.json의 include_only에 등록
skills-hub unuse <스킬명>        # 현재 프로젝트에서 해제
skills-hub project list          # 현재 프로젝트에 연결된 스킬 목록
```

### 4. Provider, 상태, 시크릿, 가져오기
```bash
skills-hub providers               # 등록된 provider(에이전트 타깃) 목록 조회
skills-hub provider disable codex  # 특정 provider 비활성화 (enable로 재활성화)
skills-hub list                    # 전체 스킬 목록 (유형, 출처, 연결 상태)
skills-hub status                  # 연결 상태, 시크릿 점검, 미등록 스킬, Git 상태
skills-hub secrets                 # ~/.secrets/skills/<스킬명>.json 누락 점검
skills-hub import <스킬명>         # 로컬 스킬을 preferences/로 통합 (--cap 옵션으로 capabilities 지정 가능)
```

## 스킬 목록 (20개)

### `preferences/` (직접 관리하는 워크플로우, 5개)
| 스킬명 | 설명 | 로컬 설정 (`~/.secrets/skills/`) |
| :--- | :--- | :--- |
| `eval-fail-dataset` | 평가 결과에서 실패 행을 유형별로 모아 LangWatch 데이터셋 생성 | `eval-fail-dataset.json` |
| `langflow-flow-edit` | Langflow 커스텀 컴포넌트 수정, 빌드, trace 조회 | `langflow-flow-edit.json` |
| `langflow-release` | Langflow dev 환경에서 prod 환경으로 배포하는 파이프라인 실행 링크 생성 | `langflow-release.json` |
| `nipa-billing` | AI 구독 결제내역 수집, 엑셀 업데이트, 회신 ZIP 생성 | `nipa-billing.json` |
| `notion-todo` | Notion 할일 및 루틴 DB 조회, 추가, 동기화, 중복 정리 | `notion-todo.json` |

### `capabilities/` (범용 기술 및 도구 가이드, 15개, `external.json` 참조)
| 스킬명 | 설명 | 출처 |
| :--- | :--- | :--- |
| `anatomy` | 기술 개념을 아이소메트릭 SVG 도식으로 시각화 | [wheresryan22/anatomy](https://github.com/wheresryan22/anatomy) |
| `chan-humanizer` | 한국어 번역체와 AI 문체 교정 | [holiday0726/chan-humanizer](https://github.com/holiday0726/chan-humanizer) |
| `diagram-design` | 아키텍처, 플로우차트, 시퀀스 다이어그램 설계 | [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) |
| `drawio-skill` | 편집 가능한 `.drawio` 다이어그램 생성과 수정 | [Agents365-ai/drawio-skill](https://github.com/Agents365-ai/drawio-skill) |
| `find-skills` | 오픈소스 에이전트 스킬 탐색과 설치 보조 | [vercel-labs/skills](https://github.com/vercel-labs/skills) |
| `frontend-design` | 프론트엔드 UI 시각 디자인 가이드 | [anthropics/skills](https://github.com/anthropics/skills) |
| `hallmark` | 웹사이트와 랜딩 페이지 디자인 가이드 | [nutlope/hallmark](https://github.com/nutlope/hallmark) |
| `herdr` | 코딩 에이전트용 터미널 멀티플렉서 Herdr 제어 | [herdrdev/herdr](https://github.com/herdrdev/herdr) |
| `humanizer` | 영문 AI 문체 교정 | [blader/humanizer](https://github.com/blader/humanizer) |
| `impeccable` | UI 디자인 검토, 다듬기, 단순화, 애니메이션 가이드 | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) |
| `kami` | 이력서, 원페이저, 슬라이드 등 문서 조판 (Kami 템플릿) | [tw93/Kami](https://github.com/tw93/Kami) |
| `officecli` | `.docx`, `.xlsx`, `.pptx` 문서 생성 및 수정용 CLI 가이드 (CLI 별도 설치 필요) | [iOfficeAI/OfficeCLI](https://github.com/iOfficeAI/OfficeCLI) |
| `product-design` | 인터랙션, 복구 가능성, 상태 설계 등 프로덕트 UX 가이드 | [mblode/agent-skills](https://github.com/mblode/agent-skills) |
| `ui-design` | React, Next, Tailwind UI 설계 및 결함 점검 가이드 | [mblode/agent-skills](https://github.com/mblode/agent-skills) |
| `ui-verification` | 포커스, 오버플로우, 테마, 성능 등 브라우저 UI 검증 | [mblode/agent-skills](https://github.com/mblode/agent-skills) |
