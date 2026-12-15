"""Langflow REST 공통 도구(dev · prod). 스크립트에서 import하거나 CLI로 사용한다.

대상 서버: 기본 dev(`LANGFLOW_DEV_BASE`). prod(`LANGFLOW_PROD_BASE`)는 CLI `--prod`,
또는 환경변수 LANGFLOW_TARGET=prod, 또는 스크립트에서 `lf.use('prod')`.
prod 에 GET 이 아닌 요청(저장 · 실행 · 빌드)은 LANGFLOW_PROD_WRITE=1 일 때만 보낸다.

키 · 주소는 `~/.secrets/skills/langflow-flow-edit.json`(config.example.json 참고, 구 .env도 호환). 프로세스 환경변수가 우선한다. prod 키는 dev 값으로 대체하지 않는다.

CLI:
  python lf.py [--prod] ping                        키 확인(누구로 로그인되는지)
  python lf.py [--prod] get <flow_id> <out.json>    플로우 전체 백업/조회
  python lf.py [--prod] codes <flow_id>             노드별 타입·코드 해시·길이
  python lf.py [--prod] build <component.py>        서버 빌드 검사: inputs/outputs 또는 오류 원문
  python lf.py [--prod] run <flow_id> "<메시지>"     실행. 실패 시 서버 오류 원문 출력
  python lf.py mcp                                  langflow MCP 가 붙는 서버·키(dev/prod) 확인
  python lf.py mcp-set [dev|prod]                   langflow MCP 를 해당 서버·.env 키로 등록/교체(기본 dev)
"""
import copy
import getpass
import gzip
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_BASE = {'dev': '', 'prod': ''}
_NAMES = ('LANGFLOW_DEV_BASE', 'LANGFLOW_DEV_API_KEY', 'LANGFLOW_PROD_BASE', 'LANGFLOW_PROD_API_KEY',
          'LANGWATCH_ENDPOINT', 'LANGWATCH_API_KEY')


SECRET_JSON = Path.home() / '.secrets' / 'skills' / 'langflow-flow-edit.json'


def _load_local_environment():
    """~/.secrets/skills/langflow-flow-edit.json(우선) 및 구 .env 를 환경변수로 올린다. 프로세스 환경변수는 덮지 않는다."""
    if SECRET_JSON.is_file():
        try:
            cfg = json.loads(SECRET_JSON.read_text(encoding='utf-8-sig'))
            if isinstance(cfg, dict):
                for name in _NAMES:
                    value = cfg.get(name)
                    if isinstance(value, str) and value.strip() and not os.environ.get(name):
                        os.environ[name] = value.strip()
        except (OSError, ValueError):
            pass
    path = HERE / '.env'
    if path.is_file():
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            name, separator, value = line.partition('=')
            name = name.strip()
            if separator and name in _NAMES:
                value = value.strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                    value = value[1:-1]
                if value and not os.environ.get(name):
                    os.environ[name] = value


_load_local_environment()

TARGET = None
BASE = None
_KEY = None


def use(target):
    """대상 서버를 dev 또는 prod 로 정한다. 키는 다음 요청 때 다시 읽는다."""
    global TARGET, BASE, _KEY
    if target not in DEFAULT_BASE:
        raise ValueError(f'target 은 dev 또는 prod: {target}')
    TARGET, _KEY = target, None
    if target == 'prod':
        BASE = os.environ.get('LANGFLOW_PROD_BASE') or DEFAULT_BASE['prod']
    else:
        BASE = os.environ.get('LANGFLOW_DEV_BASE') or DEFAULT_BASE['dev']
    BASE = BASE.rstrip('/')
    return BASE


use(os.environ.get('LANGFLOW_TARGET', 'dev').strip().lower() or 'dev')


def key():
    global _KEY
    if _KEY is None:
        if TARGET == 'prod':
            _KEY = os.environ.get('LANGFLOW_PROD_API_KEY')
        else:
            _KEY = os.environ.get('LANGFLOW_DEV_API_KEY')
        _KEY = _KEY or getpass.getpass(f'Langflow {TARGET} API key: ').strip()
    return _KEY


def redact(text):
    return str(text).replace(key(), '[redacted]') if _KEY else str(text)


