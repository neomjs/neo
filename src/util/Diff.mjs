import Base from '../core/Base.mjs';

const defaultMaxD       = 2000,
      defaultMaxTimeMs  = 1500,
      hunkEndRe         = /^(?:--- |---$|-- $|diff |From |Index: )/,
      hunkHeaderRe      = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/,
      maxWordBlockLines = 120,
      maxWordD          = 160,
      maxWordTokens     = 400,
      opAdd             = 1,
      opEqual           = 0,
      opRemove          = -1,
      wordTokenRe       = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

/**
 * @summary Pure static diff engine implementing bounded Myers O(ND) comparison, intra-line word diffing,
 * unified patch parsing, and lossless patch application.
 *
 * `Neo.util.Diff` performs data-plane text comparison in the App worker with no DOM or view coupling.
 * Every line retains its exact line ending (`\r\n`, `\n`, `\r`, or `''` at EOF) so CRLF-vs-LF edits and
 * missing trailing newlines surface explicitly and applying any result to `oldText` reproduces `newText`
 * byte-for-byte. When an edit distance or time budget is exceeded on pathological inputs, comparison falls
 * back deterministically with `simplified: true` while remaining lossless.
 *
 * @class Neo.util.Diff
 * @extends Neo.core.Base
 */
class Diff extends Base {
    static config = {
        /**
         * @member {String} className='Neo.util.Diff'
         * @protected
         */
        className: 'Neo.util.Diff'
    }

    /**
     * Scans consecutive `remove` + `add` blocks in `lines` and populates intra-line word `changes`
     * and `eolChanged` flags on paired lines.
     * @param {Object[]} lines            Diff line objects to annotate in place
     * @param {Boolean}  [simplified=false] Whether the diff used the simplified fallback
     * @protected
     * @static
     */
    static annotateWordChanges(lines, simplified=false) {
        let len = lines.length,
            i   = 0;

        while (i < len) {
            if (lines[i].type !== 'remove') { i++; continue }

            let remStart = i;
            while (i < len && lines[i].type === 'remove') i++;
            let remEnd   = i,
                addStart = i;
            while (i < len && lines[i].type === 'add') i++;
            let pairCount = Math.min(remEnd - remStart, i - addStart);

            if (pairCount === 0 || (simplified && pairCount > maxWordBlockLines)) continue;

            for (let p = 0; p < pairCount; p++) {
                let remLine = lines[remStart + p],
                    addLine = lines[addStart + p];

                if (remLine.eol !== addLine.eol) {
                    remLine.eolChanged = true;
                    addLine.eolChanged = true
                }

                if (remLine.text !== addLine.text) {
                    let wordDiff = Diff.computeWordChanges(remLine.text, addLine.text);
                    remLine.changes = wordDiff.oldChanges;
                    addLine.changes = wordDiff.newChanges
                }
            }
        }
    }

    /**
     * Applies a diff result produced by {@link #compare} to `oldText` and returns the reconstructed new text.
     * Throws when a `context` or `remove` line does not match `oldText` byte-for-byte.
     * @param {String} oldText    Original text before the diff
     * @param {Object} diffResult Result object containing a `lines` array
     * @returns {String}
     * @static
     */
    static apply(oldText, diffResult) {
        let oldLines = Diff.splitLines(oldText ?? ''),
            lines    = diffResult?.lines || [],
            out      = [],
            oldIdx   = 0;

        for (let i = 0; i < lines.length; i++) {
            let line = lines[i],
                raw  = line.text + line.eol;

            if (line.type === 'context' || line.type === 'remove') {
                if (oldIdx >= oldLines.length || oldLines[oldIdx].raw !== raw) {
                    throw new Error(`Diff apply mismatch at old line ${oldIdx + 1}`)
                }
                if (line.type === 'context') out.push(raw);
                oldIdx++
            } else if (line.type === 'add') {
                out.push(raw)
            }
        }

        if (oldIdx !== oldLines.length) {
            throw new Error(`Diff apply left ${oldLines.length - oldIdx} unconsumed old line(s)`)
        }

        return out.join('')
    }

