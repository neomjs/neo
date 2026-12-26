import {test, expect} from '@playwright/test';
import fs             from 'node:fs';
import os             from 'node:os';
import path           from 'node:path';

import {
    applyFix,
    checkFingerprint,
    computeActual,
    parseFingerprint
} from '../../../../buildScripts/util/check-front-door-fingerprint.mjs';

const DOC = (fingerprintLine) => [
    '# Fixture Front Door',
    '',
    fingerprintLine,
    '',
    '## 1. First',
    'prose',
    '',
    '## 10. The claims register',
    'receipts',
    '',
    '## 13. Last',
    'closing 🖖'
].join('\n');

function fixtureFile(content) {
    const dir  = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-fingerprint-'));
    const file = path.join(dir, 'Introduction.md');

    fs.writeFileSync(file, content, 'utf8');
    return {dir, file}
}

test.describe('buildScripts.util.check-front-door-fingerprint', () => {

    test('parseFingerprint extracts comma-formatted numbers', () => {
        const parsed = parseFingerprint('x **50,109 bytes / 278 lines / 13 sections** y');

        expect(parsed).toEqual({bytes: 50109, lines: 278, sections: 13});
        expect(parseFingerprint('no declaration here')).toBeNull();
    });

    test('computeActual counts dimensions and structural checksums', () => {
        const actual = computeActual(DOC('**1 bytes / 1 lines / 1 sections**'));

        expect(actual.sections).toBe(3);
        expect(actual.endsWithSalute).toBe(true);
        expect(actual.hasClaimsRegister).toBe(true);
        expect(actual.bytes).toBeGreaterThan(0);
    });

    test('applyFix converges to the fixed point and checkFingerprint passes', () => {
        const {dir, file} = fixtureFile(DOC('**1 bytes / 1 lines / 1 sections**'));

        const fix = applyFix(file);

        expect(fix.converged).toBe(true);

        const result = checkFingerprint(file);

        expect(result.ok).toBe(true);
        expect(result.declared.bytes).toBe(result.actual.bytes);
        fs.rmSync(dir, {recursive: true, force: true});
    });

    test('checkFingerprint fails on byte/line drift after an edit', () => {
        const {dir, file} = fixtureFile(DOC('**1 bytes / 1 lines / 1 sections**'));

        applyFix(file);
        fs.appendFileSync(file, '\ndrifted content 🖖', 'utf8');

        const result = checkFingerprint(file);

        expect(result.ok).toBe(false);
        expect(result.mismatches.join(' ')).toContain('bytes');
        fs.rmSync(dir, {recursive: true, force: true});
    });

    test('checkFingerprint fails when the terminal salute checksum is missing', () => {
        const content     = DOC('**1 bytes / 1 lines / 1 sections**').replace('closing 🖖', 'closing without salute');
        const {dir, file} = fixtureFile(content);

        applyFix(file);

        const result = checkFingerprint(file);

        expect(result.ok).toBe(false);
        expect(result.mismatches.join(' ')).toContain('salute');
        fs.rmSync(dir, {recursive: true, force: true});
    });

    test('checkFingerprint fails when the claims-register heading is missing', () => {
        const content     = DOC('**1 bytes / 1 lines / 1 sections**').replace('## 10. The claims register', '## 10. Renamed');
        const {dir, file} = fixtureFile(content);

        applyFix(file);

        const result = checkFingerprint(file);

        expect(result.ok).toBe(false);
        expect(result.mismatches.join(' ')).toContain('claims-register');
        fs.rmSync(dir, {recursive: true, force: true});
    });

    test('checkFingerprint fails when no fingerprint declaration exists', () => {
        const {dir, file} = fixtureFile(DOC('no declaration line'));

        const result = checkFingerprint(file);

        expect(result.ok).toBe(false);
        expect(result.declared).toBeNull();
        expect(result.mismatches.join(' ')).toContain('no integrity-fingerprint declaration');
        fs.rmSync(dir, {recursive: true, force: true});
    });

    test('a CRLF checkout measures the same dimensions as the LF file', () => {
        const lf = DOC('**1 bytes / 1 lines / 1 sections**');

        expect(computeActual(lf.replace(/\n/g, '\r\n'))).toEqual(computeActual(lf));
    });

    test('a CRLF copy of a fingerprinted file passes, and --fix on CRLF writes the LF numbers', () => {
        const {dir, file} = fixtureFile(DOC('**1 bytes / 1 lines / 1 sections**'));

        applyFix(file);

        const fixedLf = fs.readFileSync(file, 'utf8');

        fs.writeFileSync(file, fixedLf.replace(/\n/g, '\r\n'), 'utf8');
        expect(checkFingerprint(file).ok, checkFingerprint(file).mismatches.join('; ')).toBe(true);

        fs.writeFileSync(file, DOC('**1 bytes / 1 lines / 1 sections**').replace(/\n/g, '\r\n'), 'utf8');
        expect(applyFix(file).converged).toBe(true);

        const fixedCrlf = fs.readFileSync(file, 'utf8');

        expect(parseFingerprint(fixedCrlf)).toEqual(parseFingerprint(fixedLf));
        expect(fixedCrlf, 'the fix keeps the file\'s line endings').toBe(fixedLf.replace(/\n/g, '\r\n'));
        fs.rmSync(dir, {recursive: true, force: true});
    });

    test('the LIVE front door passes its own fingerprint check', () => {
        const result = checkFingerprint();

        expect(result.ok, result.mismatches.join('; ')).toBe(true);
    });
});
