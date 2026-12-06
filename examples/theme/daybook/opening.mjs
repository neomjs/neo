/**
 * @module examples/theme/daybook/opening
 * @summary The two lines the page opens with in pencil, so its first frame shows its rule: one names its source and
 * Keep will keep it, one names none and stays pencil.
 *
 * The first is a record like the standing ones, one line further: the commit that added theme Clio, the day it was
 * made (committer date, UTC), the commits since 14.1.0 (`git rev-list --count 14.1.0..75621aa0ff`) and its hash. The
 * second is hearsay. It has no date of its own and takes the day of the visit. Both are records, so no voice
 * translates them.
 */
export const opening = [
    {date: '2026-12-04', kind: 'commit', entry: 'Theme Clio, light and dark', commits: 178, source: '75621aa0ff'},
    {entry: 'It worked on my machine'}
];
