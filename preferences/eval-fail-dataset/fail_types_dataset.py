"""평가 결과 폴더 → 평가 id 별 '틀린 유형' LangWatch 데이터셋.

  python -X utf8 -I fail_types_dataset.py build <evaluation-files 폴더> <작업폴더>
      평가 파일·원본 데이터셋·trace 를 읽어 <작업폴더>/plan.json 과 초안.xlsx 를 만든다(LangWatch 쓰기 없음).
  python -X utf8 -I fail_types_dataset.py apply <작업폴더>
      사용자 확인 뒤에만. 같은 이름 데이터셋이 없으면 만들고, 있으면 컬럼·행을 PATCH 한다. 끝나면 GET 으로 대조.

키: nipa/.env 의 LANGWATCH_API_KEY · LANGWATCH_ENDPOINT (값은 메모리로만, 출력 금지).
"""
import json, os, re, sys, pathlib, collections, urllib.request, urllib.error, urllib.parse


def _load_secret_cfg():
    for p in (
        pathlib.Path(os.environ.get('EVAL_FAIL_DATASET_CONFIG', '')) if os.environ.get('EVAL_FAIL_DATASET_CONFIG') else None,
        pathlib.Path.home() / '.secrets' / 'skills' / 'eval-fail-dataset.json',
    ):
        if p and p.is_file():
            try:
                return json.loads(p.read_text(encoding='utf-8-sig'))
            except Exception:
                pass
    return {}


_CFG = _load_secret_cfg()
NIPA = pathlib.Path(os.environ.get('NIPA_DIR') or _CFG.get('NIPA_DIR') or '.')
TARGET_PROJECT = os.environ.get('LANGWATCH_TARGET_PROJECT') or _CFG.get('LANGWATCH_TARGET_PROJECT') or ''
LINK = os.environ.get('LANGWATCH_DATASET_URL_TEMPLATE') or _CFG.get('LANGWATCH_DATASET_URL_TEMPLATE') or '{id}'
COLS = ['agent', 'source_row', 'fail_type', 'metric', 'input', 'expected_output',
        'trajectory_ground_truth', 'gemma_조언', 'output', '처리방법']
TYPES = {'source_row': 'number', 'trajectory_ground_truth': 'json'}
USER_COLS = ('처리방법', 'trajectory_ground_truth', 'expected_output', 'input')  # 사용자가 화면에서 고치는 칸
METRIC = {'response_accuracy': ('응답정확도', '응답정확도'), 'hallucination': ('환각발생률', '환각'),
          'reasoning_stability': ('다단계추론안정성', '추론'), 'response_consistency': ('응답일관성', '일관성')}
REASON_SHORT = {'① 경로가 맞지 않음': '① 허용 경로 밖', '② 금지된 행동 수행': '② 금지 행동 수행',
                '③ 필수 행동 누락': '③ 필수 행동 누락', '④ GT의 입출력': '④ 입출력·상태·완료 불일치'}


def _env(name):
    if os.environ.get(name):
        return os.environ[name].strip()
    if _CFG.get(name):
        return str(_CFG[name]).strip()
    env_file = NIPA / '.env'
    if env_file.is_file():
        for line in env_file.read_text(encoding='utf-8').splitlines():
            if line.startswith(name + '='): return line.split('=', 1)[1].strip().strip('"')
    lf_secret = pathlib.Path.home() / '.secrets' / 'skills' / 'langflow-flow-edit.json'
    if lf_secret.is_file():
        try:
            v = json.loads(lf_secret.read_text(encoding='utf-8-sig')).get(name)
            if v: return str(v).strip()
        except Exception:
            pass
    raise SystemExit(f'{name} 없음 — 환경변수 또는 ~/.secrets/skills/eval-fail-dataset.json (또는 NIPA_DIR/.env)에 설정 필요')


def api(method, path, project, body=None, timeout=120):
    req = urllib.request.Request(_env('LANGWATCH_ENDPOINT').rstrip('/') + path, method=method,
                                 data=None if body is None else json.dumps(body, ensure_ascii=False).encode('utf-8'),
                                 headers={'X-Auth-Token': _env('LANGWATCH_API_KEY'), 'X-Project-Id': project,
                                          'Content-Type': 'application/json'})
    try:
        r = urllib.request.urlopen(req, timeout=timeout); return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        t = e.read().decode('utf-8', 'replace')
        try: return e.code, json.loads(t)
        except Exception: return e.code, t[:1500]


def records(slug, project):
    out, page = [], 1
    while True:
        s, r = api('GET', f'/api/dataset/{urllib.parse.quote(slug, safe="")}/records?page={page}&limit=1000', project)
        assert s == 200, (slug, s, r)
        out += r['data']
        if page >= r['pagination'].get('totalPages', 1): return out
        page += 1


