import hashlib
import json
from pathlib import Path

from pyweaving.wif import WIFReader

root = Path(__file__).parent
results = []
for case in json.loads((root / 'captures.json').read_text()):
    file = root / case['file']
    draft = WIFReader(str(file)).read()
    assert len(draft.warp) == len(draft.weft) == 4
    assert len(draft.shafts) == len(draft.treadles) == 4 and draft.rising_shed
    grid = draft.compute_drawdown()
    bits = ''.join('1' if grid[x][y] is draft.warp[x] else '0' for y in range(4) for x in range(4))
    warp = [list(thread.color.rgb) for thread in draft.warp]
    weft = [list(thread.color.rgb) for thread in draft.weft]
    expected_warp, expected_weft, tracer = case['marks']
    assert bits == case['draft'], (case['name'], bits, case['draft'])
    assert warp == [expected_warp] * 3 + [tracer], (case['name'], warp, case['marks'])
    assert weft == [expected_weft] * 4, (case['name'], weft, case['marks'])
    results.append(dict(case=case['name'], sha256=hashlib.sha256(file.read_bytes()).hexdigest(),
                        drawdown=bits, warp=warp, weft=weft, rising_shed=draft.rising_shed,
                        threading=[draft.shafts.index(thread.shaft) + 1 for thread in draft.warp],
                        tieup=[sorted(draft.shafts.index(shaft) + 1 for shaft in treadle.shafts)
                               for treadle in draft.treadles],
                        treadling=[sorted(draft.treadles.index(treadle) + 1 for treadle in pick.treadles)
                                   for pick in draft.weft]))
    print(case['name'], bits, 'warp', warp[0], 'weft', weft[0], 'tracer', warp[3])
(root / 'verification/pyweaving-readback.json').write_text(json.dumps(results, indent=2) + '\n')
