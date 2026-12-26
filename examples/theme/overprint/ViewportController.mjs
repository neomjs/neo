import Component from '../../../src/controller/Component.mjs';
import {inks}    from './Sleeve.mjs';

/**
 * @summary Edits a record sleeve and downloads the vector artwork shown on the press.
 *
 * @class Neo.examples.theme.overprint.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends Component {
    /**
     * @member {Object} initialEdition
     * @static
     */
    static initialEdition = {
        artist: 'Marlow Bay', ink: 'tide', flatProof: false, offset: 4, scene: 'waves', screen: true, title: 'Blue Hour', view: 'sleeve'
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.overprint.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.overprint.ViewportController'
    }

    /**
     * @summary Send the same XML used by the preview to the window that owns the press.
     * @returns {Promise<void>}
     */
    async exportPrint() {
        let me         = this,
            {windowId} = me.component,
            label      = me.getState('view') === 'vinyl',
            content    = me.getState(label ? 'label' : 'svg');

        try {
            let addon = await Neo.currentWorker.getAddon('FileDownload', windowId);

            if (!me.isDestroyed) {
                await addon.saveText({content, fileName: label ? 'overprint-label.svg' : 'overprint-sleeve.svg', mimeType: 'image/svg+xml', windowId})
            }
        } catch (error) {
            if (!me.isDestroyed) {
                Neo.toast({appName: me.component.appName, msg: 'Could not save this print.', windowId});
                console.error('Sleeve export failed', error)
            }
        }
    }

    /**
     * @summary Restore the first edition without resetting either theme.
     */
    resetPress() {
        this.setState({...this.constructor.initialEdition})
    }

    /**
     * @summary Keep the type and pull a different design and ink pair.
     */
    shuffle() {
        let me     = this,
            choose = (values, current) => {
                let rest = values.filter(item => item !== current);
                return rest[Math.floor(Math.random() * rest.length)]
            };

        me.setState({
            ink   : choose(inks.map(entry => entry.id), me.getState('ink')),
            offset: Math.floor(Math.random() * 19),
            scene : choose(['waves', 'orbit', 'peaks'], me.getState('scene')),
            screen: !me.getState('screen'),
            view  : 'sleeve'
        })
    }

    /**
     * @summary Lay the selected print flat at the largest size the preview can hold.
     */
    toggleInspect() {
        this.setState('flatProof', !this.getState('flatProof'))
    }

    /**
     * @summary Store only the ink ID, never a picker record, alongside the other scalar controls.
     * @param {Object} data Change event from a named press control.
     */
    updateEdition({component, value}) {
        let key = component.reference;

        if (key === 'ink') {
            if (value) {
                this.setState(key, component.getSubmitValue())
            }
        } else {
            this.setState(key, key === 'screen' ? component.checked : value ?? '')
        }
    }
}

export default Neo.setupClass(ViewportController);