    /**
     * Builds line entry objects from prefix/suffix counts and middle edit operations, annotating paired
     * remove/add lines with intra-line word changes and EOL-only diff markers.
     * @param {Object}   data
     * @param {Object[]} data.newLines   Split new lines
     * @param {Object[]} data.oldLines   Split old lines
     * @param {Number[]} data.ops        Middle edit operations (`opEqual`, `opRemove`, `opAdd`)
     * @param {Number}   data.prefixLen  Count of identical leading lines
     * @param {Boolean}  data.simplified Whether Myers fell back to simplified mode
     * @param {Number}   data.suffixLen  Count of identical trailing lines
     * @returns {Object[]}
     * @protected
     * @static
     */
    static buildLineEntries({newLines, oldLines, ops, prefixLen, simplified, suffixLen}) {
        let lines  = [],
            oldNum = 1,
            newNum = 1,
            oldMid = oldLines.length - prefixLen - suffixLen,
            oldIdx = prefixLen,
            newIdx = prefixLen,
            i;

        for (i = 0; i < prefixLen; i++) {
            lines.push(Diff.createLine({entry: oldLines[i], newNumber: newNum++, oldNumber: oldNum++, type: 'context'}))
        }

        for (i = 0; i < ops.length; i++) {
            let op = ops[i];

            if (op === opEqual) {
                newIdx++;
                lines.push(Diff.createLine({entry: oldLines[oldIdx++], newNumber: newNum++, oldNumber: oldNum++, type: 'context'}))
            } else if (op === opRemove) {
                lines.push(Diff.createLine({entry: oldLines[oldIdx++], newNumber: null, oldNumber: oldNum++, type: 'remove'}))
            } else {
                lines.push(Diff.createLine({entry: newLines[newIdx++], newNumber: newNum++, oldNumber: null, type: 'add'}))
            }
        }

        for (i = 0; i < suffixLen; i++) {
            lines.push(Diff.createLine({entry: oldLines[prefixLen + oldMid + i], newNumber: newNum++, oldNumber: oldNum++, type: 'context'}))
        }

        Diff.annotateWordChanges(lines, simplified);
        return lines
    }

    /**
     * Compares two texts line-by-line using bounded Myers O(ND) diffing with exact EOL preservation
     * and intra-line word change annotations.
     * @param {String|Object} oldText   Original text, or an options object `{oldText, newText, maxD, maxTimeMs}`
     * @param {String}        [newText] Updated text when positional strings are passed
     * @returns {{lines: Object[], simplified: Boolean}}
     * @static
     */
    static compare(oldText, newText) {
        let maxD      = defaultMaxD,
            maxTimeMs = defaultMaxTimeMs,
            left      = oldText,
            right     = newText;

        if (Neo.isObject(oldText)) {
            left      = oldText.oldText ?? '';
            right     = oldText.newText ?? '';
            maxD      = oldText.maxD ?? defaultMaxD;
            maxTimeMs = oldText.maxTimeMs ?? defaultMaxTimeMs
        }

        let oldLines  = Diff.splitLines(String(left ?? '')),
            newLines  = Diff.splitLines(String(right ?? '')),
            oldLen    = oldLines.length,
            newLen    = newLines.length,
            prefixLen = 0,
            suffixLen = 0;

        while (prefixLen < oldLen && prefixLen < newLen && oldLines[prefixLen].raw === newLines[prefixLen].raw) prefixLen++;

        let maxSuffix = Math.min(oldLen - prefixLen, newLen - prefixLen);

        while (suffixLen < maxSuffix && oldLines[oldLen - 1 - suffixLen].raw === newLines[newLen - 1 - suffixLen].raw) suffixLen++;

        let oldMidLen  = oldLen - prefixLen - suffixLen,
            newMidLen  = newLen - prefixLen - suffixLen,
            ops        = [],
            simplified = false;

        if (oldMidLen === 0 && newMidLen > 0) {
            ops = new Array(newMidLen).fill(opAdd)
        } else if (newMidLen === 0 && oldMidLen > 0) {
            ops = new Array(oldMidLen).fill(opRemove)
        } else if (oldMidLen > 0 && newMidLen > 0) {
            let {aIds, bIds} = Diff.internSlices({newLines, newMidLen, oldLines, oldMidLen, prefixLen}),
                deadline     = maxTimeMs > 0 ? performance.now() + maxTimeMs : 0,
                result       = Diff.runMyers({aIds, bIds, deadline, maxD});

            ops        = result.ops;
            simplified = result.simplified
        }

        return {
            lines: Diff.buildLineEntries({newLines, oldLines, ops, prefixLen, simplified, suffixLen}),
            simplified
        }
    }

