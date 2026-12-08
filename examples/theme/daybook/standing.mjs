/**
 * @module examples/theme/daybook/standing
 * @summary The standing lines of the page: the Engine's own record, read from git and typed by no one.
 *
 * One line for the first commit, one for every major version and one for 14.1.0. A line has the day its commit was
 * made (committer date, UTC), the commits since the line above (the first line counts itself) and the hash that
 * proves it. From the repository root, these commands print every row below in order: ref, date, commits, hash.
 * A tag line's entry is its ref, the first line's the commit's subject (`git log -1 --format=%s cf716f9861`).
 *
 *     prev=
 *     for ref in cf716f9861 $(git tag -l '*.0.0' | sort -V) 14.1.0; do
 *         hash=$(git rev-parse "$ref^{commit}" | cut -c1-10)
 *         date=$(TZ=UTC git log -1 --format=%cd --date=format-local:%Y-%m-%d "$ref^{commit}")
 *         count=$(git rev-list --count ${prev:+$prev..}$ref)
 *         printf '%s\t%s\t%s\t%s\n' "$ref" "$date" "$count" "$hash"
 *         prev=$ref
 *     done
 *
 * The commits add up to what `git rev-list --count 14.1.0` answers.
 */
export const standing = [
    {no: '001', date: '2019-11-10', kind: 'commit', entry: 'Initial commit', commits: 1,     source: 'cf716f9861'},
    {no: '002', date: '2021-04-21', kind: 'tag',    entry: '2.0.0',          commits: 5191,  source: 'f40dcc33b3'},
    {no: '003', date: '2021-12-14', kind: 'tag',    entry: '3.0.0',          commits: 2302,  source: '157b2c5ff9'},
    {no: '004', date: '2022-03-27', kind: 'tag',    entry: '4.0.0',          commits: 384,   source: '947caa19dc'},
    {no: '005', date: '2023-01-24', kind: 'tag',    entry: '5.0.0',          commits: 1874,  source: 'dc0c23d4a0'},
    {no: '006', date: '2023-08-22', kind: 'tag',    entry: '6.0.0',          commits: 1479,  source: 'e9961091da'},
    {no: '007', date: '2024-08-20', kind: 'tag',    entry: '7.0.0',          commits: 2491,  source: 'f95ba04a04'},
    {no: '008', date: '2024-12-14', kind: 'tag',    entry: '8.0.0',          commits: 556,   source: '630cd5902a'},
    {no: '009', date: '2025-05-03', kind: 'tag',    entry: '9.0.0',          commits: 901,   source: '9bbd4cdfe2'},
    {no: '010', date: '2025-07-24', kind: 'tag',    entry: '10.0.0',         commits: 885,   source: '30ff8bd16d'},
    {no: '011', date: '2025-11-09', kind: 'tag',    entry: '11.0.0',         commits: 924,   source: '7526470b2f'},
    {no: '012', date: '2026-02-28', kind: 'tag',    entry: '12.0.0',         commits: 2851,  source: '3782f45c5d'},
    {no: '013', date: '2026-06-12', kind: 'tag',    entry: '13.0.0',         commits: 3623,  source: '3c0e0e0cba'},
    {no: '014', date: '2026-11-23', kind: 'tag',    entry: '14.0.0',         commits: 5074,  source: '3f3acb8aea'},
    {no: '015', date: '2026-12-01', kind: 'tag',    entry: '14.1.0',         commits: 384,   source: '1436137629'}
];
