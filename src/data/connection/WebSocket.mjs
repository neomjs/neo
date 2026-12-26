import Base                from './Base.mjs';
import {createInterceptor} from '../../util/Function.mjs';

/**
 * @summary A data connection over a WebSocket, which reconnects after a drop and matches replies to their requests.
 *
 * The server goes into `serverAddress`. It has no `read()`: `promiseMessage()` resolves with a reply, and unasked data
 * arrives as a `push` event. {@link Neo.manager.rpc.Message} opens one per URL, and `reconnectFailed` fires when the
 * retries end.
 * @class Neo.data.connection.WebSocket
 * @extends Neo.data.connection.Base
 */
class Socket extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.connection.WebSocket'
         * @protected
         */
        className: 'Neo.data.connection.WebSocket',
        /**
         * @member {String} ntype='socket-connection'
         * @protected
         */
        ntype: 'socket-connection',
        /**
         * @member {Function} backoffStrategy=attempt=>Math.min(1000*Math.pow(2,attempt-1),30000)
         */
        backoffStrategy: attempt => Math.min(1000 * Math.pow(2, attempt - 1), 30000),
        /**
         * True also retries a clean code-1000 close. Other closures retry regardless of this setting.
         * @member {Boolean} reconnectOnCleanClose=false
         */
        reconnectOnCleanClose: false,
        /**
         * @member {WebSocket|null} socket_=null
         * @protected
         * @reactive
         */
        socket_: null
    }

    /**
     * @member {String|null} channel=null
     */
    channel = null
    /**
     * @member {Number} maxReconnectAttempts=5
     */
    maxReconnectAttempts = 5
    /**
     * @member {Object} messageCallbacks={}
     * @protected
     */
    messageCallbacks = {}
    /**
     * @member {Number} messageId=1
     * @protected
     */
    messageId = 1
    /**
     * @member {Number} reconnectAttempts=0
     * @protected
     */
    reconnectAttempts = 0
    /**
     * @member {String|null} serverAddress=null
     */
    serverAddress = null
    /**
     * @member {Object} streamCallbacks={}
     * @protected
     */
    streamCallbacks = {}

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.createSocket()
    }

    /**
     * @param {Function} callback
     * @param {Object} scope
     */
    async attemptReconnect(callback, scope) {
        let me = this;

        me.reconnectAttempts++;

        if (me.reconnectAttempts < me.maxReconnectAttempts) {
            let delay = me.backoffStrategy(me.reconnectAttempts);

            me.fire('reconnecting', {
                attempt    : me.reconnectAttempts,
                maxAttempts: me.maxReconnectAttempts,
                delay
            });

            console.log(`WebSocket reconnect attempt ${me.reconnectAttempts}/${me.maxReconnectAttempts} in ${delay}ms`);

            await me.timeout(delay);

            if (!me.isDestroyed) {
                me.createSocket();

                callback && me.on('open', {
                    fn   : callback,
                    once : true,
                    scope: scope || me
                })
            }
        } else {
            let failure = {handled: false};

            // An owner that reports the failure its own way marks it handled; otherwise it is an error
            me.fire('reconnectFailed', failure);
            failure.handled || console.error('Max reconnection attempts reached')
        }
    }

    /**
     * Intercepts the WebSocket send calls
     * @param {Object} data
     * @returns {String}
     */
    beforeSend(data) {
        let me        = this,
            {channel} = me;

        return JSON.stringify(channel ? {channel, data} : data)
    }

    /**
     * Triggered before the socket config gets changed.
     * @param {WebSocket|null} value
     * @param {WebSocket|null} oldValue
     * @returns {WebSocket|null}
     * @protected
     */
    beforeSetSocket(value, oldValue) {
        if (value) {
            let me = this;

            Object.assign(value, {
                onclose  : me.onClose  .bind(me),
                onerror  : me.onError  .bind(me),
                onmessage: me.onMessage.bind(me),
                onopen   : me.onOpen   .bind(me)
            });

            createInterceptor(value, 'send', me.beforeSend, me)
        }

        return value
    }

    /**
     * @summary Closes the connection with a normal status unless the caller supplies another code.
     * @param {Number} [code=1000]
     * @param {String} [reason]
     */
    close(code = 1000, reason) {
        this.socket.close(code, reason)
    }

    /**
     *
     */
    createSocket() {
        this.socket = new WebSocket(this.serverAddress)
    }

    /**
     *
     */
    destroy(...args) {
        this.close();
        super.destroy(...args)
    }

    /**
     * @summary Publishes the native close fields and applies this connection's retry policy.
     * @param {CloseEvent} event The Websocket generated CloseEvent
     * @param {Number}     event.code The WebSocket connection close code provided by the server
     *
     *        Code        Name                  Description
     *        0-999                             Reserved and not used.
     *        1000        CLOSE_NORMAL          Normal closure; the connection successfully completed whatever purpose for which it was created.
     *        1001        CLOSE_GOING_AWAY      The endpoint is going away, either because of a server failure or because the browser is navigating away from the page that opened the connection.
     *        1002        CLOSE_PROTOCOL_ERROR  The endpoint is terminating the connection due to a protocol error.
     *        1003        CLOSE_UNSUPPORTED     The connection is being terminated because the endpoint received data of a type it cannot accept (for example, a text-only endpoint received binary data).
     *        1004        CLOSE_TOO_LARGE       The endpoint is terminating the connection because a data frame was received that is too large.
     *        1005        CLOSE_NO_STATUS       Reserved.  Indicates that no status code was provided even though one was expected.
     *        1006        CLOSE_ABNORMAL        Reserved. Used to indicate that a connection was closed abnormally (that is, with no close frame being sent) when a status code is expected.
     *        1007-1999                         Reserved for future use by the WebSocket standard.
     *        2000-2999                         Reserved for use by WebSocket extensions.
     *        3000-3999                         Available for use by libraries and frameworks. May not be used by applications.
     *        4000-4999                         Available for use by applications.
     *
     * @param {String}     event.reason The reason the server closed the connection.
     * @param {Boolean}    event.wasClean Whether the connection was cleanly closed.
     */
    onClose(event) {
        let {code, reason, wasClean} = event;

        this.fire('close', {event, reason, wasClean});

        if (this.reconnectOnCleanClose || !wasClean || code !== 1000) {
            this.attemptReconnect()
        }
    }

    /**
     *
     */
    onError(error) {
        this.fire('error', {error})
    }

    /**
     * @param {MessageEvent} event
     */
    onMessage(event) {
        let me   = this,
            data = JSON.parse(event.data);

        me.fire('message', {data});

        if (data.mId && me.messageCallbacks[data.mId]) {
            me.messageCallbacks[data.mId].resolve(data.data);
            delete me.messageCallbacks[data.mId]
        } else if (data.method && me.streamCallbacks[data.method]) {
            me.streamCallbacks[data.method](data.data || data)
        } else if (data.stream && me.streamCallbacks[data.stream]) {
            me.streamCallbacks[data.stream](data.data || data)
        } else {
            // Unsolicited Push Data (Progressive Hydration). Alone, the data would get the sender's id as its `source`
            me.fire('push', data.data || data, me.id)
        }
    }

    /**
     *
     */
    onOpen() {
        this.reconnectAttempts = 0;
        this.fire('open', {scope: this})
    }

    /**
     * @param {Object} data
     * @returns {Promise<any>}
     */
    promiseMessage(data) {
        let me = this;

        return new Promise((resolve, reject) => {
            me.messageCallbacks[me.messageId] = {reject, resolve};

            me.sendMessage({data, mId: me.messageId});
            me.messageId++
        })
    }

    /**
     * @param {Object} data
     * @param {Function} callback
     */
    registerStream(data, callback) {
        let me       = this,
            streamId = data.method; // Based on remotes-api.json, the key is the method name

        me.streamCallbacks[streamId] = callback;
        me.sendMessage(data)
    }

    /**
     * @param {Object} data
     */
    unregisterStream(data) {
        let streamId = data.method;
        delete this.streamCallbacks[streamId]
    }

    /**
     * @param {Object} data
     */
    sendMessage(data) {
        let me       = this,
            {socket} = me,
            d        = data;

        // CONNECTING  0   The connection is not yet open.
        // OPEN        1   The connection is open and ready to communicate.
        // CLOSING     2   The connection is in the process of closing.
        // CLOSED      3   The connection is closed or couldn't be opened.

        // If socket is not yet ready let's defer to open then resend
        switch (socket.readyState) {
            case WebSocket.CLOSED:
            case WebSocket.CLOSING:
                me.attemptReconnect(() => {
                    me.sendMessage(d);
                });
                break;
            case WebSocket.CONNECTING:
                me.on('open', () => {
                    me.sendMessage(d)
                }, me, {once: true});
                break;
            case WebSocket.OPEN:
                socket.send(data);
                break;
        }
    }
}