    /**
     * Computes merged intra-line character ranges `[{start, end}]` for the changed word tokens
     * between two paired line texts.
     * @param {String} oldLineText Text of the removed line
     * @param {String} newLineText Text of the added line
     * @returns {{newChanges: Object[], oldChanges: Object[]}}
     * @protected
     * @static
     */
    static computeWordChanges(oldLineText, newLineText) {
        let oldTokens = Diff.tokenizeWords(oldLineText),
            newTokens = Diff.tokenizeWords(newLineText);

        if (oldTokens.length === 0 || newTokens.length === 0) {
            return {
                newChanges: newLineText.length > 0 ? [{end: newLineText.length, start: 0}] : [],
                oldChanges: oldLineText.length > 0 ? [{end: oldLineText.length, start: 0}] : []
            }
        }

        if (oldTokens.length > maxWordTokens || newTokens.length > maxWordTokens) {
            return {newChanges: [], oldChanges: []}
        }

        let {aIds, bIds}      = Diff.internTokenArrays(oldTokens, newTokens),
            {ops, simplified} = Diff.runMyers({aIds, bIds, deadline: 0, maxD: maxWordD}),
            oldChanges        = [],
            newChanges        = [],
            oldIdx            = 0,
            newIdx            = 0;

        if (simplified) return {newChanges, oldChanges};

        for (let i = 0; i < ops.length; i++) {
            let op = ops[i];

            if (op === opEqual) { oldIdx++; newIdx++ }
            else if (op === opRemove) Diff.pushRange(oldChanges, oldTokens[oldIdx++]);
            else Diff.pushRange(newChanges, newTokens[newIdx++])
        }

        return {newChanges, oldChanges}
    }

    /**
     * Constructs a normalized diff line record.
     * @param {Object} data Line descriptor `{entry, hunkIndex?, newNumber, oldNumber, type}`
     * @returns {Object}
     * @protected
     * @static
     */
    static createLine({entry, hunkIndex, newNumber, oldNumber, type}) {
        let record = {
            changes   : [],
            eol       : entry.eol,
            eolChanged: false,
            newNumber,
            noNewline : entry.eol === '',
            oldNumber,
            text      : entry.text,
            type
        };

        if (hunkIndex !== undefined) record.hunkIndex = hunkIndex;
        return record
    }

    /**
     * Interns two middle slices of split lines into compact `Int32Array` sequence IDs.
     * @param {Object} data Slice descriptor `{newLines, newMidLen, oldLines, oldMidLen, prefixLen}`
     * @returns {{aIds: Int32Array, bIds: Int32Array}}
     * @protected
     * @static
     */
    static internSlices({newLines, newMidLen, oldLines, oldMidLen, prefixLen}) {
        let idMap  = new Map(),
            nextId = 1,
            aIds   = new Int32Array(oldMidLen),
            bIds   = new Int32Array(newMidLen),
            i;

        for (i = 0; i < oldMidLen; i++) {
            let raw = oldLines[prefixLen + i].raw,
                id  = idMap.get(raw);

            if (id === undefined) { id = nextId++; idMap.set(raw, id) }
            aIds[i] = id
        }

        for (i = 0; i < newMidLen; i++) {
            let raw = newLines[prefixLen + i].raw,
                id  = idMap.get(raw);

            if (id === undefined) { id = nextId++; idMap.set(raw, id) }
            bIds[i] = id
        }

        return {aIds, bIds}
    }

