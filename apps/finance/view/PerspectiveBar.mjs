import Label       from '../../../src/component/Label.mjs';
import Persistence from '../../../src/dashboard/dock/model/Persistence.mjs';
import Toolbar     from '../../../src/toolbar/Base.mjs';

/**
 * @summary Selects a declared trading perspective or saves and recalls a personal desk arrangement.
 * @class Finance.view.PerspectiveBar
 * @extends Neo.toolbar.Base
 */
class PerspectiveBar extends Toolbar {
    static config = {
        /** @member {String} className='Finance.view.PerspectiveBar' */
        className: 'Finance.view.PerspectiveBar',
        /** @member {String[]} cls */
        cls      : ['finance-perspectives'],
        /** @member {String} flex='none' */
        flex     : 'none',
        /** @member {Finance.view.Workspace|null} workspace The desk owning these layout controls. */
        workspace: null
    }

    /**
     * @summary Creates the perspective controls against the workspace's committed selection.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        let me        = this,
            {compact} = me.workspace;

        me.add([{
            module: Label, cls: ['finance-perspective-label'], text: 'Perspective'
        }, ...Object.entries({overview: 'Market overview', research: 'Instrument research'}).map(([name, text]) => ({
            bind   : {pressed: data => data.dock.perspective.active === name},
            handler: async () => {
                me.showFeedback('');
                let result = await me.workspace.perspectiveSelection.restore(name);
                if (result.errors.length) me.showFeedback(result.errors[0])
            },
            ariaLabel: text, text: compact ? (name === 'overview' ? 'Overview' : 'Research') : text
        })), ...(!compact && me.workspace.canOpenTearOutVessel ? [{
            handler: () => me.openChartWindow(), iconCls: 'far fa-window-restore', text: 'Open chart window'
        }] : []), {
            ariaLabel: 'Save layout', cls: ['finance-save'], handler: () => me.saveLayout(), iconCls: 'far fa-save',
            text     : compact ? 'Save' : 'Save layout'
        }, {
            ariaLabel: 'My layout', handler: () => me.restoreLayout(), iconCls: 'fa fa-history',
            text     : compact ? 'Recall' : 'My layout'
        }, {
            module: Label, reference: 'feedback', cls: ['finance-layout-feedback'], ariaLive: 'polite'
        }])
    }

    /**
     * @summary Opens the instrument using the dock's standard action, or focuses its existing native window.
     * @returns {Promise<void>}
     */
    async openChartWindow() {
        let me   = this,
            desk = me.workspace,
            pane = Neo.get(desk.getPaneDeclaration('instrument').id),
            key  = desk.nativeWindows?.keyOf(desk.id, 'instrument');

        if (pane && pane.windowId !== desk.windowId && key) {
            await Neo.Main.windowFocus({windowId: desk.windowId, windowName: desk.tearOutWindowName('instrument', key)});
            return
        }

        let result = await desk.getPlugin('dock-header-actions').popOutDockItem({itemId: 'instrument', pane});
        if (result.errors.length) me.showFeedback('Chart stayed in the desk. Open its tab and allow pop-ups to detach it.')
    }

    /**
     * @summary Reads and validates the saved dock document before adopting it into the current market.
     * @returns {Promise<void>}
     */
    async restoreLayout() {
        let me = this;

        try {
            let {value} = await Neo.main.addon.LocalStorage.readLocalStorageItem({key: me.storageKey, windowId: me.windowId});

            if (me.isDestroyed) return;
            if (!value) return me.showFeedback('Save a layout first.');

            let layout   = JSON.parse(value),
                restored = Persistence.restoreSavedLayout(layout),
                ids      = Object.keys(restored.document?.items || {});

            if (restored.errors.length || layout.layoutId !== 'personal' ||
                !me.workspace.declaredPerspectives().includes(layout.metadata?.declaredPerspective) ||
                ids.length !== Object.keys(me.workspace.panes).length ||
                ids.some(id => !Object.hasOwn(me.workspace.panes, id))) {
                return me.showFeedback('This saved layout is unavailable.')
            }

            await me.workspace.onDockZoneDocumentChange({descriptor: {declaredPerspective: layout.metadata.declaredPerspective}, document: restored.document});
            me.showFeedback('Layout restored')
        } catch (error) {
            me.showFeedback('Could not restore this layout.')
        }
    }

    /**
     * @summary Captures a validated layout, including the home positions of panes open in other windows.
     * @returns {Promise<void>}
     */
    async saveLayout() {
        let me        = this,
            workspace = me.workspace;

        await workspace.perspectiveSelection.pending;
        if (me.isDestroyed) return;

        let {errors, layout} = Persistence.capturePerspective(workspace.getPerspectiveDocument(), {
            layoutId: 'personal', title: 'My layout', metadata: workspace.perspectiveProvenance()
        });

        if (errors.length) return me.showFeedback('Could not capture this layout.');

        try {
            await Neo.main.addon.LocalStorage.updateLocalStorageItem({
                key: me.storageKey, value: JSON.stringify(layout), windowId: me.windowId
            });
            me.showFeedback('Layout saved')
        } catch (error) {
            me.showFeedback('Could not save this layout.')
        }
    }

    /**
     * @summary Reports the result of a deliberate layout action.
     * @param {String} text
     */
    showFeedback(text) {
        if (!this.isDestroyed) this.getReference('feedback').text = text
    }

    /**
     * @summary Keeps compact and desktop snapshots separately so a phone starts in a usable arrangement.
     * @returns {String}
     */
    get storageKey() {
        return 'neo.finance.layout.' + (this.workspace.enableDockTearOutLifecycle ? 'desktop' : 'compact')
    }
}

export default Neo.setupClass(PerspectiveBar);
