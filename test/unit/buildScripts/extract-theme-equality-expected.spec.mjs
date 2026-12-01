import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {extractExpected} from '../../../buildScripts/ci/extract-theme-equality-expected.mjs';

describe('extract-theme-equality-expected', () => {
    it('returns an empty array when the body has no fence', () => {
        assert.deepEqual(extractExpected('Just a description.\n\nResolves #22931'), []);
        assert.deepEqual(extractExpected(''), []);
        assert.deepEqual(extractExpected(null), []);
    });

    it('parses the fenced JSON array', () => {
        const body = [
            'Please compare themes.',
            '',
            '```theme-equality-expected',
            '[',
            '  {"component": "button", "property": "background-color", "reason": "new brand color"}',
            ']',
            '```',
            '',
            'Thanks.'
        ].join('\n');
        assert.deepEqual(extractExpected(body), [
            {component: 'button', property: 'background-color', reason: 'new brand color'}
        ]);
    });

    it('does not treat a differently named fence as a declaration', () => {
        const body = '```json\n[{"component":"button"}]\n```\n';
        assert.deepEqual(extractExpected(body), []);
    });

    it('rejects a fence that is not a JSON array', () => {
        const body = '```theme-equality-expected\n{"component":"button"}\n```\n';
        assert.throws(() => extractExpected(body), /JSON array/);
    });

    it('rejects invalid JSON in the fence', () => {
        const body = '```theme-equality-expected\n[not-json]\n```\n';
        assert.throws(() => extractExpected(body), /not valid JSON/);
    });

    it('ignores a theme-equality-expected fence nested in a fenced Markdown example', () => {
        const body = [
            'How to declare expected differences:',
            '',
            '````markdown',
            'Put this in the pull request body:',
            '',
            '```theme-equality-expected',
            '[{"component":"button","property":"color"}]',
            '```',
            '````',
            '',
            'No actual declaration is present.'
        ].join('\n');

        assert.deepEqual(extractExpected(body), []);
    });

    it('still reads a standalone declaration when an example fence is also present', () => {
        const body = [
            '````markdown',
            '```theme-equality-expected',
            '[{"component":"button","property":"color"}]',
            '```',
            '````',
            '',
            '```theme-equality-expected',
            '[{"component":"tab","property":"background-color"}]',
            '```'
        ].join('\n');

        assert.deepEqual(extractExpected(body), [
            {component: 'tab', property: 'background-color'}
        ]);
    });

    it('ignores a theme-equality-expected fence nested under a Markdown list item', () => {
        const body = [
            'How to declare expected differences:',
            '',
            '1. Put a fence in the pull request body:',
            '',
            '   ```theme-equality-expected',
            '   [{"component":"button","property":"color"}]',
            '   ```',
            '',
            'No actual declaration is present.'
        ].join('\n');

        assert.deepEqual(extractExpected(body), []);
    });

    it('still reads a standalone declaration after a list-item example', () => {
        const body = [
            '1. Example only:',
            '',
            '   ```theme-equality-expected',
            '   [{"component":"button","property":"color"}]',
            '   ```',
            '',
            '```theme-equality-expected',
            '[{"component":"tab","property":"background-color"}]',
            '```'
        ].join('\n');

        assert.deepEqual(extractExpected(body), [
            {component: 'tab', property: 'background-color'}
        ]);
    });
});
