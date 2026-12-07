"""Fetch real article images using the application's no-redirect/size policy."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler
import hashlib
import json
import re
from urllib.parse import urljoin

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

root = Path(__file__).resolve().parent.parent
output = root / 'test-output' / 'live-images'
output.mkdir(parents=True, exist_ok=True)
cases = json.loads((root / 'eval' / 'blog-cases.json').read_text())
selected = [c for c in cases if c['id'].startswith(('wbw-', 'vogels-'))]
urls = set()
for case in selected:
    article = json.loads((root / 'test-output' / 'extracted-articles' / (case['id'] + '.json')).read_text())
    # Sanitized output has double-quoted absolute src attributes. HTML entities
    # must be decoded before sending a request.
    import html
    for src in re.findall(r'<img\b[^>]*\bsrc="([^"]+)"', article['html']):
        urls.add(html.unescape(src))

def fetch(url):
    try:
        opener = build_opener(NoRedirect)
        with opener.open(Request(url, headers={'User-Agent': 'Pagebound-image-evaluation/0.4'}), timeout=20) as response:
            raw = response.read(5 * 1024 * 1024 + 1)
            if len(raw) > 5 * 1024 * 1024:
                raise ValueError('Image exceeds 5 MiB')
            media_type = response.headers.get_content_type()
            if media_type not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'):
                raise ValueError('Unsupported response media type: ' + media_type)
            name = hashlib.sha256(url.encode()).hexdigest() + '.bin'
            (output / name).write_bytes(raw)
            return {'url': url, 'status': 'fetched', 'bytes': len(raw), 'type': media_type, 'file': name, 'sha256': hashlib.sha256(raw).hexdigest()}
    except Exception as error:
        return {'url': url, 'status': 'failed', 'error': str(error)}

with ThreadPoolExecutor(max_workers=4) as pool:
    results = list(pool.map(fetch, sorted(urls)))
(output / 'fetch-results.json').write_text(json.dumps(results, indent=2) + '\n')
print(json.dumps({'requested': len(results), 'fetched': sum(x['status']=='fetched' for x in results), 'failed': [x for x in results if x['status']!='fetched']}, indent=2))