    /**
     * Interns two word token arrays into compact `Int32Array` sequence IDs.
     * @param {Object[]} oldTokens Old line tokens
     * @param {Object[]} newTokens New line tokens
     * @returns {{aIds: Int32Array, bIds: Int32Array}}
     * @protected
     * @static
     */
    static internTokenArrays(oldTokens, newTokens) {
        let idMap  = new Map(),
            nextId = 1,
            aIds   = new Int32Array(oldTokens.length),
            bIds   = new Int32Array(newTokens.length),
            i;

        for (i = 0; i < oldTokens.length; i++) {
            let id = idMap.get(oldTokens[i].text);
            if (id === undefined) { id = nextId++; idMap.set(oldTokens[i].text, id) }
            aIds[i] = id
        }

        for (i = 0; i < newTokens.length; i++) {
            let id = idMap.get(newTokens[i].text);
            if (id === undefined) { id = nextId++; idMap.set(newTokens[i].text, id) }
            bIds[i] = id
        }

        return {aIds, bIds}
    }

    /**
     * Parses a standard unified diff patch (`---`/`+++`, multi-hunk `@@ -a,b +c,d @@`, `\ No newline at end of file`)
     * into the structured `{hunks, lines, simplified}` format shared with {@link #compare}.
     * @param {String} patchText Unified diff text
     * @returns {{hunks: Object[], lines: Object[], simplified: Boolean}}
     * @static
     */
    static parsePatch(patchText) {
        if (!patchText) return {hunks: [], lines: [], simplified: false};

        let rawLines    = Diff.splitLines(String(patchText)),
            lines       = [],
            hunks       = [],
            currentHunk = null,
            oldNum      = 0,
            newNum      = 0,
            oldEnd      = 0,
            newEnd      = 0;

        for (let i = 0; i < rawLines.length; i++) {
            let rawLine = rawLines[i].text,
                rawEol  = rawLines[i].eol,
                match   = hunkHeaderRe.exec(rawLine);

            if (match) {
                oldNum      = Number(match[1]);
                newNum      = Number(match[3]);
                currentHunk = {
                    endIndex  : lines.length,
                    header    : rawLine,
                    index     : hunks.length,
                    newCount  : match[4] === undefined ? 1 : Number(match[4]),
                    newStart  : newNum,
                    oldCount  : match[2] === undefined ? 1 : Number(match[2]),
                    oldStart  : oldNum,
                    section   : match[5] ? match[5].trim() : '',
                    startIndex: lines.length
                };
                hunks.push(currentHunk);
                oldEnd = oldNum + currentHunk.oldCount;
                newEnd = newNum + currentHunk.newCount;
                continue
            }

            // A complete hunk ends at the next file/commit header or blank separator; undercounted hunks still keep real diff lines.
            if (currentHunk && oldNum >= oldEnd && newNum >= newEnd && (rawLine === '' || hunkEndRe.test(rawLine))) {
                currentHunk = null
            }

            if (!currentHunk) continue;

            if (rawLine.startsWith('\\')) {
                let prev = lines[lines.length - 1];
                if (prev) { prev.eol = ''; prev.noNewline = true }
                continue
            }

            let prefix = rawLine[0],
                entry  = {eol: rawEol || '\n', text: prefix === ' ' || prefix === '-' || prefix === '+' ? rawLine.slice(1) : ''};

            if (prefix === ' ' || rawLine === '') {
                lines.push(Diff.createLine({entry, hunkIndex: currentHunk.index, newNumber: newNum++, oldNumber: oldNum++, type: 'context'}));
                currentHunk.endIndex = lines.length
            } else if (prefix === '-') {
                lines.push(Diff.createLine({entry, hunkIndex: currentHunk.index, newNumber: null, oldNumber: oldNum++, type: 'remove'}));
                currentHunk.endIndex = lines.length
            } else if (prefix === '+') {
                lines.push(Diff.createLine({entry, hunkIndex: currentHunk.index, newNumber: newNum++, oldNumber: null, type: 'add'}));
                currentHunk.endIndex = lines.length
            } else if (rawLine.startsWith('diff ')) {
                currentHunk = null
            }
        }

        Diff.annotateWordChanges(lines, false);
        return {hunks, lines, simplified: false}
    }

    /**
     * Appends `{start, end}` to `ranges`, coalescing adjacent intervals into one span.
     * @param {Object[]} ranges Existing range array
     * @param {Object}   token  Token carrying `{start, end}`
     * @protected
     * @static
     */
    static pushRange(ranges, token) {
        let last = ranges[ranges.length - 1];

        if (last && last.end === token.start) last.end = token.end;
        else ranges.push({end: token.end, start: token.start})
    }

