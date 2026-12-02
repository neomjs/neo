# A draft someone else can weave

The [broken-twill WIF](samples/broken-twill.wif) is a real keyboard download from Pattern Room. Its first three warp ends are linen-colored, the fourth is amber, and the weft is indigo. The [one-page loom card](samples/broken-twill-loom-card.pdf) gives the threading, tie-up, treadling and colored drawdown reconstructed from that file by PyWeaving 0.0.7. The [independent diagram](samples/independent-draft.svg) is the reader's own SVG output.

## What was verified

- Each file in `samples/` was opened by PyWeaving. The visible thread at every crossing was compared with the editor's row-major input; each imported thread color was compared with the painted legend marker. The five samples include an asymmetric repeat with an empty and a full shed, plus the completely empty and completely full tie-ups.
- In a separate exhaustive writer check, the independent reader reconstructed each of the 65,536 possible repeats. Normal and reversed yarn assignments alternated by mask. The [receipt](verification/exhaustive.json) covers 1,048,576 crossings.
- Chromium downloaded the default repeat through source, development, ESM and production. Firefox and WebKit downloaded it through production. The sample contains a repeat and suggested yarn colors. Sett, yarn size and total cloth width are decisions for the weaver.

## Reproduce the readback

From the root of this evidence branch, use an isolated Python environment and run:

```sh
python -m pip install pyweaving==0.0.7
python .github/pr-frames/23078/reopen.py
python .github/pr-frames/23078/verification/exhaustive.py
```

The exhaustive check calls the example's JavaScript writer and the installed Python reader. The app itself uses the existing Neo file-download addon. File format and sparse tie-up conventions are described in the [preserved April 1997 WIF 1.1 specification](https://github.com/pdhammond42/weavedreamer/blob/a1d27f3058b2e0f58531f050c8cdd05785024753/Docs/wif1-1.txt).
