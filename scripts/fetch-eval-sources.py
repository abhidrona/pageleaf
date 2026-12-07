"""Download evaluation articles locally. HTML and generated EPUBs are not redistributed."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen
import hashlib
import json

root = Path(__file__).resolve().parent.parent
output = root / 'test-output' / 'live-sources'
output.mkdir(parents=True, exist_ok=True)
cases = json.loads((root / 'eval' / 'blog-cases.json').read_text())

def fetch(case):
    try:
        request = Request(case['url'], headers={'User-Agent': 'Pagebound-evaluation/0.2'})
        with urlopen(request, timeout=25) as response:
            raw = response.read(8 * 1024 * 1024 + 1)
            if len(raw) > 8 * 1024 * 1024:
                raise ValueError('Response exceeds evaluation size limit')
            charset = response.headers.get_content_charset()
            if not charset:
                try:
                    raw.decode('utf-8')
                    charset = 'utf-8'
                except UnicodeDecodeError:
                    charset = 'windows-1252'
            (output / (case['id'] + '.html')).write_text(raw.decode(charset), encoding='utf-8')
            return {'id': case['id'], 'url': case['url'], 'finalURL': response.url, 'bytes': len(raw), 'status': response.status, 'sha256': hashlib.sha256(raw).hexdigest()}
    except Exception as error:
        return {'id': case['id'], 'url': case['url'], 'error': str(error)}

with ThreadPoolExecutor(max_workers=3) as pool:
    results = list(pool.map(fetch, cases))
(output / 'fetch-report.json').write_text(json.dumps(results, indent=2) + '\n')
print(json.dumps(results, indent=2))
if any('error' in item for item in results):
    raise SystemExit(1)
