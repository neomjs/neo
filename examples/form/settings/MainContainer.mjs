import Button        from '../../../src/button/Base.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';
import Range         from '../../../src/form/field/Range.mjs';
import SwitchField   from '../../../src/form/field/Switch.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import Toolbar       from '../../../src/toolbar/Base.mjs';
import '../../../src/component/Toast.mjs';

const DEFAULT_SETTINGS = {autoplay: true, captions: false, volume: 60, speed: 100, quality: 'auto'};

/**
 * @summary A phone-sized Settings screen with shared state for switches, ranges and a segmented choice.
 * Saving records the current values for this session. The menu restores that saved snapshot.
 * @class Neo.examples.form.settings.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /** @member {String} className='Neo.examples.form.settings.MainContainer' */
        className: 'Neo.examples.form.settings.MainContainer',
        /**
         * @member {String[]} cls=['neo-phone-settings']
         */
        cls: ['neo-phone-settings'],
        /** @member {Object[]} items */
        items: [{
            module: Container,
            cls   : ['neo-phone-settings-panel'],
            flex  : 'none',
            layout: {ntype: 'vbox', align: 'stretch'},
            items : [{
                module: Toolbar,
                cls   : ['neo-phone-settings-toolbar'],
                flex  : 'none',
                items : [{
                    module: Component,
                    flex  : 1,
                    tag   : 'h1',
                    text  : 'Playback settings'
                }, {
                    module: ThemeSwitcher,
                    ui    : 'secondary'
                }, {
                    module: Button,
                    text  : 'More',
                    menu  : {
                        cls  : ['neo-phone-settings-menu'],
                        items: [{text: 'Revert changes', handler: 'up.onRevertSettings'}]
                    }
                }]
            }, {
                module: Container,
                cls   : ['neo-phone-settings-section'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module: Component,
                    tag   : 'h2',
                    text  : 'Video'
                }, {
                    module   : SwitchField,
                    bind     : {checked: 'settings.autoplay'},
                    hideLabel: true,
                    listeners: {change: 'up.onSwitchChange'},
                    reference: 'autoplay',
                    valueLabel: 'Autoplay'
                }, {
                    module   : SwitchField,
                    bind     : {checked: 'settings.captions'},
                    hideLabel: true,
                    listeners: {change: 'up.onSwitchChange'},
                    reference: 'captions',
                    valueLabel: 'Captions'
                }, {
                    module: Component,
                    tag   : 'p',
                    text  : 'Video quality'
                }, {
                    module   : Segmented,
                    ariaLabel: 'Video quality',
                    bind     : {value: 'settings.quality'},
                    choices  : [{text: 'Auto', value: 'auto'}, {text: '720p', value: '720p'}, {text: '1080p', value: '1080p'}],
                    listeners: {change: 'up.onSettingChange'},
                    reference: 'quality'
                }]
            }, {
                module: Container,
                cls   : ['neo-phone-settings-section'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module: Component,
                    tag   : 'h2',
                    text  : 'Audio'
                }, {
                    module           : Range,
                    bind             : {value: 'settings.volume'},
                    labelPosition    : 'top',
                    labelText        : 'Volume',
                    listeners        : {change: 'up.onSettingChange'},
                    maxValue         : 100,
                    minValue         : 0,
                    reference        : 'volume',
                    showResultInLabel: true,
                    stepSize         : 5
                }, {
                    module           : Range,
                    bind             : {value: 'settings.speed'},
                    labelPosition    : 'top',
                    labelText        : 'Playback speed (%)',
                    listeners        : {change: 'up.onSettingChange'},
                    maxValue         : 200,
                    minValue         : 50,
                    reference        : 'speed',
                    showResultInLabel: true,
                    stepSize         : 25
                }]
            }, {
                module : Button,
                cls    : ['neo-phone-settings-save'],
                flex   : 'none',
                handler: 'up.onSaveSettings',
                text   : 'Save settings',
                ui     : 'primary'
            }]
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'center'}
         */
        layout: {ntype: 'vbox', align: 'center'},
        /** @member {Object} stateProvider */
        stateProvider: {
            module: StateProvider,
            data  : {
                settings: {...DEFAULT_SETTINGS},
                saved   : {...DEFAULT_SETTINGS}
            }
        }
    }

    /**
     * @summary Stores a switch's checked value as a boolean.
     * @param {Object} data
     */
    onSwitchChange({component}) {
        this.getStateProvider().setData('settings.' + component.reference, component.checked)
    }

    /**
     * @summary Records the latest range value or selected quality.
     * @param {Object} data
     */
    onSettingChange({component, value}) {
        this.getStateProvider().setData('settings.' + component.reference, value)
    }

    /** @summary Restores the saved snapshot in the editable settings. */
    onRevertSettings() {
        let provider = this.getStateProvider();

        provider.setData('settings', {...provider.getData('saved')})
    }

    /** @summary Saves a session snapshot and confirms it through the existing Toast manager. */
    onSaveSettings() {
        let me = this,
            provider = me.getStateProvider();

        provider.setData('saved', {...provider.getData('settings')});
        Neo.toast({appName: me.appName, msg: 'Settings saved', theme: me.getTheme(), windowId: me.windowId})
    }
}

export default Neo.setupClass(MainContainer);