def api(method, path, payload=None, timeout=180):
    if TARGET == 'prod' and method != 'GET' and os.environ.get('LANGFLOW_PROD_WRITE') != '1':
        raise RuntimeError(f'prod 에 {method} {path} 는 막혀 있다. 사용자가 운영 반영을 명시했을 때만 LANGFLOW_PROD_WRITE=1')
    req = urllib.request.Request(
        BASE + path, data=None if payload is None else json.dumps(payload).encode(),
        headers={'x-api-key': key(), 'Content-Type': 'application/json'}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw = response.read()
            if raw[:2] == b'\x1f\x8b':
                raw = gzip.decompress(raw)
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        body = error.read().decode(errors='replace')
        raise RuntimeError(redact(f'{method} {path} -> {error.code} {body[:4000]}')) from None


def get_flow(flow_id):
    return api('GET', f'/api/v1/flows/{flow_id}')


def build(code):
    """서버 lfx로 컴포넌트를 빌드해 (frontend node, 타입)을 반환. 코드 오류는 RuntimeError 원문."""
    response = api('POST', '/api/v1/custom_component', {'code': code})
    return response['data'], response['type']


def server_eval(code, expression_body):
    """서버 lfx 환경에서 SOURCE(code)를 exec한 namespace로 식을 계산해 JSON으로 받는다.

    expression_body: namespace를 받아 JSON 직렬화 가능한 값을 반환하는 파이썬 식 문자열
    예: 'namespace["action_metadata"]()'
    """
    probe = f'''import json
from lfx.custom import Component
from lfx.io import Output
from lfx.schema.data import Data
def _probe():
    namespace = {{}}
    exec(SOURCE, namespace)
    return json.dumps({expression_body}, ensure_ascii=False, default=str)
'''
    probe += '\nSOURCE = ' + repr(code) + '\n'
    probe += f'''class Probe_{uuid.uuid4().hex}(Component):
    display_name = _probe()
    outputs = [Output(name="result", display_name="Result", method="result")]
    def result(self) -> Data:
        return Data(data={{}})
'''
    data, _ = build(probe)
    return json.loads(data['display_name'])


def tools_metadata_field(code, display_name='조회 도구'):
    """도구 번들 코드의 action_metadata()로 ToolsInput 필드(dict)를 만든다."""
    return server_eval(code, 'namespace["ToolsInput"](name="tools_metadata", display_name='
                       + repr(display_name) + ', value=namespace["action_metadata"]()).to_dict()')


def carry_values(old_template, new_template):
    """재빌드한 템플릿에 기존 입력값·DB 설정·flow/folder 정보를 옮긴다. 없어진 필드는 버린다."""
    for name, field in old_template.items():
        if name.startswith('_frontend_node'):
            new_template[name] = copy.deepcopy(field)
        elif name == 'code' or name not in new_template:
            continue
        elif name == 'database_config':
            new_template[name] = copy.deepcopy(field)
        elif isinstance(field, dict) and isinstance(new_template[name], dict) and 'value' in field:
            new_template[name]['value'] = copy.deepcopy(field['value'])
            if 'load_from_db' in field:
                new_template[name]['load_from_db'] = field['load_from_db']


def rebuild_node(node, code):
    """노드를 새 코드로 서버 빌드해 교체한다(ID·위치·기존 값 유지). Agent 노드에는 쓰지 말 것."""
    built, kind = build(code)
    carry_values(node['data']['node']['template'], built['template'])
    node['data']['node'] = built
    node['data']['type'] = kind
    return node


def handle(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')).replace('"', 'œ')


def make_edge(source_id, source_type, output, output_types, target_id, field, input_types, field_type='other'):
    source_handle = {'dataType': source_type, 'id': source_id, 'name': output, 'output_types': output_types}
    target_handle = {'fieldName': field, 'id': target_id, 'inputTypes': input_types, 'type': field_type}
    return {
        'id': f'{source_id}-{output}-{target_id}-{field}', 'source': source_id, 'target': target_id,
        'sourceHandle': handle(source_handle), 'targetHandle': handle(target_handle),
        'data': {'sourceHandle': source_handle, 'targetHandle': target_handle},
        'animated': False, 'className': '', 'selected': False,
    }


def broken_edges(data):
    """출력 포트나 입력 필드가 사라진 연결선 ID 목록."""
    nodes = {n['id']: n for n in data['nodes']}
    broken = []
    for e in data['edges']:
        src, dst = nodes.get(e['source']), nodes.get(e['target'])
        ok = (src is not None and dst is not None
              and e['data']['sourceHandle']['name'] in {o['name'] for o in src['data']['node'].get('outputs', [])}
              and e['data']['targetHandle']['fieldName'] in dst['data']['node'].get('template', {}))
        if not ok:
            broken.append(e['id'])
    return broken


def publish(flow_id, base, data):
    """base 이후 다른 수정이 없을 때만 저장하고, 재조회해 노드·연결선이 같은지 확인한다."""
    again = get_flow(flow_id)
    if again['data'] != base['data']:
        raise RuntimeError('준비 이후 플로우가 다른 곳에서 수정됨. 다시 읽고 준비할 것')
    api('PATCH', f'/api/v1/flows/{flow_id}', {'data': data})
    saved = get_flow(flow_id)
    if saved['data']['nodes'] != data['nodes'] or saved['data']['edges'] != data['edges']:
        raise RuntimeError('저장 결과 불일치')
    return saved


def run(flow_id, text, timeout=300):
    result = api('POST', f'/api/v1/run/{flow_id}?stream=false',
                 {'input_value': text, 'input_type': 'chat', 'output_type': 'chat'}, timeout=timeout)
    return result['outputs'][0]['outputs'][0]['results']['message']['text']


def masked(data):
    """코드·비밀 필드를 비운 사본(검토 파일 저장용)."""
    check = copy.deepcopy(data)
    for n in check['nodes']:
        for name, field in n['data']['node'].get('template', {}).items():
            if isinstance(field, dict) and (name == 'code' or field.get('password')):
                field['value'] = ''
    return check


CLAUDE_JSON = Path.home() / '.claude.json'


def _mcp_entries(config):
    """~/.claude.json 안의 langflow MCP 설정(위치, dict) 목록. 전역과 프로젝트별 둘 다."""
    found = []
    if 'langflow' in config.get('mcpServers', {}):
        found.append(('전역', config['mcpServers']['langflow']))
    for project, body in config.get('projects', {}).items():
        if 'langflow' in body.get('mcpServers', {}):
            found.append((project, body['mcpServers']['langflow']))
    return found


def mcp_status():
    """langflow MCP 가 어느 서버·어떤 키로 붙는지 보여 준다(키 값은 출력하지 않음)."""
    if not CLAUDE_JSON.is_file():
        print('NO CONFIG', CLAUDE_JSON)
        return
    entries = _mcp_entries(json.loads(CLAUDE_JSON.read_text(encoding='utf-8')))
    if not entries:
        print('NOT REGISTERED  →  python lf.py mcp-set dev')
        return
    keys = {'dev': os.environ.get('LANGFLOW_DEV_API_KEY'),
            'prod': os.environ.get('LANGFLOW_PROD_API_KEY')}
    for where, entry in entries:
        env = entry.get('env', {})
        url = env.get('LANGFLOW_SERVER_URL', '')
        server = next((t for t, u in DEFAULT_BASE.items() if url.rstrip('/') == u), '기타')
        key_of = next((t for t, k in keys.items() if k and env.get('LANGFLOW_API_KEY') == k), '모름')
        print(f'{where}: server={server} ({url}) key={key_of}')


def mcp_set(target):
    """langflow MCP 를 target(dev|prod) 서버와 이 폴더 .env 키로 등록·교체. 원본은 .bak 로 남긴다."""
    use(target)
    config = json.loads(CLAUDE_JSON.read_text(encoding='utf-8')) if CLAUDE_JSON.is_file() else {}
    backup = CLAUDE_JSON.with_name(CLAUDE_JSON.name + '.bak-mcp')
    if CLAUDE_JSON.is_file():
        backup.write_text(CLAUDE_JSON.read_text(encoding='utf-8'), encoding='utf-8')
    entries = _mcp_entries(config) or [('전역', config.setdefault('mcpServers', {}).setdefault('langflow', {}))]
    for _, entry in entries:
        entry.update({'type': 'stdio', 'command': 'uvx', 'args': ['--from', 'lfx', 'lfx-mcp']})
        entry.setdefault('env', {}).update({'LANGFLOW_SERVER_URL': BASE, 'LANGFLOW_API_KEY': key()})
    CLAUDE_JSON.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding='utf-8')
    print('SET', target, BASE, len(entries), 'entries. backup:', backup, '— Claude Code 재시작 후 반영')


def _main(argv):
    sys.stdout.reconfigure(encoding='utf-8')
    if '--prod' in argv:
        argv = [a for a in argv if a != '--prod']
        use('prod')
    command = argv[0] if argv else ''
    try:
        if command == 'ping':
            who = api('GET', '/api/v1/users/whoami')
            print('OK', TARGET, BASE, 'user:', who.get('username'), 'superuser:', who.get('is_superuser'))
        elif command == 'get':
            flow = get_flow(argv[1])
            Path(argv[2]).write_text(json.dumps(flow, ensure_ascii=False), encoding='utf-8')
            print('SAVED', argv[2], flow['name'], len(flow['data']['nodes']), 'nodes', flow['updated_at'])
        elif command == 'codes':
            for n in get_flow(argv[1])['data']['nodes']:
                code = n['data']['node']['template'].get('code', {}).get('value') or ''
                print(n['id'], n['data']['type'], hashlib.md5(code.encode()).hexdigest()[:8], len(code))
        elif command == 'build':
            built, kind = build(Path(argv[1]).read_text(encoding='utf-8'))
            print('BUILD OK', kind, 'inputs:', [k for k in built['template'] if not k.startswith('_')],
                  'outputs:', [(o['name'], o.get('types')) for o in built['outputs']])
        elif command == 'run':
            print(run(argv[1], argv[2]))
        elif command == 'mcp':
            mcp_status()
        elif command == 'mcp-set':
            mcp_set(argv[1] if len(argv) > 1 else 'dev')
        else:
            print(__doc__)
    except Exception as error:  # noqa: BLE001 — CLI는 원문 오류를 보여준다
        print('FAILED', type(error).__name__, redact(error))
        sys.exit(1)


if __name__ == '__main__':
    _main(sys.argv[1:])