/**
 * Fires before a delayed reconnect attempt creates a new socket.
 * @event reconnecting
 * @param {Object} data
 * @param {Number} data.attempt     The current attempt number
 * @param {Number} data.maxAttempts The configured attempt limit
 * @param {Number} data.delay       The wait before this attempt, in milliseconds
 */

/**
 * Fires when the reconnect attempt limit is reached. A listener can set `handled` to true to suppress the default error log.
 * @event reconnectFailed
 * @param {Object}  data
 * @param {Boolean} data.handled Initially false; set to true when the listener handles the failure
 */

/**
 * Fires when the native WebSocket closes, before the connection applies its retry policy.
 * @event close
 * @param {Object}     data
 * @param {CloseEvent} data.event   The native close event
 * @param {String}     data.reason  The close reason
 * @param {Boolean}    data.wasClean Whether the connection closed cleanly
 */

/**
 * Fires when the native WebSocket reports an error.
 * @event error
 * @param {Object} data
 * @param {Event}  data.error The native WebSocket error event
 */

/**
 * Fires for every incoming WebSocket message after its JSON payload is parsed, before request or stream dispatch.
 * @event message
 * @param {Object} data
 * @param {*}      data.data The parsed JSON message
 */

/**
 * Fires when the native WebSocket opens and resets the reconnect attempt count.
 * @event open
 * @param {Object}                      data
 * @param {Neo.data.connection.WebSocket} data.scope This connection
 */

/**
 * Fires when the server sends data which answers no request and belongs to no stream.
 * @event push
 * @param {*} data The `data` of the message, or else the whole message, as the server sent it
 * @param {String} sourceId The id of the connection
 */

export default Neo.setupClass(Socket);
