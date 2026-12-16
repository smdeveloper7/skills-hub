---
name: docs-viewer-api
description: Docs Viewer 문서함의 게시글(HTML, PDF 문서)을 API로 등록, 목록 조회, 검색, 본문 교체, 이름·순서·열람 설정 변경, 이동, 삭제(숨김), 복구할 때 사용한다. "문서함에 이 ZIP 올려줘", "Docs Viewer에서 공지 찾아줘", "기존 게시글을 새 HTML로 바꿔줘" 같은 요청에 적용한다.
---

# Docs Viewer 게시글 관리

게시글 한 건은 문서 한 건이다. PDF는 한 파일로 올린다. HTML에 이미지, CSS, JS가 함께 있으면 ZIP 한 개로 묶는다. 작업 결과는 문서 ID를 기준으로 확인한다.

## 접속과 권한

- [설정 예시](config.example.json)와 같은 형식의 `~/.secrets/skills/docs-viewer-api.json`에서 서버(`viewer_url`), Docs Viewer 저장소(`repo_dir`), 프로젝트별 프로필(`projects`)을 읽는다. `VIEWER_URL`, `DOCS_VIEWER_REPO` 환경 변수가 있으면 우선한다. 경로의 `~`는 사용자 홈으로 확장한다.
- 아래 경로 앞에 `{viewer_url}/api/v1`을 붙인다. 원격 서버는 HTTPS를 사용한다. 서버 주소는 경로 없이 지정한다.
- **로그인 세션**으로 `GET /auth/me`를 호출한다. 멤버는 권한이 있는 문서를 조회할 수 있다. `admin=true`이면 등록, 변경, 숨김, 복구도 가능하다. 쿠키 인증으로 쓰기 요청을 보낼 때는 로그인한 뷰어와 같은 출처에서 호출한다. 브라우저가 세션 쿠키와 `Origin`을 처리하도록 한다.
- **프로젝트 토큰**은 `Authorization: Bearer <UPLOAD_TOKEN>`으로 해당 프로젝트의 `/uploads` 계열에만 사용한다. 이 토큰으로 목록 조회, 검색, PATCH, 문서 삭제는 할 수 없다. 토큰만 있으면 설정된 프로젝트 ID와 사용자가 지정한 폴더 ID로 신규 등록할 수 있다.
- 세션이 필요하면 해당 뷰어의 Google 로그인을 사용한다. 쿠키나 토큰을 채팅에 붙여 넣도록 요청하거나 로그에 출력하지 않는다. 업로드 프로필의 서버 또는 프로젝트가 대상과 다르면 중단한다.

## 프로젝트별 업로드 키

- [설정 예시](config.example.json)의 `projects` 배열에 프로젝트별 `name`, `project_id`, `upload_profile`을 등록한다. 이름은 선택에 쓰고 최종 대상은 문서함의 프로젝트 ID로 확인한다. 이름을 변경하면 로컬 목록도 갱신한다.
- 관리자 화면의 **API 토큰**에서 해당 프로젝트에 발급한 토큰을 로컬 프로필에만 저장한다. 예를 들어 `~/.secrets/skills/docs-viewer-api/training.env`의 내용은 다음과 같다. 실제 키를 스킬 폴더, Git, 로그, 명령줄 인수에 넣지 않는다.

```dotenv
VIEWER_URL=https://viewer.example.org
VIEWER_PROJECT_ID=11111111111111111111111111111111
UPLOAD_TOKEN=<해당 프로젝트의 업로드 토큰>
```

- [업로드 도우미](scripts/upload_project.py)는 `--project`에 지정한 이름(대소문자 무시, 전체 일치) 또는 ID로 프로필을 선택한다. 이름이 중복되면 ID를 사용한다. 알 수 없는 프로젝트나 잘못된 프로필은 다른 키로 대체하지 않는다.
- `DOCS_VIEWER_PROFILE`은 선택한 프로젝트의 프로필 경로만 일시적으로 바꾼다. 기존 단일 `upload_profile` 설정은 `projects`가 없을 때 ID로만 선택한다. 프로필의 주소와 ID가 모두 일치해야 한다. `UPLOAD_TOKEN` 환경 변수나 저장소의 기본 `.env.upload`로 대체하지 않는다.
- `repo_dir`에서 아래 명령을 사용한다. `<skill>`은 현재 SKILL.md가 있는 폴더의 절대 경로로 바꾼다. 두 명령 모두 로컬 파일만 읽으며 토큰의 만료나 회수 여부는 판정하지 않는다.

