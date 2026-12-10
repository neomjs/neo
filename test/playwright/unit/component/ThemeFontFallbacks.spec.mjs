import {test, expect} from '@playwright/test';
import {readFileSync}  from 'node:fs';

test('theme Neo font roles include generic fallbacks', () => {
    const css = readFileSync(new URL('../../../../resources/css/theme-neo/Global.css', import.meta.url), 'utf8');

    expect(css).toMatch(/--neo-font-family-mono\s*:\s*'Source Code Pro',\s*monospace\s*;/);
    expect(css).toMatch(/--neo-font-family-sans\s*:\s*'Source Sans 3',\s*sans-serif\s*;/);
});
