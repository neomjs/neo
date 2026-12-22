import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsPreviewFuzzySearchTest'}});

import {test, expect}        from '@playwright/test';
import {correctQuery,
        editDistance,
        findReferenceMatches,
        suggestCorrections} from '../../../../../../docs/app/view/referenceSearch.mjs';

const engine  = {isEngineSource: true, root: 'src'},
      classes = [
          {id: 'Neo.core.Base',             parent: null,                 ...engine},
          {id: 'Neo.component.Base',        parent: 'Neo.core.Base',      ...engine, ntype: 'component'},
          {id: 'Neo.button.Base',           parent: 'Neo.component.Base', ...engine, ntype: 'button', summary: 'A clickable button'},
          {id: 'Neo.button.Split',          parent: 'Neo.button.Base',    ...engine, ntype: 'split-button'},
          {id: 'Neo.container.Base',        parent: 'Neo.component.Base', ...engine, ntype: 'container'},
          {id: 'Neo.tab.Container',         parent: 'Neo.container.Base', ...engine, ntype: 'tab-container'},
          {id: 'Neo.grid.Container',        parent: 'Neo.container.Base', ...engine, ntype: 'grid-container'},
          {id: 'Neo.grid.Body',             parent: 'Neo.component.Base', ...engine, ntype: 'grid-body'},
          {id: 'Neo.form.field.Text',       parent: 'Neo.component.Base', ...engine, ntype: 'textfield'},
          {id: 'Demo.button.Fancy',         parent: 'Neo.button.Base',    isEngineSource: false, root: 'apps'},
          {id: 'Portal.view.ContainerDemo', parent: 'Neo.container.Base', isEngineSource: true,  root: 'apps'},
          {id: 'Portal.view.Hamburger',     parent: 'Neo.button.Base',    isEngineSource: true,  root: 'apps', ntype: 'hamburger'}
      ];

const searchEntries = [
    [2, 'c', 'iconPosition', 'iconPosition_', 'p', 1],
    [2, 'm', 'onClick',      null,            'p', 0],
    [6, 'c', 'rowHeight',    'rowHeight_',    'p', 1],
    [1, 'm', 'focus',        null,            'p', 0]
];

function search(query, extra = {}) {
    return findReferenceMatches({
        catalog      : {classes},
        query,
        searchEntries,
        showProtected: false,
        ...extra
    })
}

const names = matches => matches.map(match => match.kind ? `${match.classId}#${match.name}` : match.classId);

test('editDistance counts single edits and adjacent transpositions, and stops past the limit', () => {
    expect(editDistance('buton',    'button',    1)).toBe(1); // insertion
    expect(editDistance('gird',     'grid',      1)).toBe(1); // transposition
    expect(editDistance('containr', 'container', 2)).toBe(1); // insertion
    expect(editDistance('buttom',   'button',    1)).toBe(1); // substitution
    expect(editDistance('grid',     'grid',      1)).toBe(0);
    expect(editDistance('banana',   'button',    1)).toBe(2); // capped at max + 1
    expect(editDistance('ab',       'abcdef',    2)).toBe(3)  // length gap alone exceeds max
});

test('typo queries surface the intended Engine class first and rank exactly like the corrected query', () => {
    expect(names(search('buton')).slice(0, 1)).toEqual(['Neo.button.Base']);
    expect(names(search('containr')).slice(0, 3)).toContain('Neo.container.Base');
    expect(names(search('gird')).slice(0, 3)).toContain('Neo.grid.Container');

    expect(search('buton')).toEqual(search('button'));
    expect(search('gird')).toEqual(search('grid'));
    expect(search('containr')).toEqual(search('container'));

    // Engine-first tie-breaking still applies to corrected results
    let butonResults = names(search('buton'));
    expect(butonResults.indexOf('Neo.button.Split')).toBeLessThan(butonResults.indexOf('Demo.button.Fancy'))
});

test('corrects dotted class IDs segment by segment and finds members from search.json', () => {
    expect(names(search('Neo.buton')).slice(0, 2)).toEqual(['Neo.button.Base', 'Neo.button.Split']);
    expect(names(search('neo.gird.containr')).slice(0, 1)).toEqual(['Neo.grid.Container']);
    expect(names(search('iconPositon'))).toEqual(['Neo.button.Base#iconPosition']);
    expect(names(search('rowHieght'))).toEqual(['Neo.grid.Container#rowHeight'])
});

test('exact class-ID, prefix, and Engine-first matches strictly outrank typo matches', () => {
    for (let query of ['Neo.button.Base', 'button', 'Neo.grid', 'grid', 'container', 'textfield', 'focus', 'Split iconPosition']) {
        expect(search(query)).toEqual(search(query, {fuzzy: false}))
    }

    expect(names(search('Neo.button.Base')).slice(0, 1)).toEqual(['Neo.button.Base']);

    // Typo results only ever follow the exact results
    for (let query of ['buton', 'gird', 'containr', 'iconPositon', 'onClik']) {
        let exact = search(query, {fuzzy: false});
        expect(search(query).slice(0, exact.length)).toEqual(exact)
    }
});

test('unrelated terms and short tokens produce no typo noise', () => {
    for (let query of ['banana', 'xyzzy', 'elephant', 'qwerty', 'zebra', 'pizza', 'bto', 'grd']) {
        expect(search(query)).toEqual([])
    }

    let vocabulary = ['button', 'grid', 'container', 'text', 'field'];

    expect(suggestCorrections('grd',    vocabulary)).toBeNull(); // shorter than the minimum token length
    expect(suggestCorrections('grid',   vocabulary)).toBeNull(); // already a known word
    expect(suggestCorrections('banana', vocabulary)).toBeNull(); // nothing within one edit
    expect(suggestCorrections('gird',   vocabulary)).toEqual(['grid']);

    expect(correctQuery(['grid'],           vocabulary)).toEqual([]);
    expect(correctQuery(['gird', 'buton'],  vocabulary)).toEqual(['grid button']);
    expect(correctQuery(['neo.gird'],       vocabulary)).toEqual(['neo.grid'])
});

test('only suggests words from classes inside the reference scope', () => {
    // `Portal.view.Hamburger` is an Engine app class: it is found by its complete ID only, so its words are no
    // correction targets either
    expect(search('hamburgr')).toEqual([]);
    expect(names(search('Portal.view.Hamburger'))).toEqual(['Portal.view.Hamburger']);

    // Workspace classes stay in scope
    expect(names(search('fanyc')).slice(0, 1)).toEqual(['Demo.button.Fancy'])
});
