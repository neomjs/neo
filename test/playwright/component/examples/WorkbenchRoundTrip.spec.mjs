import {expect, test} from '@playwright/test';
import fs             from 'node:fs';
import path           from 'node:path';

/**
 * @summary NEO_JSON_MEASURE=1 npm run test-components -- WorkbenchRoundTrip
 * compares the original cohort at 688c26a81f and the live WorkbenchComponents.spec.mjs census.
 * Keep the original paths even in a shallow checkout. A missing example must stay visible.
 */
const original = `
    button/base button/effect button/split component/canvas component/carousel component/chip component/circle
    component/clock component/dateSelector component/magicmovetext component/mwc/button component/mwc/textField
    component/process component/process/realWorldExample component/progress component/splitter
    component/statusbadge component/timer component/wrapper/monacoEditor container/accordion
    date/selectorContainer fieldWithPrefix form/field/checkbox form/field/chip form/field/color
    form/field/combobox form/field/country form/field/currency form/field/date form/field/display
    form/field/email form/field/fileupload form/field/iban form/field/number form/field/password
    form/field/phone form/field/picker form/field/radio form/field/range form/field/search form/field/select
    form/field/switch form/field/text form/field/textarea form/field/time form/field/trigger/copyToClipboard
    form/field/url form/field/zipcode form/fieldset functional/button/base functional/defineComponent
    functional/hostComponent functional/nestedComponents functional/nestedTemplateComponent
    functional/templateComponent grid/cellEditing grid/container grid/valueBanding layout/card layout/cube
    layout/form list/base list/buffered list/chip list/circle list/color menu/list menu/panel menu/tree popover
    sitemap tab/container table/cellEditing table/container tree treeAccordion
`.trim().split(/\s+/);

