"""Resolve a Docs Viewer project locally, then delegate to the existing upload CLI."""

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

CONFIG = Path.home() / ".secrets/skills/docs-viewer-api.json"


def select_project(projects, selector):
    key = selector.strip().casefold()
    matches = [
        row
        for row in projects
        if key in (row["name"].strip().casefold(), row["project_id"].casefold())
    ]
    if not key or not matches:
        raise ValueError("등록된 프로젝트가 없습니다. --list로 이름과 ID를 확인하세요.")
    if len(matches) != 1:
        raise ValueError(
            "같은 이름의 프로젝트가 여러 개입니다. 고유한 프로젝트 ID를 지정하세요."
        )
    return matches[0]


def resolve(cfg, selector):
    projects = cfg.get("projects", [])
    if projects:
        row = select_project(projects, selector)
    else:
        # Old single-profile configs can only be selected by the exact project ID.
        row = {"project_id": selector, "upload_profile": cfg.get("upload_profile")}
    pid = row["project_id"]
    path = os.getenv("DOCS_VIEWER_PROFILE") or row.get("upload_profile")
    if not path or not pid or not Path(path).expanduser().is_file():
        raise ValueError("이 프로젝트에 연결된 업로드 프로필 파일이 없습니다.")
    if os.getenv("VIEWER_PROJECT_ID") and os.environ["VIEWER_PROJECT_ID"] != pid:
        raise ValueError("VIEWER_PROJECT_ID와 선택한 프로젝트가 다릅니다.")
    url = os.getenv("VIEWER_URL") or cfg.get("viewer_url")
    if not url or not url.strip("/ "):
        raise ValueError("뷰어 서버 주소를 지정하세요.")
    return url.rstrip("/"), pid, Path(path).expanduser().resolve()


def run(args):
    cfg = json.loads(CONFIG.read_text(encoding="utf-8-sig"))
    if args.list:
        if not cfg.get("projects"):
            print("등록된 프로젝트가 없습니다. 로컬 설정의 projects 항목을 확인하세요.")
        for row in cfg.get("projects", []):
            print(row["name"], row["project_id"], sep="\t")
        return 0

    url, pid, profile = resolve(cfg, args.project)
    repo = Path(os.getenv("DOCS_VIEWER_REPO") or cfg["repo_dir"]).expanduser().resolve()
    cli = repo / "cli/upload.py"
    if not cli.is_file():
        raise ValueError("repo_dir에서 cli/upload.py를 찾지 못했습니다.")
    sys.path.insert(0, str(repo))
    from cli.upload import credentials

    # The existing CLI checks the profile against BOTH the origin and ID.
    # Pass the profile path explicitly so no ambient UPLOAD_TOKEN is selected.
    credentials(url, pid, profile)
    if args.check:
        print(f"프로필 확인 완료 (로컬 검사)  {url}  {pid}")
        return 0

    source = args.file.expanduser().resolve(strict=True)
    protected = [CONFIG, profile]
    protected.extend(
        Path(p["upload_profile"]).expanduser().resolve()
        for p in cfg.get("projects", [])
        if p.get("upload_profile")
    )
    if any(path == source or source in path.parents for path in protected):
        raise ValueError(
            "인증 파일이나 인증 파일이 포함된 폴더는 업로드할 수 없습니다."
        )
    command = [
        sys.executable,
        str(cli),
        f"--profile={profile}",
        f"--url={url}",
        f"--project={pid}",
    ]
    for option in ("name", "folder", "note", "agent", "resume"):
        value = getattr(args, option)
        if value is not None:
            command.append(f"--{option}={value}")
    for option in ("disabled", "overwrite"):
        if getattr(args, option):
            command.append(f"--{option}")
    return subprocess.run([*command, "--", str(source)], check=False).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--list", action="store_true", help="로컬에 등록된 프로젝트 목록")
    mode.add_argument(
        "--check", action="store_true", help="서버 통신 없이 설정과 프로필 대조"
    )
    mode.add_argument("file", type=Path, nargs="?", help="HTML, PDF, ZIP 또는 문서 폴더")
    parser.add_argument("--project", help="프로젝트 이름 또는 ID")
    parser.add_argument("--folder")
    parser.add_argument("--name")
    parser.add_argument("--note")
    parser.add_argument("--agent", default="Codex")
    parser.add_argument("--resume")
    parser.add_argument("--disabled", action="store_true")
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args()
    if not args.list and not args.project:
        parser.error("--project에 프로젝트 이름 또는 ID를 지정하세요.")
    if args.resume and not re.fullmatch("[a-f0-9]{32}", args.resume):
        parser.error("업로드 세션 ID를 확인하세요.")
    try:
        return run(args)
    except (KeyError, TypeError, AttributeError, OSError, json.JSONDecodeError):
        parser.error("스킬 설정, 업로드 프로필과 입력 파일 경로를 확인하세요.")
    except ValueError as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    raise SystemExit(main())
