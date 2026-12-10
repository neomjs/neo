import TextField     from '../../../../../src/form/field/Text.mjs';
import ThemeSwitcher from '../../../../../src/button/ThemeSwitcher.mjs';
import Toolbar       from '../../../../../src/toolbar/Base.mjs';
import Viewport      from '../../../../../src/container/Viewport.mjs';

// Registers `Neo.toast()`, which a spec opens a toast through
import '../../../../../src/component/Toast.mjs';

/**
 * @summary Mounts a switcher beside another toolbar button, without loading an external icon font, and a note field
 * whose typed text a theme switch must keep.
 */
export const onStart = () => {
    const {themes, url} = Neo.config,
          params        = new URLSearchParams(url.search),
          bootTheme     = params.get('theme'),
          twoThemes     = params.get('mode') === 'two';

    return Neo.app({
        mainView: {
            id    : 'theme-switcher-test-viewport',
            layout: {ntype: 'vbox', align: 'stretch'},
            ...(params.get('mode') === 'localized' ? {localeProvider: {locale: 'en'}} : {}),
            module: Viewport,
            theme : themes.includes(bootTheme) ? bootTheme : null,
            items : [{
                flex  : 'none',
                id    : 'theme-switcher-test-toolbar',
                module: Toolbar,
                items : [{text: 'Run example'}, '->', {
                    module: ThemeSwitcher,
                    id    : 'theme-switcher-test-button',
                    ...(twoThemes ? {themes: themes.slice(0, 2)} : {})
                }]
            }, {
                module   : TextField,
                flex     : 'none',
                id       : 'theme-switcher-test-note',
                labelText: 'Note'
            }]
        },
        name: 'Test.Playwright.ThemeSwitcher'
    })
};
