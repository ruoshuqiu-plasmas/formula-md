"""Alternate old and new visible windows. Requires macOS, Xcode CLI tools and built native bridge."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import statistics
import subprocess as sp
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OLD = '48e63d63add332311447ad6b00b6348ec9cca1c8'
FIXTURE = HERE.parent / 'fixtures' / 'transport-266.md'
DIGEST = '7cc7bfc0a861ac14b8657f85231b3210ebe8cb8f46508c7742b47db9dea7af4a'
VERSIONS = ['2.2.1', '2.3.0']


def output(*args):
    return sp.check_output(args, text=True, cwd=ROOT).strip()


def sample(row, parent, measure):
    processes = {item['pid']: item['type'] for item in row['processes']}
    table = {}
    for line in output('/bin/ps', '-axo', 'pid=,ppid=,comm=').splitlines():
        fields = line.split(None, 2)
        if len(fields) == 3:
            table[int(fields[0])] = int(fields[1]), os.path.basename(fields[2])
    group = {parent}
    while True:
        new = {p for p, (ppid, _) in table.items() if ppid in group} - group
        if not new:
            break
        group.update(new)
    group.update(processes)
    memory = []
    for line in output(measure, *map(str, sorted(group))).splitlines():
        pid, phys, rss = map(int, line.split())
        memory.append(dict(pid=pid, name=table[pid][1], role=processes.get(pid, 'Helper'),
                           footprint=phys, resident=rss))
    assert {p['pid'] for p in memory} == group
    assert {'Browser', 'Tab', 'GPU'} <= {p['role'] for p in memory}, memory
    row['processes'] = memory
    row['totalMiB'] = round(sum(p['footprint'] for p in memory) / 1048576, 3)


def run(version, index, work, out):
    executable = output('node', '-p', 'require("electron")')
    profile = tempfile.mkdtemp(prefix='profile-', dir=work)
    env = dict(os.environ, FORMULA_MD_QA_PROFILE=profile, FORMULA_MD_APP_PATH=str(work / version))
    env.pop('FORMULA_MD_DISABLE_NATIVE', None)
    t0 = time.monotonic()
    log = {}
    with sp.Popen([executable, HERE / 'window.cjs'], cwd=ROOT, env=env, stdout=sp.PIPE, text=True) as proc:
        for line in proc.stdout:
            if not line.startswith('FMD:'):
                print(line.strip())
                continue
            row = json.loads(line[4:])
            row['sinceStartMs'] = round((time.monotonic() - t0) * 1000, 3)
            phase = row['phase']
            log[phase] = row
            if phase not in ('ready', 'full'):
                sample(row, proc.pid, work / 'measure')
            print(version, index, phase, row.get('totalMiB'), row.get('first') or row.get('back')
                  or [(round(e['previewMs'], 2), round(e['visibleMs'], 2), e['calls']) for e in row.get('edits', [])], flush=True)
        status = proc.wait()
    time.sleep(0.6)
    pids = {p['pid'] for row in log.values() for p in row['processes']}
    remaining = pids.intersection(map(int, output('/bin/ps', '-axo', 'pid=').split()))
    data = dict(version=version, run=index, log=log, exit=status, remaining=sorted(remaining))
    (out / f'{version}-{index}.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    assert not status and not remaining and log['full']['matched']
    assert log['ready']['fixture'] == DIGEST
    if version == VERSIONS[1]:
        assert all(not row['calls'] and row['preservedMath'] for row in log['edit']['edits'])
        assert not any(log['closed'][k] for k in ('nodes', 'records', 'menu', 'source', 'highlight', 'lines', 'tabs', 'cachedTabs'))
    return log


def summarize(logs):
    samples = {stage + 'MiB': [row[stage]['totalMiB'] for row in logs]
               for stage in ('empty', 'read', 'back', 'edit', 'editIdle', 'closed', 'idle')}
    samples['readyMs'] = [row['ready']['sinceStartMs'] for row in logs]
    samples['openMs'] = [row['read']['first']['elapsed'] for row in logs]
    samples['switchMs'] = [b['elapsed'] for row in logs for b in row['back']['back']]
    for key in ('inputMs', 'previewMs', 'mathMs', 'visibleMs'):
        samples[key] = [edit[key] for row in logs for edit in row['edit']['edits']]
    return {key: dict(n=len(v), median=round(statistics.median(v), 3),
                      min=round(min(v), 3), max=round(max(v), 3)) for key, v in samples.items()}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--rounds', type=int, default=3)
    parser.add_argument('--output', type=Path, default=ROOT / 'dist' / 'bench-2.3.0')
    parser.add_argument('--pilot', choices=VERSIONS)
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    assert hashlib.sha256(FIXTURE.read_bytes()).hexdigest() == DIGEST
    results = {version: [] for version in VERSIONS}
    with tempfile.TemporaryDirectory(prefix='formula-bench-') as tmp:
        work = Path(tmp)
        sp.run(['xcrun', 'clang', '-O2', HERE / 'measure.c', '-o', work / 'measure'], check=True)
        for version in VERSIONS:
            app = work / version
            app.mkdir()
            if version == VERSIONS[0]:
                archive = sp.check_output(['git', 'archive', OLD, 'src', 'package.json'], cwd=ROOT)
                sp.run(['tar', 'xf', '-', '-C', app], input=archive, check=True)
                (app / 'src/native').mkdir(exist_ok=True)
                shutil.copy2(ROOT / 'src/native/formula-md-native.node', app / 'src/native')
            else:
                shutil.copytree(ROOT / 'src', app / 'src')
                shutil.copy2(ROOT / 'package.json', app)
            (app / 'node_modules').symlink_to(ROOT / 'node_modules', target_is_directory=True)
            assert json.loads((app / 'package.json').read_text())['version'] == version
        for i in range(args.rounds):
            for version in VERSIONS[::1 if i % 2 == 0 else -1]:
                if not args.pilot or args.pilot == version:
                    results[version].append(run(version, i + 1, work, out))
    if args.pilot:
        return
    configs = {tuple(str(row['ready'][key]) for key in ('viewport', 'dpr', 'native', 'theme', 'palette', 'opacity',
               'remote', 'electron', 'mathjax')) for runs in results.values() for row in runs}
    assert len(configs) == 1, configs
    assert len({json.dumps(row['full']['full']) for runs in results.values() for row in runs}) == 1
    summary = {version: summarize(logs) for version, logs in results.items()}
    manifest = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in sorted((ROOT / 'src').rglob('*')) if p.is_file() and p.suffix in ('.js', '.html', '.css')}
    summary.update(sources=manifest, baseline=OLD, sha256=DIGEST, cpu=output('sysctl', '-n', 'machdep.cpu.brand_string'),
                   macOS=output('sw_vers', '-productVersion'), bytes=int(output('sysctl', '-n', 'hw.memsize')))
    (out / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    print('Verified comparison:', out)


if __name__ == '__main__':
    main()