```sh
uv run --project backend python "<skill>/scripts/upload_project.py" --list
uv run --project backend python "<skill>/scripts/upload_project.py" --project "Training" --check
```

## 대상 찾기

1. 토큰으로 신규 등록할 때는 로컬 목록에서 프로젝트를 선택한다. 로그인 세션에서는 `GET /projects`로 프로젝트를 찾고 `GET /projects/{project_id}/tree`의 평면 배열에서 `kind`, `id`, `parent_id`를 따라 경로를 맞춘다. 루트의 `parent_id`는 `null`이다. Drive ID와 문서함 ID를 구분한다.
2. 게시글은 `kind=document`다. `/view/{id}#위치` 링크가 있으면 문서 ID만 추출한다. 이름이 같으면 전체 경로를 대조한다. 후보가 여러 개 남으면 경로와 ID를 보여 주고 대상을 확인한다.
3. 변경 직전에 서버, 프로젝트, 폴더, 대상 문서와 바뀔 내용을 제시하고 실제 데이터 변경에 대한 승인을 확인한다. 같은 작업을 이미 승인받았으면 다시 묻지 않는다. 업로드는 세션 생성부터 DB에 기록된다.

| 조회 목적 | 요청 |
| --- | --- |
| 프로젝트별 문서 목록 | `GET /documents?project_id={project_id}` (최근 수정순 최대 500건) |
| 파일명과 HTML 제목·본문 검색 | `GET /search?project_id={project_id}&q={검색어}&limit=100` (검색어 URL 인코딩, 최대 500건) |
| 문서 정보 확인 | `GET /documents/{id}` |
| PDF 또는 HTML 읽기 | `GET /documents/{id}/content` (묶음 문서는 같은 출처로 리디렉션) |
| 원본 받기 | `GET /documents/{id}/download` (단일 PDF, HTML 또는 ZIP) |

## 등록

PDF는 `.pdf` 원본을 그대로 전송한다. 여러 PDF를 독립 문서로 등록하려면 파일마다 업로드한다. PDF 응답은 `format=pdf`이며 문서 URL 뒤에 `#page=2`를 붙이면 2쪽으로 열린다. PDF는 파일명으로 검색하며 본문 색인은 제공하지 않는다. PDF도 기존 이름과 폴더, 문서 ID를 확인한 뒤 같은 형식으로 덮어쓴다.

HTML에 상대 경로로 연결된 파일이 있으면 폴더 구조를 유지한다. ZIP 최상위에는 `index.html`, `index.htm` 또는 HTML 한 개가 필요하다. 여러 게시글을 따로 등록하려면 각각 업로드한다. 폴더 한 개를 CLI에 전달하면 문서 한 건으로 묶인다.

토큰으로 등록할 때는 로컬 목록과 `--check` 결과로 대상을 먼저 확인한다. 승인 후 같은 프로젝트를 지정해 다음처럼 실행한다. 루트라면 `--folder`를 생략한다. 폴더 이름만 알고 ID를 모르면 로그인 세션에서 프로젝트 트리를 조회한다.

```sh
uv run --project backend python "<skill>/scripts/upload_project.py" "안내.html" --project "Training" --folder "<folder_id>" --agent Codex
```

도우미는 선택한 프로필, 서버, 프로젝트 ID를 `cli/upload.py`에 전달한다. 프로필이 없는 프로젝트는 권한이 있는 관리자 세션으로 등록할 수 있다.

기본값은 열람 허용이다. 처음부터 비활성으로 올리려면 `--disabled`를 붙인다. 관리자 세션이나 HTTP 클라이언트로 직접 등록할 때도 같은 순서를 따른다.

1. `POST /uploads`에 아래 JSON을 보낸다. `size`와 `sha256`은 **전송할 파일 전체**의 실제 바이트 수와 SHA-256 소문자 64자리로 계산한다. 응답(201)의 `id`는 업로드 세션 ID다.
2. 응답의 `part_size` 단위로 파일을 나눠 `0`부터 `parts - 1`까지 `PUT /uploads/{session_id}/parts/{n}`에 원본 바이트를 보낸다. 헤더는 `Content-Type: application/octet-stream`이다.
3. `POST /uploads/{session_id}/complete`의 응답에서 **문서 ID**인 `id`와 `project_id`, `parent_id`, `name`을 확인한다. 완료 응답에 없는 공개 상태는 추정하지 않는다.