test('a workbench component travels through JSON to a fresh App Worker', async ({browser, baseURL}, testInfo) => {
    const full     = process.env.NEO_JSON_MEASURE === '1',
          examples = path.resolve(import.meta.dirname, '../../../../examples'),
          current  = fs.globSync('**/MainContainer.mjs', {cwd: examples})
              .filter(file => /^import (ConfigurationViewport|StatesViewport) /m.test(fs.readFileSync(path.join(examples, file), 'utf8')))
              .map(file => path.dirname(file).replaceAll('\\', '/')).sort(),
          keys     = full ? [...new Set([...current, ...original])] : ['button/base', 'functional/button/base'],
          results  = [];

    test.setTimeout(full ? 540000 : 60000);
    expect(new Set(original).size).toBe(76);
    expect(current).toContain('button/base');

    /**
     * @summary Only replace the workbench's factory. Its modules, inspector, StateProvider and stage still
     * come from the example. Read the actual example root, since the stage can also show sibling states.
     */
    const open = async (key, saved) => {
        const wrapped = saved !== undefined;
        const page    = await browser.newPage({baseURL, locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce',
                  viewport: {width: 1440, height: 900}}),
              prefix = '/examples/' + key + '/',
              errors = [],
              result = {errors},
              failed = Promise.withResolvers();

        page.setDefaultTimeout(4000);
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => {
            if (message.type() === 'error') errors.push(message.text());
            if (message.text() === 'workbench factory entered') result.entered = true;
            if (message.text().startsWith('workbench startup failed: ')) failed.resolve(message.text())
        });

        try {
            await page.route('**/*', async route => {
                const url = new URL(route.request().url());

                if (url.origin !== new URL(baseURL).origin) {
                    result.external = url.hostname;
                    return route.abort()
                }
                if (url.pathname === prefix + 'neo-config.json') {
                    const response = await route.fetch();

                    return route.fulfill({json: {...await response.json(), useAiClient: false, useSharedWorkers: false}})
                }
                if (wrapped && url.pathname === prefix + 'app.mjs' && !url.search) {
                    const name = 'Neo.examples.' + key.replaceAll('/', '.') + '.MainContainer';

                    return route.fulfill({contentType: 'text/javascript', body: `
                        const target = Neo.ns(${JSON.stringify(name)}, true, Neo.overwrites ??= {});
                        target.createExampleComponent = function() {
                            console.debug('workbench factory entered');
                            this.usedSnapshot = true;
                            return ${saved ? 'JSON.parse(' + JSON.stringify(saved) + ')' :
                                'this.constructor.overwrittenMethods.createExampleComponent.call(this)'}
                        };
                        const original = await import('./app.mjs?original');
                        export function onStart() {
                            try {
                                return original.onStart()
                            } catch (error) {
                                console.debug('workbench startup failed: ' + error.message);
                                throw error
                            }
                        }
                    `})
                }
                return route.continue()
            });

            await page.goto(prefix + 'index.html');
            // A thrown factory cannot mount a stage. Other worker errors still allow a picture and click.
            const failure = await Promise.race([
                page.locator('.neo-example-container').first().waitFor({state: 'visible'}),
                failed.promise
            ]);

            if (failure) throw Error(failure);

            const app = page.workers().find(worker => worker.url().includes('/worker/App'));

            const info = await app.evaluate(replay => {
                // The workbench copies the original config before Neo.create() consumes it. Count
                // authored callbacks by path, separately from any other omissions the reader reports.
                const callbacks = (value, path) => {
                    const type = Neo.typeOf(value);

                    if (typeof value === 'function' && type !== 'NeoClass') return [path];
                    return type === 'Array' || type === 'Object'
                        ? Object.entries(value).flatMap(([key, child]) => callbacks(child, path ? path + '.' + key : key))
                        : []
                };

                const view = Object.values(Neo.apps)[0].mainView,
                      root = view.exampleComponent,
                      data = {
                          id       : root.id, className: root.className, mounted: root.mounted, replay: !!view.usedSnapshot,
                          callbacks: callbacks(view.authoredConfig, '')
                      };

                if (!replay) {
                    for (const method of ['toJSON', 'toConfig']) {
                        if (typeof root[method] !== 'function') continue;
                        const missing = [];

                        try {
                            const value = method === 'toJSON' ? root.toJSON() : root.toConfig({missing});

                            data[method] = {json: JSON.stringify(value), missing}
                        } catch (error) {
                            data[method] = {error: error.message}
                        }
                    }
                }
                return data
            }, wrapped);

            if (wrapped !== info.replay) throw Error('Factory did not consume the supplied snapshot');
            Object.assign(result, info);
            const root = page.locator('.neo-example-container [id="' + info.id + '"]').first();

            await root.waitFor({state: 'visible'});
            await page.evaluate(async () => {
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            });
            result.png = await root.screenshot({animations: 'disabled'});
            result.roles = await root.ariaSnapshot();
            result.content = await root.evaluate(node => ({
                box   : [node.offsetWidth, node.offsetHeight],
                text  : node.innerText,
                fields: [...node.querySelectorAll('input, textarea, select')].map(field => [field.type, field.value, field.checked])
            }));
            if (key === 'button/base') {
                await root.click();
                result.action = await page.getByText('Item 1', {exact: true}).first()
                    .waitFor({timeout: 1200}).then(() => true, () => false)
            } else if (key === 'functional/button/base') {
                const badge   = root.locator('.neo-button-badge'),
                      initial = await badge.textContent({timeout: 1200}).catch(() => null);

                await root.click();
                result.action = initial === '0' && await expect(badge).toHaveText('1', {timeout: 1200}).then(() => true, () => false)
            }
        } catch (error) {
            result.failure = error.message.split('\n')[0]
        } finally {
            await page.close()
        }
        return result
    };

    /** @summary A screenshot alone can miss both a field's value and the loss of a click handler. */
    const differences = (a, b) => [
        ...['className', 'content', 'roles'].filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key])),
        ...(!a.png?.equals(b.png) ? ['pixels'] : [])
    ];

    for (const key of keys) {
        const source = await open(key),
              repeat = source.png && await open(key, null),
              probe  = key === 'button/base' || key === 'functional/button/base',
              stable = repeat?.png && source.mounted && repeat.mounted && !source.external && !repeat.external &&
                  !source.failure && !repeat.failure && !source.errors.length && !repeat.errors.length &&
                  (!probe || source.action && repeat.action) && !differences(source, repeat).length;

        for (const method of ['toJSON', 'toConfig']) {
            const snapshot      = source[method],
                  restored      = stable && snapshot?.json && await open(key, snapshot.json),
                  changes       = restored?.png ? differences(source, restored) : [],
                  action        = stable && probe ? restored?.action : undefined,
                  lostCallbacks = restored?.callbacks ? source.callbacks.filter(key => !restored.callbacks.includes(key)) : [],
                  missing       = snapshot?.missing ?? [],
                  reason        = source.failure || source.errors[0] || source.external || repeat?.failure || repeat?.errors[0] ||
                      repeat?.external || snapshot?.error || restored?.errors?.[0] || restored?.failure || restored?.external;

            let status;

            if (!stable) {
                status = 'unknown source'
            } else if (!snapshot) {
                status = 'unavailable'
            } else if (!snapshot.json) {
                status = 'serialization failed'
            } else if (restored.external || !(restored.entered || restored.replay)) {
                status = 'unverified replay'
            } else if (!restored.png || !restored.mounted || reason) {
                status = 'replay failed'
            } else if (changes.length || lostCallbacks.length || action === false) {
                status = 'different'
            } else if (!source.roles && !source.content.text && !source.content.fields.length) {
                status = 'no content witness'
            } else {
                status = missing.length ? 'unverified omissions' : 'matched'
            }

            const row = {key, component: source.className, method, status, changes, action, lostCallbacks, missing, reason};

            results.push(row);
            if (method === 'toJSON' || snapshot) console.log(JSON.stringify(row))
        }
    }

    if (full) {
        await testInfo.attach('workbenches.json', {body: JSON.stringify(results), contentType: 'application/json'});

        for (const cohort of [original, current]) {
            for (const method of ['toJSON', 'toConfig']) {
                const rows    = results.filter(row => row.method === method && cohort.includes(row.key)),
                      lost    = rows.filter(row => ['serialization failed', 'replay failed', 'different'].includes(row.status)).length,
                      unknown = rows.filter(row => row.status !== 'matched').length - lost,
                      limit   = Math.floor(cohort.length / 10),
                      verdict = lost > limit ? 'lost' : unknown ? 'unscored' : 'holds';

                console.log('D2', {
                    method, count: rows.length, lost, limit, unknown, verdict,
                    visual  : rows.filter(row => row.changes.length).length,
                    behavior: rows.filter(row => row.action === false || row.lostCallbacks.length).length
                });
                expect(rows.length).toBe(cohort.length);
                if (method === 'toJSON') expect(lost).toBeGreaterThan(cohort.length / 2)
            }
        }
    }

    const button = results.find(row => row.key === 'button/base' && row.method === 'toJSON');

    expect(button.action, JSON.stringify(button)).toBe(false)
});
