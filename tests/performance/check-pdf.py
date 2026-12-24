"""Run after pnpm test:reader, using Python 3 with pypdf and Poppler."""
import json
from pathlib import Path
import re
import subprocess
import unicodedata
from pypdf import PdfReader

out = Path(__file__).resolve().parents[2] / 'dist/reader-2.3.0'
screens = out / 'pages'
screens.mkdir(exist_ok=True)
reports = {}
for name in ['transport-266', 'showcase', 'numbered', 'gallery']:
    file = out / (name + '.pdf')
    reader = PdfReader(file)
    n = len(reader.pages)
    assert n and '/StructTreeRoot' in reader.root_object and reader.outline
    report = dict(pages=[], tagged=True)
    texts = []
    for i, page in enumerate(reader.pages, 1):
        w = float(page.mediabox.width)
        h = float(page.mediabox.height)
        assert abs(w - 595) < 1 and abs(h - 842) < 1, (w, h)
        text = unicodedata.normalize('NFKC', page.extract_text())
        assert re.search(rf'Formula MD\s*{i}\s*/\s*{n}\s*$', text), text[-80:]
        assert 'FORMULAMDPROTECTEDMATH' not in text and 'Math output error' not in text
        report['pages'].append(dict(number=i, width=w, height=h, characters=len(text), footer=text.splitlines()[-1]))
        texts.append(text)
    full = '\n'.join(texts)
    if name == 'transport-266':
        assert '输运方程与频谱分解' in full
        assert full.count('离散化与收敛检查') == 20
        assert full.count('ζ') == 116 and full.count('χ') == 34
        assert 'Δr58' in full and 'S34' in full
        report.update(sections=20, zeta=116, chi=34)
    if name == 'numbered':
        assert full.count('(1)') == 2 and '???' not in full
    if name == 'gallery':
        assert full.count('Formula MD') == 10 + n and '找不到图片' in full
    if name == 'showcase':
        assert '物理与化学式' in full and 'word_with_underscore' in full
    subprocess.run(['pdftoppm', '-scale-to', '900', '-png', str(file), str(screens / name)], check=True)
    reports[name] = report
    print(name, n, 'A4 pages')
(out / 'pdf-checks.json').write_text(json.dumps(reports, ensure_ascii=False, indent=2) + '\n')