아래 요청은 프로젝트 루트에 줄바꿈 없는 `<p>Hi</p>`를 등록하는 예시다. 실제 파일에 맞게 크기와 해시를 바꾼다.

```json
{
  "project_id": "<project_id>",
  "parent_id": null,
  "name": "안내.html",
  "size": 9,
  "sha256": "9c655e84ab91015eed7670dfbb369ffdc31f6efe04ef8bad2615cab6b9e63ca6",
  "enabled": true,
  "overwrite": false,
  "agent": "Codex",
  "note": ""
}
```

전송이 끊기면 같은 인증으로 `GET /uploads/{session_id}`를 조회한다. `complete`면 `document_id`를 확인하고 끝낸다. `pending`이고 해시가 같으면 `received`에 없는 조각부터 보낸다. CLI에서는 동일한 원본에 `--resume <session_id>`를 붙인다. `DELETE /uploads/{session_id}`는 미완료 업로드 취소에만 쓴다.

## 수정과 삭제

관리자 세션에서 `GET /documents/{id}`로 현재 값을 먼저 확인한다. 다음 요청 중 사용자가 지정한 작업만 실행한다.

| 작업 | 요청 | JSON 예시 또는 결과 |
| --- | --- | --- |
| 이름 변경 | `PATCH /documents/{id}` | `{"name":"새 안내.html"}` · Drive 이름도 바뀐다. 단일 파일은 기존 PDF 또는 HTML 확장자를 유지한다. |
| 열람 중지 | `PATCH /documents/{id}` | `{"enabled":false}` · 다시 허용하려면 `true` |
| 정렬 순서 변경 | `PATCH /documents/{id}` | `{"position":3}` |
| 같은 프로젝트 안에서 이동 | `POST /documents/{id}/move` | `{"parent_id":"<folder_id>"}` · 루트로 이동할 때는 `null` |
| 삭제 | `DELETE /documents/{id}` | `hidden=true`로 숨긴다. Drive 원본은 남으며 영구 삭제 API는 없다. |
| 복구 | `POST /items/{id}/restore` | 본문 없이 호출한다. `hidden=false`를 확인한다. |

**본문 또는 HTML 제목 교체**는 기존 프로젝트, 폴더, 이름, 파일 형식을 확인한 후 `overwrite=true`로 다시 업로드한다. CLI에서는 `--overwrite --name "<기존 업로드 이름>"`을 쓴다. 단일 파일은 기존 파일명, 묶음은 기존 문서명에 `.zip`을 붙인다. 예를 들어 문서명 `실습`은 `실습.zip`으로 올린다.

- `PATCH`는 `name`, `enabled`, `position`만 받는다. `title`은 HTML의 `<title>`에서 추출한다. 메모를 유지하려면 재업로드 때 기존 `note`를 명시한다. 생략하면 비워진다.
- 덮어쓰기는 같은 경로와 이름을 기준으로 동작한다. 대상이 없으면 새 문서가 생길 수 있다. 기존 ID와 경로를 확정하지 못했다면 실행하지 않는다. 기존 문서의 열람 설정은 유지되지만 ZIP에 포함된 첨부 파일은 다시 활성화된다. 비활성 첨부가 있는지 `GET /documents/{id}/files`로 확인하고 영향이 있으면 승인 범위에 포함한다.
- 수정 후 동일 ID의 상세 정보를 다시 읽어 요청한 필드와 본문을 검증한다. 관리자에게는 숨긴 문서도 보인다. 멤버 노출 여부는 프로젝트 트리의 `visible`로 확인한다. 상위 폴더와 프로젝트 설정도 영향을 준다.

## 실패 처리와 보고

- `401`은 로그인 또는 토큰, `403`은 관리자 여부와 인증 방식, 요청 출처를 확인한다. `404`만으로 삭제 성공을 판단하지 않는다. `410`은 업로드 기한 만료이므로 기존 작업이 완료되지 않았는지 확인한다.
- `409`는 동명 항목, Drive 변경, 전송 상태를 확인한다. 임의로 덮어쓰기나 동기화로 전환하지 않는다. `413`은 크기, `422`는 입력 필드, 해시와 ZIP 구조를 확인한다. 결과가 불확실하면 재요청 전에 세션이나 문서를 다시 조회한다.
- 결과는 프로젝트와 폴더 경로, 문서명, 확인한 변경 사항, `{viewer_url}/view/{id}`로 간단히 전달한다. 숨겼다면 원본 보존 여부와 복구 방법을 안내한다. 요청 없이 공개 공유 링크를 발급하지 않는다.
