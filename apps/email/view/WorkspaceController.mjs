import ComposeDialog from './ComposeDialog.mjs';
import Controller    from '../../../src/controller/Component.mjs';

/**
 * @summary Connects user actions to the inbox, retained reader and one live draft.
 * @class Email.view.WorkspaceController
 * @extends Neo.controller.Component
 */
class WorkspaceController extends Controller {
    static config = {
        /** @member {String} className='Email.view.WorkspaceController' */
        className: 'Email.view.WorkspaceController'
    }

    /** @member {Set<String>} #opening */
    #opening = new Set()

    /**
     * @summary Captures stable references before hosts leave the source component tree.
     */
    onComponentConstructed() {
        let me      = this,
              inbox = me.getReference('inbox');

        ['detail', 'detailPopout', 'reader', 'inbox', 'composeButton'].forEach(name => me.getReference(name));
        me.getReference('composeButton').handler = me.onCompose.bind(me);
        me.getReference('detailPopout').handler  = me.onDetailPopout.bind(me);
        inbox.view.selectionModel.on({selectionChange: me.onSelectionChange, scope: me});

        if (!inbox.store.getCount()) {
            inbox.store.on({load: me.selectInitialEmail, scope: me})
        }

        me.selectInitialEmail()
    }

    /**
     * @summary Populates the retained detail reader with the first inbox message when no message is selected yet.
     */
    selectInitialEmail() {
        let me       = this,
              detail = me.getReference('detail');

        if (me.isDestroyed || detail?.stateProvider.getData('email')) {
            return
        }

        let inbox      = me.getReference('inbox'),
              view     = inbox?.view,
              first    = inbox?.store?.getAt(0),
              recordId = first && view?.getRecordId(first);

        if (recordId != null) {
            view.selectionModel.selectRow(recordId);
            view.selectionModel.fireRowSelectionChange()
        }
    }

    /**
     * @summary Shows the existing draft or focuses its popup without navigating it again.
     * @returns {Promise<void>}
     */
    async onCompose() {
        let me = this;

        if (me.isDestroyed || me.#opening.has('compose') || me.#opening.has('showCompose')) {
            return
        }

        if (me.component.detachedItems.has('compose')) {
            await Neo.Main.windowFocus({windowName: 'compose', windowId: me.component.windowId});
            return
        }

        me.#opening.add('showCompose');

        try {
            let compose = me.getReference('compose');

            if (!compose) {
                compose = me.component.add({module: ComposeDialog});
                me.getReference('compose');
                me.getReference('draft');
                compose.on({headerAction: me.onComposeAction, scope: me});
                await me.component.promiseUpdate()
            } else if (!compose.mounted) {
                compose.hidden = false;
                await compose.mountedPromise
            }
        } finally {
            me.#opening.delete('showCompose')
        }
    }

    /**
     * @summary Leaves maximize/hide to Dialog and handles only the app's pop-out action.
     * @param {Object} data
     * @param {String} data.action
     */
    onComposeAction({action}) {
        if (action === 'popout') {
            this.openInWindow('compose')
        }
    }

    /**
     * @summary Opens the retained detail view in a dedicated popup window.
     */
    onDetailPopout() {
        this.openInWindow('detail')
    }

    /**
     * @summary Updates the provider travelling with the reader, including while detached.
     * @param {Object} data
     * @param {Email.model.Email[]} data.records
     */
    onSelectionChange({records}) {
        this.getReference('detail').stateProvider.setData('email', records[0] || null)
    }

    /**
     * @summary Admits one popup per host. Reopening a detached named popup would reload its draft.
     * @param {String} name The detail or compose reference.
     * @returns {Promise<Boolean>} Whether this activation admitted a new popup.
     */
    async openInWindow(name) {
        let me        = this;
        let dashboard = me.component;
        let widget    = me.getReference(name);
        let opening   = me.#opening;

        if (me.isDestroyed || dashboard.isDestroyed || !widget || widget.isDestroyed ||
            opening.has(name) || dashboard.detachedItems.has(name) || widget.parent !== dashboard ||
            (name === 'detail' && !widget.stateProvider.getData('email'))) {
            return false
        }

        opening.add(name);
        me.syncWindowControls();

        try {
            let rect = await widget.getDomRect();

            if (me.isDestroyed || dashboard.isDestroyed || widget.isDestroyed ||
                widget.parent !== dashboard || dashboard.detachedItems.has(name)) {
                return false
            }

            return !!await dashboard.openWidgetInPopup(widget, rect)
        } finally {
            opening.delete(name);

            if (!me.isDestroyed) {
                me.syncWindowControls()
            }
        }
    }

    /**
     * @summary Native popup chrome closes the window; source controls cannot hide its only draft.
     */
    syncWindowControls() {
        let me      = this;
        let compose = me.getReference('compose');
        me.getReference('detailPopout').hidden = me.getReference('detail').windowId !== me.component.windowId ||
            me.component.detachedItems.has('detail') || me.#opening.has('detail');

        if (!compose) {
            return
        }

        let detached = compose.windowId !== me.component.windowId ||
            me.component.detachedItems.has('compose') || me.#opening.has('compose');
        compose.keys = detached ? {} : {Escape: 'onKeyDownEscape'};
        compose.headerToolbar.items.forEach(item => {
            if (item.action) {
                item.hidden = detached
            }
        })
    }
}

export default Neo.setupClass(WorkspaceController);
