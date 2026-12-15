"""LangWatch trace 조회(읽기 전용). ~/.secrets/skills/langflow-flow-edit.json 의 LANGWATCH_ENDPOINT · LANGWATCH_API_KEY 를 쓴다.

실행:
  python find_traces.py <session_id> ...              세션 ID(thread_id)로 trace 찾기(기본 최근 1일)
  python find_traces.py --days 7 <session_id> ...     찾는 기간(일)
  python find_traces.py --trace <trace_id> [out.json] trace 하나 받기(파일 저장 또는 요약 출력)
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lf  # noqa: E402,F401 — .env 를 읽어 환경변수로 올린다

ENDPOINT = (os.environ.get('LANGWATCH_ENDPOINT') or '').rstrip('/')
KEY = os.environ.get('LANGWATCH_API_KEY')


def call(method, path, payload=None):
    if not ENDPOINT or not KEY:
        raise SystemExit('LANGWATCH_ENDPOINT / LANGWATCH_API_KEY 가 없다. 환경변수 또는 ~/.secrets/skills/langflow-flow-edit.json 에 넣을 것(config.example.json 참고)')
    req = urllib.request.Request(ENDPOINT + path, method=method,
                                 data=None if payload is None else json.dumps(payload).encode(),
                                 headers={'X-Auth-Token': KEY, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as response:
            return json.loads(response.read() or b'null')
    except urllib.error.HTTPError as error:
        raise SystemExit(f'{method} {path} -> {error.code} {error.read().decode(errors="replace")[:300]}') from None


def search(sessions, days):
    now = int(time.time() * 1000)
    out = {}
    for session in sessions:
        body = {'startDate': int(now - days * 86400000), 'endDate': now, 'pageSize': 20,
                'filters': {'metadata.thread_id': [session]}}
        out[session] = []
        for t in call('POST', '/api/traces/search', body).get('traces') or []:
            meta = t.get('metadata') or {}
            record = meta.get('trace') if isinstance(meta.get('trace'), dict) else {}
            out[session].append({'trace_id': t.get('trace_id'),
                                 'input': str((t.get('input') or {}).get('value'))[:60],
                                 'started': (t.get('timestamps') or {}).get('started_at'),
                                 'labels': meta.get('labels'), 'workflow_code': record.get('workflow_code')})
    return out


def main(argv):
    sys.stdout.reconfigure(encoding='utf-8')
    if argv[:1] == ['--trace']:
        trace = call('GET', f'/api/traces/{argv[1]}')
        if len(argv) > 2:
            Path(argv[2]).write_text(json.dumps(trace, ensure_ascii=False, indent=1), encoding='utf-8')
            print('SAVED', argv[2], 'spans:', len(trace.get('spans') or []))
        else:
            print(json.dumps({'trace_id': trace.get('trace_id'), 'spans': len(trace.get('spans') or []),
                              'metadata keys': sorted((trace.get('metadata') or {}).keys())}, ensure_ascii=False))
        return
    days = 1
    if argv[:1] == ['--days']:
        days, argv = float(argv[1]), argv[2:]
    if not argv:
        print(__doc__)
        return
    print(json.dumps(search(argv, days), ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main(sys.argv[1:])
