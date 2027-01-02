import {expect, test}                                                              from '@playwright/test';
import {decodeExperiment, decodeExperimentRoute, encodeExperiment, experimentHref} from '../../../../../../docs/app/view/experimentRecipe.mjs';

const classId     = 'Neo.button.Base',
      examplePath = 'examples/button/base/index.html';

test('recipes are deterministic, typed and bound to the exact example', () => {
    const entries = [['width', 200], ['disabled', true], ['badgePosition', 'top-end']],
          recipe  = encodeExperiment(classId, examplePath, entries);

    expect(recipe).toBe(encodeExperiment(classId, examplePath, entries.toReversed()));
    expect(decodeExperiment(recipe, classId, examplePath)).toEqual(entries.toReversed().sort(([a], [b]) => a.localeCompare(b)));
    expect(decodeExperiment(recipe, 'Neo.grid.Container', examplePath)).toBeNull();
    expect(decodeExperiment(recipe, classId, 'examples/button/split/index.html')).toBeNull()
});

test('malformed, oversized, duplicate, dangerous and nonliteral settings fail closed', () => {
    const raw = entries => JSON.stringify([1, classId, examplePath, entries]);

    for (const value of ['not json', '{}', 'x'.repeat(1600), raw([['width', {}]]), raw([['width', ['44']]]),
        raw([['width', 100], ['width', 200]]), raw([['__proto__', 'x']]), raw([['constructor', false]]), raw([['prototype', true]]),
        raw([['width', 'x'.repeat(121)]])]) {
        expect(decodeExperiment(value, classId, examplePath)).toBeNull()
    }

    expect(encodeExperiment(classId, examplePath, [['width', Infinity]])).toBeNull();
    expect(encodeExperiment(classId, examplePath, [['width', 100], ['width', 200]])).toBeNull();
    expect(encodeExperiment(classId, examplePath, [['width', {}]])).toBeNull();
    expect(decodeExperimentRoute('%broken')).toBe('')
});

test('Portal query and standalone hash routes carry one format, with only presentation flags', () => {
    const recipe = encodeExperiment(classId, examplePath, [['width', 200]]),
          search = '?theme=neo-theme-neo-light&token=not-for-sharing&protected=1&inherited=0',
          portal = new URL(experimentHref('https://example.test/other?token=bad', `/docs/${classId}`, search, recipe)),
          docs   = new URL(experimentHref('https://example.test/docs/index.html?token=bad#/reference', `#/reference/${classId}`, search, recipe));

    expect(portal.pathname).toBe(`/docs/${classId}`);
    expect(portal.searchParams.get('experiment')).toBe(recipe);
    expect(docs.pathname).toBe('/docs/index.html');
    expect(docs.searchParams.has('experiment')).toBe(false);
    expect(decodeExperimentRoute(docs.hash.split('/experiment/')[1])).toBe(recipe);

    for (const url of [portal, docs]) {
        expect(url.searchParams.get('theme')).toBe('neo-theme-neo-light');
        expect(url.searchParams.get('protected')).toBe('1');
        expect(url.searchParams.get('inherited')).toBe('0');
        expect(url.searchParams.has('token')).toBe(false)
    }
});
