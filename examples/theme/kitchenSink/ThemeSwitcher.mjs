import EngineThemeSwitcher                 from '../../../src/button/ThemeSwitcher.mjs';
import {declaredScheme, reapplyOnThemeMap} from '../../../src/util/Theme.mjs';

/**
 * @summary The Engine's theme switcher, labelling each registered theme with the scheme it declares.
 *
 * A theme whose name hides its scheme, such as Cyberpunk, reads "Cyberpunk (dark)". The scheme is known once the
 * theme map reaches the App worker, so the menu is rebuilt then.
 *
 * @class Neo.examples.theme.kitchenSink.ThemeSwitcher
 * @extends Neo.button.ThemeSwitcher
 */
class ThemeSwitcher extends EngineThemeSwitcher {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.ThemeSwitcher'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.ThemeSwitcher'
    }

    /**
     * @summary Appends the declared scheme to a label that does not already end with it.
     * @param {String} theme
     * @returns {String}
     */
    getThemeLabel(theme) {
        let label  = super.getThemeLabel(theme),
            scheme = declaredScheme(theme);

        return scheme && !label.toLowerCase().endsWith(scheme) ? `${label} (${scheme})` : label
    }

    /**
     * @summary Rebuilds the menu once the theme map can name each theme's scheme.
     */
    onConstructed() {
        super.onConstructed();
        reapplyOnThemeMap(this, () => this.syncPresentation())
    }
}

export default Neo.setupClass(ThemeSwitcher);
