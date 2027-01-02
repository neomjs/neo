import {test, expect} from '@playwright/test';
import fs             from 'node:fs';
import path           from 'node:path';

/**
 * Regression coverage for the release note's lifecycle in `buildScripts/release/publish.mjs`.
 *
 * The note is authored at `.github/RELEASE_NOTES/v{version}.md`: `publish.mjs` requires it before the
 * cut, creates the GitHub release from it and keeps it. The release commit drops every older note by
 * version alone, so the engine holds only notes it has not released; the content sync and the Pages
 * pin carry the released ones to the site. These arms keep the engine that way.
 */

/** @summary Compares two SemVer strings by their numeric core; a prerelease sorts below its release. */
const compareVersions = (a, b) => {
    const parse = value => {
        const [core, pre] = value.split('-');
        return [...core.split('.').map(Number), pre === undefined ? Infinity : -1]
    };
    const [x, y] = [parse(a), parse(b)];
    return x.map((part, index) => part - y[index]).find(delta => delta !== 0) ?? 0
};

const
    root     = process.cwd(),
    notesDir = path.join(root, '.github/RELEASE_NOTES'),
    publish  = () => fs.readFileSync(path.join(root, 'buildScripts/release/publish.mjs'), 'utf8');

test.describe('Release-note lifecycle', () => {
    test('publish.mjs requires the note at its authored path, keeps it, and drops only older notes', () => {
        const src = publish();

        expect(src).toContain('.github/RELEASE_NOTES/v${newVersion}.md');
        expect(src).not.toContain('resources/content');
        expect(src).not.toMatch(/fs\.remove(Sync)?\(releaseNotePath\)/);
        expect(src).toContain('dropReleasedNotes(newVersion)');
        expect(src).toContain('semver.lt(noteVersion, version)');
    });

    test('the engine holds no released note: every note is at or above package.json\'s version', () => {
        const
            {version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')),
            notes     = fs.readdirSync(notesDir).map(name => /^v(.+)\.md$/.exec(name)?.[1]).filter(Boolean);

        expect(notes.length, 'at least the note being written').toBeGreaterThan(0);
        expect(notes.filter(note => compareVersions(note, version) < 0)).toEqual([]);
    });

    test('the engine holds no picture without its note', () => {
        const
            dir      = path.join(root, 'resources/images/release-notes'),
            versions = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.startsWith('v')) : [];

        expect(versions.filter(name => !fs.existsSync(path.join(notesDir, `${name}.md`)))).toEqual([]);
        expect(publish()).toContain("fs.removeSync(path.join(root, 'resources/images/release-notes', `v${noteVersion}`))");
    });

    test('publish.mjs stamps the note before prepare.mjs indexes it, and strips the stamp from the release body (#19409)', () => {
        const
            src        = publish(),
            stampIdx   = src.indexOf('stampReleaseNote(fs.readFileSync(releaseNotePath'),
            prepareIdx = src.indexOf('node buildScripts/release/prepare.mjs');

        expect(stampIdx, 'publish.mjs must stamp the note').toBeGreaterThan(-1);
        expect(prepareIdx).toBeGreaterThan(stampIdx);
        // The release body is the note as merged through the release PR, read at its merge commit
        expect(src).toContain("getReleaseNoteParts(read(['git', 'show', `${mergeCommit}:${notePathInRepo}`]))");
    });

    test('release-book checks run before prepare and finish effects and appear in rehearsal (#23638)', () => {
        const src       = publish(),
              prepare   = src.slice(src.indexOf('function prepare('), src.indexOf('function finish(')),
              finish    = src.slice(src.indexOf('function finish('), src.indexOf('function rehearse(')),
              rehearsal = src.slice(src.indexOf('function rehearse('));

        expect(prepare.indexOf('getReleaseBookProblems(')).toBeGreaterThan(-1);
        expect(prepare.indexOf('getReleaseBookProblems(')).toBeLessThan(prepare.indexOf('git switch -c'));
        expect(prepare).toContain('checkCommittedReleaseBook(state.localBranchSha)');
        expect(finish.indexOf('checkCommittedReleaseBook(mergeCommit)')).toBeLessThan(finish.indexOf('git push --no-verify'));
        expect(finish.indexOf('checkCommittedReleaseBook(mergeCommit)')).toBeGreaterThan(-1);
        expect(rehearsal).toContain("'release book'");
        expect(rehearsal).toContain('checkCommittedReleaseBook(revision)');
        expect(rehearsal).toContain('getReleaseBookProblems(')
    });

    test('release-mention checks run before prepare and finish effects and appear in rehearsal (#23828)', () => {
        const src       = publish(),
              prepare   = src.slice(src.indexOf('function prepare('), src.indexOf('function finish(')),
              finish    = src.slice(src.indexOf('function finish('), src.indexOf('function rehearse(')),
              rehearsal = src.slice(src.indexOf('function rehearse('));

        expect(prepare.indexOf('getReleaseMentionProblems(')).toBeGreaterThan(-1);
        expect(prepare.indexOf('getReleaseMentionProblems(')).toBeLessThan(prepare.indexOf('git switch -c'));
        expect(prepare).toContain('checkCommittedReleaseMentions(state.localBranchSha)');
        expect(finish.indexOf('checkCommittedReleaseMentions(mergeCommit)')).toBeGreaterThan(-1);
        expect(finish.indexOf('checkCommittedReleaseMentions(mergeCommit)')).toBeLessThan(finish.indexOf('git push --no-verify'));
        expect(rehearsal).toContain("'release mentions'");
        expect(rehearsal).toContain('checkCommittedReleaseMentions(revision)');
        expect(rehearsal).toContain('getReleaseMentionProblems(')
    });

    test('release length gates new and resumed prepares and finish before writes (#25020)', () => {
        const src       = publish(),
              prepare   = src.slice(src.indexOf('function prepare('), src.indexOf('function finish(')),
              finish    = src.slice(src.indexOf('function finish('), src.indexOf('function rehearse(')),
              rehearsal = src.slice(src.indexOf('function rehearse('));

        expect(prepare.split('git switch -c')[0]).toContain('checkReleaseLength(getReleaseNoteParts(noteContent).body)');
        expect(prepare.split('git push -u')[0]).toContain('checkReleaseLength(getReleaseNoteParts(readCommittedNote(state.localBranchSha)).body)');
        expect(finish.split('commit-tree')[0]).toContain('checkReleaseLength(body)');
        expect(finish).toContain('fs.writeFileSync(bodyPath, getReleaseBody(body, {commit: mainCommit, repo}))');
        expect(rehearsal).toContain('checkReleaseLength(getReleaseNoteParts(noteContent).body, report)');
        expect(rehearsal).toContain('checkReleaseLength(getReleaseNoteParts(readCommittedNote(revision)).body, report)')
    });

    test('the release commit sets the version first, before the note drop and before prepare.mjs carries it on', () => {
        const
            src        = publish(),
            versionIdx = src.indexOf('setReleaseVersion(newVersion);'),
            dropIdx    = src.indexOf('dropReleasedNotes(newVersion);'),
            prepareIdx = src.indexOf('node buildScripts/release/prepare.mjs');

        expect(versionIdx, 'publish.mjs must set the version in the release commit').toBeGreaterThan(-1);
        expect(dropIdx).toBeGreaterThan(versionIdx);
        expect(prepareIdx).toBeGreaterThan(versionIdx);
        // The version comes from --version or origin/dev, never from the checkout's package.json at load
        expect(src).not.toMatch(/newVersion\s*=\s*fs\.readJsonSync/);
        // `npm version` rewrites package.json through JSON.stringify and drops its aligned columns
        expect(src).not.toMatch(/runCommand\(`npm version/);
    });

    test('every note sits flat in .github/RELEASE_NOTES, one file per version', () => {
        const entries = fs.readdirSync(notesDir, {withFileTypes: true});

        expect(entries.length).toBeGreaterThan(0);
        expect(entries.filter(entry => !entry.isFile()).map(entry => entry.name)).toEqual([]);
        expect(entries.filter(entry => !/^v\d+\.\d+\.\d+(-[\w.]+)?\.md$/.test(entry.name)).map(entry => entry.name)).toEqual([]);
    });

    /**
     * A release leaf is identified by pointing at a note file; `release.mjs` omits `isLeaf` on release
     * nodes, so selecting on it matches nothing. The population is asserted non-empty first, so the arm
     * cannot pass vacuously.
     */
    test('the release index lists each release leaf exactly once', () => {
        const
            releases  = JSON.parse(fs.readFileSync(path.join(root, 'apps/portal/resources/data/releases.json'), 'utf8')),
            leaves    = releases.filter(node => node.path),
            leafIds   = leaves.map(node => node.id),
            leafPaths = leaves.map(node => node.path);

        expect(leaves.length, 'the release index must carry release leaves for this arm to mean anything')
            .toBeGreaterThan(0);

        expect(leafIds.filter((id, index) => leafIds.indexOf(id) !== index)).toEqual([]);
        expect(leafPaths.filter((item, index) => leafPaths.indexOf(item) !== index)).toEqual([]);
    });

    /**
     * The handoff print is the last beat, after the GitHub release, and names the Brain-side checkout.
     * The window is bounded to the print statement, so a `neo-agent-brain` mention elsewhere in the
     * file cannot stand in for it.
     */
    test('the engine half hands off to the Brain-side lifecycle as its last beat', () => {
        const
            src         = publish(),
            lines       = src.split('\n'),
            handoffIdx  = src.lastIndexOf('Next runbook step'),
            releaseIdx  = src.indexOf('gh release create'),
            handoffLine = lines.findLastIndex(line => line.includes('Next runbook step')),
            printEnd    = lines.findIndex((line, index) =>
                index > handoffLine && !/^\s*(console\.log\(|['"`)])/.test(line)),
            handoffPrint = lines.slice(handoffLine, printEnd === -1 ? lines.length : printEnd).join('\n');

        expect(handoffIdx, 'publish.mjs must print the post-release handoff').toBeGreaterThan(-1);
        expect(handoffIdx).toBeGreaterThan(releaseIdx);
        expect(handoffPrint, 'the handoff print itself must name the Brain-side checkout')
            .toMatch(/neo-agent-brain/);
    });
});
