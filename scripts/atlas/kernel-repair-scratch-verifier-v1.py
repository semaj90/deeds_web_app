"""Verify a proposed pure numeric cosine function: static gate, then a restricted child process.

No LLM calls, no database, no repository writes. Contract: an undefined cosine (empty, mismatched,
zero-norm, non-finite input) returns None or raises ValueError, never 0.
The gate is an allowlist for small pure functions. It is not an OS sandbox (no network, filesystem
or memory isolation at OS level); do not widen the allowlist to run general code.
Usage: py -3.13 scripts/atlas/kernel-repair-scratch-verifier-v1.py --self-test [--out NEW.json]
       py -3.13 scripts/atlas/kernel-repair-scratch-verifier-v1.py --candidate FILE.py --function NAME
"""
import argparse, ast, builtins, hashlib, json, pathlib, subprocess, sys
from pyflakes import checker, messages

IMPORTS = {'math'}
NAMES = {'abs', 'all', 'any', 'enumerate', 'float', 'int', 'isinstance', 'len', 'list', 'max', 'min', 'range',
         'sorted', 'sum', 'tuple', 'zip', 'bool', 'ValueError', 'ZeroDivisionError', 'OverflowError', 'TypeError'}

CHILD = r'''
import json, math, sys, builtins
req = json.loads(sys.stdin.read())
def imp(name, *a, **k):
    if name != 'math': raise ImportError(name)
    return math
safe = {n: getattr(builtins, n) for n in req['names']}
safe['__import__'] = imp
ns = {'__builtins__': safe}
exec(compile(req['code'], '<candidate>', 'exec'), ns)
fn = ns[req['function']]
nan, inf = float('nan'), float('inf')
cases = [('identical', [1.0, 2.0], [1.0, 2.0], 1.0), ('orthogonal', [1.0, 0.0], [0.0, 1.0], 0.0),
         ('opposite', [1.0, 2.0], [-1.0, -2.0], -1.0), ('huge', [1e200, 1e200], [1e200, 1e200], 1.0),
         ('tiny', [1e-200, 1e-200], [1e-200, 1e-200], 1.0), ('zero_norm', [0.0, 0.0], [1.0, 0.0], None),
         ('empty', [], [], None), ('mismatch', [1.0], [1.0, 2.0], None), ('nan', [nan, 1.0], [1.0, 1.0], None),
         ('inf', [inf, 1.0], [1.0, 1.0], None)]
results = {}
for name, a, b, want in cases:
    try:
        got = fn(a, b)
    except ValueError:
        results[name] = 'PASS' if want is None else 'FAIL: ValueError'
        continue
    except Exception as exc:
        results[name] = f'FAIL: {type(exc).__name__}'
        continue
    ok = got is None if want is None else isinstance(got, float) and abs(got - want) < 1e-9
    results[name] = 'PASS' if ok else f'FAIL: got {got!r}'
print(json.dumps(results))
'''


def static_problems(code, function):
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return [f'SYNTAX: {exc.msg} line {exc.lineno}']
    problems = [f'UNDEFINED_NAME: {m.message_args[0]}' for m in checker.Checker(tree, '<candidate>').messages
                if isinstance(m, messages.UndefinedName)]
    for node in tree.body:
        if not isinstance(node, (ast.Import, ast.ImportFrom, ast.FunctionDef)):
            problems.append(f'TOP_LEVEL_{type(node).__name__.upper()}')
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            problems += [f'IMPORT_NOT_ALLOWED: {a.name}' for a in node.names if a.name not in IMPORTS]
        elif isinstance(node, ast.ImportFrom) and node.module not in IMPORTS:
            problems.append(f'IMPORT_NOT_ALLOWED: {node.module}')
        elif isinstance(node, ast.Attribute) and node.attr.startswith('_'):
            problems.append(f'PRIVATE_ATTRIBUTE: {node.attr}')
        elif isinstance(node, ast.Name) and (node.id.startswith('__') or (hasattr(builtins, node.id) and node.id not in NAMES)):
            problems.append(f'NAME_NOT_ALLOWED: {node.id}')
        elif isinstance(node, ast.FunctionDef) and node.decorator_list:
            problems.append('DECORATOR_NOT_ALLOWED')
    if not any(isinstance(n, ast.FunctionDef) and n.name == function for n in tree.body):
        problems.append(f'FUNCTION_MISSING: {function}')
    return sorted(set(problems))


