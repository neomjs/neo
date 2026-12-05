import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary Presents the configured themes with the Engine's radio menu. The Portal controller applies a
 * choice through the same reveal, storage and example-link path as the header's scheme toggle.
 * @class Portal.view.AppearanceButton
 * @extends Neo.button.ThemeSwitcher
 */
class AppearanceButton extends ThemeSwitcher {
    static config = {
        /**
         * @member {String} className='Portal.view.AppearanceButton'
         * @protected
         */
        className: 'Portal.view.AppearanceButton',
        /**
         * @member {Boolean} showText=false
         */
        showText: false,
        /**
         * @member {Object} themeLabels
         */
        themeLabels: {
            'neo-theme-dark'           : 'Classic Dark',
            'neo-theme-light'          : 'Classic Light',
            'neo-theme-emmy-dark'      : 'Amber Thread Dark',
            'neo-theme-emmy-light'     : 'Amber Thread Light',
            'neo-theme-julia-dark'     : 'Campanile Dark',
            'neo-theme-julia-light'    : 'Campanile Light',
            'neo-theme-sophie-dark'    : 'Copper Threshold Dark',
            'neo-theme-sophie-light'   : 'Copper Threshold Light',
            'neo-theme-euclid-dark'    : 'Margin Rule Dark',
            'neo-theme-euclid-light'   : 'Margin Rule Light',
            'neo-theme-maryam-dark'    : 'Floor Sheet Dark',
            'neo-theme-maryam-light'   : 'Floor Sheet Light',
            'neo-theme-clio-dark'      : 'In Order Dark',
            'neo-theme-clio-light'     : 'In Order Light',
            'neo-theme-mnemosyne-dark' : 'Kept Knot Dark',
            'neo-theme-mnemosyne-light': 'Kept Knot Light',
            'neo-theme-grace-dark'     : 'Moth Light Dark',
            'neo-theme-grace-light'    : 'Moth Light',
            'neo-theme-vega-dark'      : 'Seam and Sprig Dark',
            'neo-theme-vega-light'     : 'Seam and Sprig Light',
            'neo-theme-ada-dark'       : 'Two Pans Dark',
            'neo-theme-ada-light'      : 'Two Pans Light'
        }
    }

    /**
     * @summary Routes a menu choice through the same persisted appearance change as the scheme button.
     * @param {String} theme
     * @param {Object|null} [data]
     * @returns {Promise<void>}
     * @protected
     */
    selectTheme(theme, data) {
        return this.up('viewport').getController().onSwitchTheme(data, theme)
    }
}

export default Neo.setupClass(AppearanceButton);
