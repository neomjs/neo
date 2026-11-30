import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Range                     from '../../../src/form/field/Range.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import SwitchField               from '../../../src/form/field/Switch.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar                   from '../../../src/toolbar/Base.mjs';
import Viewport                  from '../../../src/container/Viewport.mjs';
import '../../../src/component/Toast.mjs';

/**
 * @summary A phone-sized Settings screen with shared state for switches, ranges and a segmented choice.
 * Saving records the current values for this session. The menu restores that saved snapshot.
 * @class Neo.examples.form.settings.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.form.settings.MainContainer'
         * @protected
         */
        className: 'Neo.examples.form.settings.MainContainer',
        /**
         * Configures the section that contains the volume and playback speed controls.
         * @member {Object} audioSectionConfig_
         * @reactive
         */
        audioSectionConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Container,
                cls   : ['neo-phone-settings-section'],
                layout: {ntype: 'vbox', align: 'stretch'},
                raised: true,
                items : {
                    heading: {module: Component, tag: 'h2', text: 'Audio'},
                    volume : {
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
                    },
                    speed: {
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
                    }
                }
            }
        },
        /**
         * @member {String[]} cls=['neo-phone-settings']
         */
        cls: ['neo-phone-settings'],
        /**
         * @member {Object} items
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                panel: {
                    module: Container,
                    cls   : ['neo-phone-settings-panel'],
                    flex  : 'none',
                    layout: {ntype: 'vbox', align: 'stretch'},
                    items : {
                        toolbar     : {[mergeFrom]: 'toolbarConfig'},
                        videoSection: {[mergeFrom]: 'videoSectionConfig'},
                        audioSection: {[mergeFrom]: 'audioSectionConfig'},
                        saveButton  : {[mergeFrom]: 'saveButtonConfig'}
                    }
                }
            }
        },
        /**
         * @member {Object} layout={ntype:'vbox',align:'center'}
         */
        layout: {ntype: 'vbox', align: 'center'},
        /**
         * Configures the button that saves the current settings for this session.
         * @member {Object} saveButtonConfig_
         * @reactive
         */
        saveButtonConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module : Button,
                cls    : ['neo-phone-settings-save'],
                flex   : 'none',
                handler: 'up.onSaveSettings',
                text   : 'Save settings',
                ui     : 'primary'
            }
        },
        /**
         * Holds the editable settings and their saved snapshot.
         * @member {Object} stateProvider
         */
        stateProvider: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module: StateProvider,
                data  : {
                    settings: {autoplay: true, captions: false, volume: 60, speed: 100, quality: 'auto'}
                }
            }
        },
        /**
         * Configures the heading, theme switcher and settings menu.
         * @member {Object} toolbarConfig_
         * @reactive
         */
        toolbarConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Toolbar,
                cls   : ['neo-phone-settings-toolbar'],
                flex  : 'none',
                items : {
                    heading      : {module: Component, flex: 1, tag: 'h1', text: 'Playback settings'},
                    themeSwitcher: {module: ThemeSwitcher, ui: 'secondary'},
                    more         : {
                        module: Button,
                        text  : 'More',
                        menu  : {
                            cls  : ['neo-phone-settings-menu'],
                            items: [{text: 'Revert changes', handler: 'up.onRevertSettings'}]
                        }
                    }
                }
            }
        },
        /**
         * Configures the section that contains the video switches and quality choice.
         * @member {Object} videoSectionConfig_
         * @reactive
         */
        videoSectionConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Container,
                cls   : ['neo-phone-settings-section'],
                layout: {ntype: 'vbox', align: 'stretch'},
                raised: true,
                items : {
                    heading : {module: Component, tag: 'h2', text: 'Video'},
                    autoplay: {
                        module    : SwitchField,
                        bind      : {checked: 'settings.autoplay'},
                        hideLabel : true,
                        listeners : {change: 'up.onSwitchChange'},
                        reference : 'autoplay',
                        valueLabel: 'Autoplay'
                    },
                    captions: {
                        module    : SwitchField,
                        bind      : {checked: 'settings.captions'},
                        hideLabel : true,
                        listeners : {change: 'up.onSwitchChange'},
                        reference : 'captions',
                        valueLabel: 'Captions'
                    },
                    qualityLabel: {module: Component, tag: 'p', text: 'Video quality'},
                    quality     : {
                        module   : Segmented,
                        ariaLabel: 'Video quality',
                        bind     : {value: 'settings.quality'},
                        choices  : [{text: 'Auto', value: 'auto'}, {text: '720p', value: '720p'}, {text: '1080p', value: '1080p'}],
                        listeners: {change: 'up.onSettingChange'},
                        reference: 'quality'
                    }
                }
            }
        }
    }

    /**
     * @summary Seeds the saved snapshot from the configured defaults when no saved values were supplied.
     * @param {Object|Neo.state.Provider|null} value
     * @param {Neo.state.Provider|null} oldValue
     * @returns {Neo.state.Provider|null}
     * @protected
     */
    beforeSetStateProvider(value, oldValue) {
        const provider = super.beforeSetStateProvider(value, oldValue);

        if (provider && !provider.getDataConfig('saved')) {
            provider.setDataAtSameLevel('saved', provider.getData('settings'))
        }

        return provider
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

    /**
     * @summary Restores the saved snapshot in the editable settings.
     */
    onRevertSettings() {
        let provider = this.getStateProvider();

        provider.setData('settings', {...provider.getData('saved')})
    }

    /**
     * @summary Saves a session snapshot and confirms it through the existing Toast manager.
     */
    onSaveSettings() {
        let me = this,
            provider = me.getStateProvider();

        provider.setData('saved', {...provider.getData('settings')});
        Neo.toast({appName: me.appName, msg: 'Settings saved', theme: me.getTheme(), windowId: me.windowId})
    }
}

export default Neo.setupClass(MainContainer);