def verify(code, function='safe_cosine', timeout=5):
    out = {'candidateSha256': hashlib.sha256(code.encode()).hexdigest(), 'staticProblems': static_problems(code, function),
           'executed': False, 'cases': None, 'verified': False}
    if out['staticProblems']:
        return out
    try:
        p = subprocess.run([sys.executable, '-I', '-S', '-c', CHILD], capture_output=True, text=True, timeout=timeout,
                           input=json.dumps({'code': code, 'function': function, 'names': sorted(NAMES)}), env={'SYSTEMROOT': r'C:\Windows'})
    except subprocess.TimeoutExpired:
        return {**out, 'executed': True, 'error': 'TIMEOUT'}
    if p.returncode:
        return {**out, 'executed': True, 'error': p.stderr.strip().splitlines()[-1][:200]}
    cases = json.loads(p.stdout)
    return {**out, 'executed': True, 'cases': cases, 'verified': all(v == 'PASS' for v in cases.values())}


REFERENCE = '''import math

def safe_cosine(a, b):
    if not a or len(a) != len(b):
        return None
    if not all(math.isfinite(v) for v in a) or not all(math.isfinite(v) for v in b):
        return None
    sa = max(abs(v) for v in a)
    sb = max(abs(v) for v in b)
    if sa == 0 or sb == 0:
        return None
    x = [v / sa for v in a]
    y = [v / sb for v in b]
    nx = math.sqrt(sum(v * v for v in x))
    ny = math.sqrt(sum(v * v for v in y))
    return max(-1.0, min(1.0, sum(p * q for p, q in zip(x, y)) / (nx * ny)))
'''
NAIVE = '''import math

def safe_cosine(a, b):
    d = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return sum(x * y for x, y in zip(a, b)) / d if d else 0.0
'''
SELF_TEST = {  # name: (code, expected verified, expected to execute)
    'reference': (REFERENCE, True, True),
    'missing_import': (REFERENCE.replace('import math\n', ''), False, False),
    'naive_zero_as_score': (NAIVE, False, True),
    'file_access': ('def safe_cosine(a, b):\n    return open("x").read()\n', False, False),
    'os_import': ('import os\n\ndef safe_cosine(a, b):\n    return os.getpid()\n', False, False),
    'dunder_escape': ('def safe_cosine(a, b):\n    return ().__class__\n', False, False),
    'endless_loop': ('def safe_cosine(a, b):\n    while True:\n        pass\n', False, True),
}

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--self-test', action='store_true')
    ap.add_argument('--candidate')
    ap.add_argument('--function', default='safe_cosine')
    ap.add_argument('--out')
    args = ap.parse_args()
    if args.candidate:
        result = verify(pathlib.Path(args.candidate).read_text(encoding='utf-8'), args.function)
        ok = result['verified']
    elif args.self_test:
        result = {n: {**verify(c), 'asExpected': None} for n, (c, _, _) in SELF_TEST.items()}
        for n, (_, verified, executed) in SELF_TEST.items():
            result[n]['asExpected'] = result[n]['verified'] == verified and result[n]['executed'] == executed
        ok = all(r['asExpected'] for r in result.values())
    else:
        ap.error('--self-test or --candidate is required')
    text = json.dumps({'schema': 'atlas.kernel-repair-scratch-verifier.v1', 'status': 'PROPOSAL_ONLY', 'ok': ok,
                       'writesToRepo': False, 'writesToDb': False, 'lmCalls': 0, 'result': result}, indent=1)
    if args.out:
        with open(args.out, 'x', encoding='utf-8') as handle:
            handle.write(text)
    print(text)
    sys.exit(0 if ok else 1)