def fail_type(metric, m, claims):
    short = METRIC[metric][1]
    reason = (m.get('reason') or '').strip()
    if m['verdict'] == 'unassessed': return f'{short} 미평가 · ' + reason.replace('미평가 · ', '').split('\n')[0]
    if 'GT 검토 미통과' in reason: return f'{short} GT 검토 미통과'
    if metric == 'hallucination':
        kinds = {c.get('판정') for c in claims if c.get('판정') != 'supported'}
        return '환각② ' + ('객관적 근거와 상충' if kinds & {'contradicted', 'refuted'} else '근거 없음')
    if metric == 'response_consistency':  # '① 결과 일관성: 실패' 같은 항목 줄에서 실패한 항목만
        bad = [short + l.split(':')[0].strip() for l in reason.split('\n') if re.match(r'^[①②③④]', l) and l.rstrip().endswith('실패')]
        return ' / '.join(bad) or f'{short} 실패'
    labels = []
    for line in reason.split('\n'):
        key = next((k for k in REASON_SHORT if line.startswith(k)), None)
        labels.append(short + (REASON_SHORT[key] if key else re.split(r'[:(]', line)[0].strip()))
    return ' / '.join(dict.fromkeys(labels))


def compact_traj(trace):
    tr = trace['spans'][0]['params']['metadata']['trajectory']
    out = []
    for s in tr:
        x = {k: s[k] for k in ('step_id', 'sequence', 'type', 'actor_id', 'action', 'action_label', 'status') if k in s}
        if s.get('tool'): x['tool'] = s['tool'].get('name')
        if s.get('source_step_id') is not None: x['source_step_id'] = s['source_step_id']
        i, o = s.get('input') or {}, s.get('output') or {}
        if s['type'] == 'human': x['input'] = i
        elif s['type'] == 'tool_call':
            x['arguments'] = i.get('arguments')
            res = o.get('result') if isinstance(o, dict) else o
            res = res if isinstance(res, str) else json.dumps(res, ensure_ascii=False)
            x['result_preview'] = (res or '')[:300] + ('…' if res and len(res) > 300 else '')
        elif s['type'] == 'llm':
            msg = ((o.get('output_messages') or [{}])[0]) if isinstance(o, dict) else {}
            calls = [{'name': c['function']['name'], 'arguments': c['function'].get('arguments')} for c in (msg.get('tool_calls') or [])]
            if calls: x['tool_calls'] = calls
            if msg.get('content'): x['content'] = msg['content']
        out.append(x)
    return json.dumps({'trajectory': out}, ensure_ascii=False, indent=1)


def excel_evidence(ev_dir, trace_ids, scenario_ids):
    """엑셀 근거 시트: 환각 주장별 판정, 추론 평가기 사유 원문. 헤더 이름으로 찾는다."""
    import openpyxl
    xlsx = next(ev_dir.glob('*.xlsx'))
    wb = openpyxl.load_workbook(xlsx, read_only=True)
    claims, raw = {}, {}
    if '환각발생률 근거' in wb.sheetnames:
        rows = wb['환각발생률 근거'].iter_rows(values_only=True); h = next(rows)
        ti, ci = h.index('trace_id'), h.index('주장별 판정·사유')
        for x in rows:
            if x[ti] in trace_ids and x[ci]:
                try: claims[x[ti]] = json.loads(x[ci])
                except Exception: pass
    if '행별실제입출력' in wb.sheetnames:
        rows = wb['행별실제입출력'].iter_rows(values_only=True); h = next(rows)
        si, ri = h.index('시나리오 ID'), h.index('평가기 사유 원문(진단용)')
        for x in rows:
            if x[si] in scenario_ids and x[ri]: raw[x[si]] = str(x[ri])
    return claims, raw


def raw_reason(text):
    if not text: return ''
    try: return json.loads(text).get('reason', '')
    except Exception:
        m = re.search(r'"reason":\s*"((?:[^"\\]|\\.)*)"', text)
        return json.loads('"' + m.group(1) + '"') if m else ''