    /**
     * Executes bounded forward Myers O(ND) over interned integer sequences and backtracks the
     * shortest edit script. Falls back to removing all of `aIds` then adding all of `bIds` when
     * `maxD` or `deadline` is exceeded.
     * @param {Object}     data
     * @param {Int32Array} data.aIds     Interned old sequence
     * @param {Int32Array} data.bIds     Interned new sequence
     * @param {Number}     data.deadline Monotonic `performance.now()` deadline (`0` disables)
     * @param {Number}     data.maxD     Maximum edit distance before simplified fallback
     * @returns {{ops: Number[], simplified: Boolean}}
     * @protected
     * @static
     */
    static runMyers({aIds, bIds, deadline, maxD}) {
        let n      = aIds.length,
            m      = bIds.length,
            limit  = Math.min(n + m, maxD),
            offset = limit + 1,
            v      = new Int32Array(2 * offset + 1),
            trace  = [],
            finalD = -1,
            d;

        v[offset + 1] = 0;

        for (d = 0; d <= limit; d++) {
            if (deadline && (d & 63) === 0 && performance.now() > deadline) break;

            for (let k = -d; k <= d; k += 2) {
                let x = (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]))
                        ? v[offset + k + 1]
                        : v[offset + k - 1] + 1,
                    y = x - k;

                while (x < n && y < m && aIds[x] === bIds[y]) { x++; y++ }
                v[offset + k] = x;

                if (x === n && y === m) { finalD = d; break }
            }

            if (finalD !== -1) break;
            trace.push(v.slice(offset - d, offset + d + 1))
        }

        if (finalD === -1) {
            let fallback = new Array(n + m);
            fallback.fill(opRemove, 0, n);
            fallback.fill(opAdd, n, n + m);
            return {ops: fallback, simplified: true}
        }

        let ops = [],
            x   = n,
            y   = m;

        for (d = finalD; d > 0; d--) {
            let prevV      = trace[d - 1],
                prevOffset = d - 1,
                k          = x - y,
                prevK      = (k === -d || (k !== d && prevV[prevOffset + k - 1] < prevV[prevOffset + k + 1])) ? k + 1 : k - 1,
                prevX      = prevV[prevOffset + prevK],
                prevY      = prevX - prevK;

            while (x > prevX && y > prevY) { ops.push(opEqual); x--; y-- }
            if (x > prevX) { ops.push(opRemove); x-- }
            else { ops.push(opAdd); y-- }
        }

        while (x > 0 && y > 0) { ops.push(opEqual); x--; y-- }
        ops.reverse();
        return {ops, simplified: false}
    }

    /**
     * Splits text into line objects preserving exact per-line EOL (`\r\n`, `\n`, `\r`, or `''`).
     * Joining `line.text + line.eol` reproduces the original string losslessly.
     * @param {String} text Input string
     * @returns {Array<{eol: String, raw: String, text: String}>}
     * @static
     */
    static splitLines(text) {
        if (!text) return [];

        let len   = text.length,
            lines = [],
            start = 0,
            i     = 0;

        while (i < len) {
            let code = text.charCodeAt(i);

            if (code === 10 || code === 13) {
                let lineText = text.slice(start, i),
                    eol      = code === 13 && i + 1 < len && text.charCodeAt(i + 1) === 10 ? '\r\n' : (code === 13 ? '\r' : '\n');

                i += eol.length;
                lines.push({eol, raw: lineText + eol, text: lineText});
                start = i
            } else {
                i++
            }
        }

        if (start < len) {
            let lineText = text.slice(start);
            lines.push({eol: '', raw: lineText, text: lineText})
        }

        return lines
    }

    /**
     * Tokenizes a line into contiguous word, whitespace, and punctuation tokens with character offsets.
     * @param {String} text Single line text without EOL
     * @returns {Array<{end: Number, start: Number, text: String}>}
     * @protected
     * @static
     */
    static tokenizeWords(text) {
        let tokens = [],
            match;

        wordTokenRe.lastIndex = 0;

        while ((match = wordTokenRe.exec(text)) !== null) {
            tokens.push({end: match.index + match[0].length, start: match.index, text: match[0]})
        }

        return tokens
    }
}

export default Neo.setupClass(Diff);
