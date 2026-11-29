// #22509: per frame pair, the pixels that differ between dev and head (any channel > 24) and their bounding box,
// so a reviewer can see the change stays inside the container the rule touches.
// Usage: node 22509-devhead-diff.mjs <neo-clone>
import fs              from 'node:fs';
import path            from 'node:path';
import {createRequire} from 'node:module';

const dir        = path.join(path.dirname(new URL(import.meta.url).pathname), '22509-frames'),
      {chromium} = createRequire(path.join(process.argv[2], 'package.json'))('playwright'),
      browser    = await chromium.launch(),
      page       = await browser.newPage(),
      pairs      = fs.readdirSync(dir).filter(f => f.endsWith('-dev.png')).sort(),
      result     = {};

for (const devFile of pairs) {
    const headFile = devFile.replace('-dev.png', '-head.png'),
          load     = f => `data:image/png;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}`;
    if (!fs.existsSync(path.join(dir, headFile))) continue;
    result[devFile.replace('-dev.png', '')] = await page.evaluate(async ([a, b]) => {
        const img = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = src }),
              [ia, ib] = await Promise.all([img(a), img(b)]),
              w = Math.min(ia.width, ib.width), h = Math.min(ia.height, ib.height),
              data = i => { const c = new OffscreenCanvas(w, h), x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, w, h).data },
              da = data(ia), db = data(ib);
        let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const k = (y * w + x) * 4;
            if (Math.max(Math.abs(da[k] - db[k]), Math.abs(da[k + 1] - db[k + 1]), Math.abs(da[k + 2] - db[k + 2])) > 24) {
                n++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
            }
        }
        return {size: `${w}x${h}`, differing: n, box: n ? `${x0},${y0} → ${x1},${y1}` : null}
    }, [load(devFile), load(headFile)]);
}
fs.writeFileSync(path.join(dir, 'dev-head-diff.json'), JSON.stringify(result, null, 1));
for (const [k, v] of Object.entries(result)) console.log(`${k.padEnd(36)} ${v.size.padEnd(9)} ${String(v.differing).padStart(6)} px  ${v.box ?? ''}`);
await browser.close();