def build(ev_dir, work):
    ev_dir, work = pathlib.Path(ev_dir), pathlib.Path(work); work.mkdir(parents=True, exist_ok=True)
    ev = json.load(open(ev_dir / 'evaluation-llm.json', encoding='utf-8'))
    meta = ev['evaluation']; eval_id, src_project = meta['id'], meta['source_project_id']
    fails = []  # (scenario, metric)
    for s in ev['scenarios']:
        for metric, m in s['metrics'].items():
            if m.get('verdict') in ('fail', 'unassessed') and metric in METRIC: fails.append((s, metric))
    slugs = sorted({s['dataset'] for s, _ in fails})
    name = f"fail-types-{eval_id[:8]}({','.join(slugs)})"
    src = {slug: records(slug, src_project) for slug in slugs}
    tids = {s['trace_id'] for s, _ in fails}; sids = {s['id'] for s, _ in fails}
    claims, raw = excel_evidence(ev_dir, tids, sids)
    (work / 'traces').mkdir(exist_ok=True)
    entries = []
    for s, metric in fails:
        n = int(s['id'].rsplit('-', 1)[1]); recs = src[s['dataset']]
        rec = recs[n - 1] if n <= len(recs) and recs[n - 1]['entry']['input'] == s['input'] else \
            next(r for r in recs if r['entry']['input'] == s['input'])  # 행 번호 = 원본 N번째 행, 어긋나면 input 으로 찾음
        e, m = rec['entry'], s['metrics'][metric]
        if metric == 'reasoning_stability':
            tp = work / 'traces' / f"{s['trace_id']}.json"
            if not tp.exists():
                st, tr = api('GET', f"/api/traces/{s['trace_id']}", TARGET_PROJECT); assert st == 200, (s['id'], st)
                json.dump(tr, open(tp, 'w', encoding='utf-8'), ensure_ascii=False)
            output = compact_traj(json.load(open(tp, encoding='utf-8')))
            rr = raw_reason(raw.get(s['id'], ''))
            advice = m['reason'] + (f"\n{rr}" if rr and rr not in m['reason'] else '')
        else:
            output = s['actual_output']
            advice = m['reason']
            if metric == 'hallucination':
                bad = [c for c in claims.get(s['trace_id'], []) if c.get('판정') != 'supported']
                advice += ''.join(f"\n- 주장: {c.get('주장')}\n  판정: {c.get('판정')} — {c.get('사유')}" for c in bad)
        entries.append({'agent': e['agent'], 'source_row': n, 'fail_type': fail_type(metric, m, claims.get(s['trace_id'], [])),
                        'metric': METRIC[metric][0], 'input': e['input'], 'expected_output': e['expected_output'],
                        'trajectory_ground_truth': e['trajectory_ground_truth'], 'gemma_조언': advice,
                        'output': output, '처리방법': ''})
    plan = {'name': name, 'eval_id': eval_id, 'project': TARGET_PROJECT, 'columns': COLS, 'entries': entries}
    json.dump(plan, open(work / 'plan.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    import openpyxl
    wb = openpyxl.Workbook(); ws = wb.active; ws.append(COLS)
    cell = lambda v: v if isinstance(v, int) else (v if isinstance(v, str) else json.dumps(v, ensure_ascii=False))[:32000]
    for x in entries: ws.append([cell(x[c]) for c in COLS])  # 엑셀 셀 한도 때문에 자름. 원본 값은 plan.json
    wb.save(work / '초안.xlsx')
    print('이름', name, '| 행', len(entries), '|', dict(collections.Counter(x['fail_type'] for x in entries)))


def key(e):
    """화면에서 고친 행은 source_row 가 문자열('3')로 돌아온다. 숫자로 맞춰 비교한다."""
    return e.get('agent'), int(float(e.get('source_row'))), e.get('metric')


def apply(work):
    work = pathlib.Path(work); plan = json.load(open(work / 'plan.json', encoding='utf-8')); P = plan['project']
    cols = [{'name': c, 'type': TYPES.get(c, 'string')} for c in plan['columns']]
    s, lst = api('GET', '/api/dataset?limit=200', P); assert s == 200, lst
    ds = next((d for d in lst.get('data', []) if d['name'] == plan['name']), None)
    if ds is None:
        s, ds = api('POST', '/api/dataset', P, {'name': plan['name'], 'columnTypes': cols}); assert s in (200, 201), ds
        s, r = api('POST', f"/api/dataset/{ds['id']}/records", P, {'entries': plan['entries']}); assert s in (200, 201), r
    else:
        s, r = api('PATCH', f"/api/dataset/{ds['id']}", P, {'columnTypes': cols}); assert s == 200, r
        cur = {key(x['entry']): x for x in records(ds['id'], P)}
        new, kept = [], []
        for e in plan['entries']:
            old = cur.pop(key(e), None)
            if old:  # 사용자가 화면에서 고친 칸(처리방법·GT 등)은 지키고, 생성 칸만 다시 쓴다
                for c in USER_COLS:
                    v = old['entry'].get(c)
                    if v not in (None, '') and v != e[c]:
                        e[c] = v; kept.append((key(e)[1], e['metric'], c))
                s, r = api('PATCH', f"/api/dataset/{ds['id']}/records/{urllib.parse.quote(old['id'], safe='')}", P, {'entry': e}); assert s == 200, r
            else: new.append(e)
        if new: s, r = api('POST', f"/api/dataset/{ds['id']}/records", P, {'entries': new}); assert s in (200, 201), r
        if cur: print('계획에 없는 기존 행(지우지 않음):', list(cur))
        if kept: print('화면에서 고친 값이라 유지한 칸:', kept)
        json.dump(plan, open(work / 'plan.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)  # 지킨 처리방법 반영
    s, g = api('GET', f"/api/dataset/{ds['id']}", P)
    got = [x['entry'] for x in records(ds['id'], P)]
    norm = lambda e: json.dumps({**e, 'source_row': int(float(e['source_row']))}, sort_keys=True, ensure_ascii=False)
    want = {norm(e) for e in plan['entries']}
    have = {norm(e) for e in got}
    print('이름', g['name'], '| slug', g['slug'], '| 컬럼', [c['name'] for c in g['columnTypes']] == plan['columns'],
          '| 행', len(got), '| 계획과 다른 행', len(want - have))
    print('링크', LINK.format(id=g['id']))


if __name__ == '__main__':
    {'build': lambda: build(sys.argv[2], sys.argv[3]), 'apply': lambda: apply(sys.argv[2])}[sys.argv[1]]()
