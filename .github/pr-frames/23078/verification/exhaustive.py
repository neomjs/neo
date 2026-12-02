import json
import subprocess
import tempfile
import time
from pathlib import Path

from pyweaving.wif import WIFReader

producer = """
import {createWif} from './examples/theme/patternRoom/wif.mjs';
for (let mask = 0; mask < 65536; mask++) {
    const draft = mask.toString(2).padStart(16, '0');
    const wif = createWif({title: 'Reader check', draft, palette: [[92,95,208],[251,250,244],[150,100,0]], reversed: Boolean(mask % 2)});
    console.log(JSON.stringify(wif));
}
"""
start = time.monotonic()
proc = subprocess.Popen(['node', '--input-type=module', '-e', producer], stdout=subprocess.PIPE, text=True)
count = 0
try:
    with tempfile.TemporaryDirectory() as tmp:
        pathname = Path(tmp) / 'repeat.wif'
        for mask, line in enumerate(proc.stdout):
            pathname.write_bytes(json.loads(line).encode('ascii'))
            draft = WIFReader(str(pathname)).read()
            image = draft.compute_drawdown()
            actual = ''.join('1' if image[x][y] is draft.warp[x] else '0' for y in range(4) for x in range(4))
            assert actual == format(mask, '016b'), (mask, actual)
            primary, secondary, tracer = (92, 95, 208), (251, 250, 244), (150, 100, 0)
            warp, weft = (secondary, primary) if mask % 2 else (primary, secondary)
            assert [tuple(t.color.rgb) for t in draft.warp] == [warp, warp, warp, tracer]
            assert [tuple(t.color.rgb) for t in draft.weft] == [weft] * 4
            count += 1
    assert proc.wait() == 0 and count == 65536
finally:
    if proc.poll() is None: proc.terminate()
receipt = {'reader':'PyWeaving 0.0.7', 'drafts':count, 'crossings':count * 16,
           'yarnOrder':'normal on even masks, reversed on odd masks', 'seconds': round(time.monotonic()-start,1)}
print(receipt)
(Path(__file__).parent / 'exhaustive.json').write_text(json.dumps(receipt, indent=2) + '\n')
