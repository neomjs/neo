import ComponentController from '../controller/Component.mjs';

/**
 * @summary Wires {@link Neo.chat.Container} user actions (`attach`, `detach`, `send`, `stop`, `retry`, `resolve`, suggestions) to the active {@link Neo.chat.Session} and popout lifecycle.
 *
 * Keeps all session-mutation and popout-action glue off the view class so subclasses can override any single method
 * (`attach`, `detach`, `send`, `stop`, `retry`, `resolve`, or `onSuggestionClick`) to intercept or customize one
 * connection without duplicating container markup or lifecycle wiring.
 *
 * @class Neo.chat.ContainerController
 * @extends Neo.controller.Component
 */
class ContainerController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.chat.ContainerController'
         * @protected
         */
        className: 'Neo.chat.ContainerController',
        /**
         * @member {String} ntype='chat-container-controller'
         * @protected
         */
        ntype: 'chat-container-controller'
    }

    /**
     * @summary Returns a detached conversation window back into its home {@link Neo.chat.Container}.
     * @param {Object} [data] Originating button or `EmptyState` action payload
     * @returns {Promise<Boolean>}
     */
    attach(data) {
        return this.component?.attach?.(data?.domEvent ?? data) ?? Promise.resolve(false)
    }

    /**
     * @summary Moves the {@link Neo.chat.Container} conversation into a browser window of its own.
     * @param {Object} [data] Originating toolbar button click event
     * @returns {Promise<Boolean>}
     */
    detach(data) {
        return this.component?.detach?.(data?.domEvent ?? data) ?? Promise.resolve(false)
    }

    /**
     * @summary Moves keyboard focus to the composer's message field when a transient action button hides.
     *
     * A tap on a touch device leaves focus alone so the software keyboard does not open over the answer.
     * @param {Object} [domEvent] Click event that activated the button (`detail === 0` for keyboard activation)
     * @protected
     */
    focusComposer(domEvent) {
        let field = this.component?.getComposer()?.getField?.();

        if (field && !field.disabled && !(Neo.config.hasTouchEvents && domEvent?.detail > 0)) {
            field.focus?.()
        }
    }

    /**
     * @summary Sends the prompt carried by a clicked suggestion button through {@link #send} and moves focus to the composer field.
     * @param {Object} data Button click event payload
     * @returns {Promise<{reason?: String, success: Boolean}>|{reason: String, success: Boolean}}
     */
    onSuggestionClick(data) {
        let me     = this,
            button = data?.component,
            text   = button?.suggestionText ?? button?.text ?? '',
            result = me.send({files: [], text});

        me.focusComposer(data);
        return result
    }

    /**
     * @summary Forwards an interrupt resolution or cancellation from {@link Neo.chat.part.Interrupt} to `session.resolveInterrupt()`.
     * @param {Object}                 data             Interrupt resolve event payload
     * @param {String}                 data.interruptId Identifier of the interrupt part
     * @param {*}                      [data.payload]   Optional user response payload
     * @param {'resolved'|'cancelled'} [data.status]    Resolution outcome
     * @returns {Promise<{reason?: String, success: Boolean}>|{reason: String, success: Boolean}}
     */
    resolve(data) {
        let session     = this.component?.session,
            interruptId = data?.interruptId;

        if (!session || !interruptId) {
            return {reason: !session ? 'no-session' : 'unknown', success: false}
        }

        return session.resolveInterrupt(interruptId, {
            payload: data.payload,
            status : data.status
        })
    }

    /**
     * @summary Retries either the message record that fired `retry` or the latest failed/retryable turn on the active session.
     * @param {Object} [data] Retry event payload (from {@link Neo.chat.MessageView} or {@link Neo.component.EmptyState})
     * @returns {Promise<{reason?: String, success: Boolean}>|{reason: String, success: Boolean}}
     */
    retry(data) {
        let me        = this,
            view      = me.component,
            session   = view?.session,
            messageId = data?.record?.id ?? data?.messageId ?? view?.getRetryMessageId();

        if (!session || !messageId) {
            return {reason: !session ? 'no-session' : 'unknown', success: false}
        }

        let anchorId = session.getRetryAnchorId?.(messageId);

        if (anchorId && view?.branches && session.status !== 'running' && session.status !== 'waiting') {
            view.branches.followNextChild(anchorId)
        }

        let promise = session.retry(messageId);

        view?.getList()?.scrollToEnd?.();
        // Only the failure view passes its click and hides its button. The one in a message stays.
        data?.domEvent && me.focusComposer(data.domEvent);
        return promise
    }

    /**
     * @summary Submits a composed message to `session.send()` from the active branch leaf, aborting the composer submit (keeping typed text) when no session exists or while `running`/`waiting`.
     * @param {Object}   data         Composer `send` event payload
     * @param {Boolean}  [data.abort] Set to `true` when submission is refused so the composer preserves its draft
     * @param {File[]}   [data.files] Attached files
     * @param {String}   [data.text]  Message text
     * @returns {Promise<{reason?: String, success: Boolean}>|{reason: String, success: Boolean}}
     */
    send(data) {
        let view    = this.component,
            session = view?.session;

        if (!session || session.status === 'running' || session.status === 'waiting') {
            if (data) {
                data.abort = true
            }

            return {reason: !session ? 'no-session' : session.status, success: false}
        }

        let options = {files: data?.files ?? []};

        if (view?.branches) {
            options.parentId = view.branches.activeLeafId
        }

        let promise = session.send(data?.text ?? '', options);

        view?.getList()?.scrollToEnd?.();
        return promise
    }

    /**
     * @summary Switches this container's active branch to the session's active/waiting/failed tip.
     * @param {Object} [data] Originating button or `EmptyState` action payload
     * @returns {Boolean} True when the branch view switched
     */
    showActiveBranch(data) {
        let me    = this,
            view  = me.component,
            tipId = view?.session?.activeTipId;

        if (!tipId || !view?.branches) {
            return false
        }

        let switched = Boolean(view.branches.select(tipId));

        switched && view.getList()?.scrollToEnd?.();
        data?.domEvent && me.focusComposer(data.domEvent);
        return switched
    }

    /**
     * @summary Aborts the active run on the container's {@link Neo.chat.Session}.
     */
    stop() {
        this.component?.session?.stop()
    }
}

export default Neo.setupClass(ContainerController);
