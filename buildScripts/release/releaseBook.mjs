import {execFileSync} from 'node:child_process';
import fs             from 'node:fs';
import path           from 'node:path';
import matter         from 'gray-matter';
import {marked}       from 'marked';
import semver         from 'semver';

/**
 * @summary Validates the release-specific marked book and its published cover against the candidate tree.
 * Editions declare the exact full SemVer in `releaseVersion`. Their slug is `engine-MAJOR-MINOR` for a
 * zero-patch release, or `engine-MAJOR-MINOR-PATCH` otherwise. Prereleases append `-pre-` and their
 * identifiers joined by hyphens, for example `engine-14-2-pre-rc-1`. A separate lossless suffix preserves
 * identifiers containing uppercase letters or literal hyphens so older release links keep their own edition.
 * @param {String} content Authored release note.
 * @param {String} version Full release version, including any prerelease or build metadata.
 * @param {String} root Candidate checkout or tree path base.
 * @param {String} [repoRoot=process.cwd()] Git repository holding the pinned cover commit.
 * @param {Object} [tree] Optional committed-tree adapter for reading manifests and asset metadata.
 * @returns {String[]} Problems, empty when the release book is ready.
 */
export function getReleaseBookProblems(content, version, root, repoRoot = process.cwd(), tree = null) {
    if (!semver.valid(version)) return [`Invalid release version: ${version}`];
    if (semver.lt(`${semver.major(version)}.${semver.minor(version)}.${semver.patch(version)}`, '14.2.0')) return [];

    const parsed     = semver.parse(version),
          prerelease = parsed.prerelease.join('.'),
          suffix     = /[A-Z-]/.test(prerelease) ? '-variant-' + Buffer.from(prerelease).toString('hex') :
              prerelease && '-pre-' + parsed.prerelease.join('-'),
          slug = `engine-${parsed.major}-${parsed.minor}${parsed.patch ? '-' + parsed.patch : ''}${suffix}`,
          tokens = marked.lexer(matter(content).content),
          books = path.resolve(root, 'resources/gallery-books'),
          dir = path.join(books, slug),
          marker = /^<!--\s*neo-gallery-book:\s*([a-z0-9]+(?:-[a-z0-9]+)*)\s*-->$/,
          isMarker = token => token.type === 'html' && marker.exec(token.raw.trim())?.[1] === slug;

    if (tokens.filter(isMarker).length !== 1) return [`Expected one linked cover marked <!-- neo-gallery-book: ${slug} -->`];
    const manifest = path.join(dir, 'edition.json');
    let edition;
    try {
        edition = JSON.parse(tree ? tree.read(manifest) : fs.readFileSync(manifest, 'utf8'))
    } catch {
        return [`Missing or invalid edition manifest for ${slug}`]
    }
    if (edition?.releaseVersion !== version) return [`Edition ${slug} must declare releaseVersion ${version}`];
    let index = tokens.findIndex(isMarker) + 1;
    while (tokens[index]?.type === 'space') index++;
    const paragraph = tokens[index],
          link      = paragraph?.type === 'paragraph' && paragraph.tokens?.length === 1 ? paragraph.tokens[0] : null,
          image     = link?.type === 'link' && link.tokens?.length === 1 ? link.tokens[0] : null,
          problems  = [];

    let destination;
    try { destination = new URL(link?.href) } catch {}
    if (destination?.origin !== 'https://neomjs.com' || destination.pathname !== '/examples/component/galleryBook/index.html' ||
        destination.searchParams.get('edition') !== slug || image?.type !== 'image' || !image.text?.trim()) {
        problems.push(`Release book ${slug} needs a marked linked cover to its standalone edition`)
    }

    const assetExists = asset => {
        if (typeof asset !== 'string' || !asset || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(asset)) return false;
        const file = path.resolve(dir, asset);
        if (!file.startsWith(books + path.sep)) return false;
        if (tree) return tree.hasAsset(file);
        const stat = fs.lstatSync(file, {throwIfNoEntry: false});
        return stat?.isFile() && stat.size > 0
    };
    if (edition.id !== slug || !Array.isArray(edition.pages) || !edition.pages.length ||
        !edition.pages.every(page => page && typeof page.id === 'string' && page.id.trim() && assetExists(page.image)) ||
        !assetExists(edition.cover?.image)) {
        problems.push(`Edition ${slug} needs its own id, a cover and illustrated pages with available assets`)
    }

    const coverPath = `resources/gallery-books/${slug}/${edition.cover?.image || ''}`;
    let coverUrl;
    try { coverUrl = new URL(image?.href) } catch {}
    const parts = coverUrl?.pathname.match(/^\/neomjs\/neo\/([0-9a-f]{40})\/(.+)$/);
    if (coverUrl?.origin !== 'https://raw.githubusercontent.com' || !parts || parts[2] !== coverPath) {
        problems.push(`Release book ${slug} needs its commit-pinned cover image`)
    } else if (assetExists(edition.cover?.image)) {
        try {
            const options   = {cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']},
                  pinned    = execFileSync('git', ['rev-parse', '--verify', `${parts[1]}:${coverPath}`], options).trim(),
                  candidate = tree ? tree.blob(path.resolve(dir, edition.cover.image)) :
                      execFileSync('git', ['hash-object', path.resolve(dir, edition.cover.image)], options).trim();
            if (pinned !== candidate) throw new Error('cover differs');
        } catch {
            problems.push(`Release book ${slug} cover does not match the pinned Git object; fetch the pinned commit if it is missing`)
        }
    }
    return problems
}

/**
 * @summary Validates a committed release using tree metadata without extracting historical book assets.
 * @param {String} content Release note from the candidate commit.
 * @param {String} version Release version.
 * @param {String} revision Candidate commit.
 * @param {String} repoRoot Git repository holding the candidate and pinned cover commit.
 * @returns {String[]} Release book problems.
 */
export function getCommittedReleaseBookProblems(content, version, revision, repoRoot) {
    const options = {cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024},
          entries = execFileSync('git', ['ls-tree', '-r', '-l', '-z', revision, '--', 'resources/gallery-books'], options),
          files   = new Map();

    for (const entry of entries.split('\0')) {
        const match = /^(100\d{3}) blob ([0-9a-f]+)\s+(\d+)\t([\s\S]+)$/.exec(entry);
        if (match) files.set(path.resolve(repoRoot, match[4]), {id: match[2], size: Number(match[3])})
    }
    const tree = {
        read: file => {
            const entry = files.get(file);
            if (!entry) throw new Error('Missing committed file');
            return execFileSync('git', ['cat-file', 'blob', entry.id], options)
        },
        hasAsset: file => (files.get(file)?.size || 0) > 0,
        blob    : file => files.get(file)?.id
    };
    return getReleaseBookProblems(content, version, repoRoot, repoRoot, tree)
}
