import Base from '../Base.mjs';

/**
 * @summary The register of the backend services of the Remotes API, kept in the Data worker.
 *
 * It stores each method and stream as `Service.method` with its `type` and `url`, which {@link Neo.manager.rpc.Message}
 * looks up for a call. {@link Neo.remotes.Api} sends it the loaded file.
 * @class Neo.manager.rpc.Api
 * @extends Neo.manager.Base
 * @singleton
 */
class Api extends Base {
    static config = {
        /**
         * @member {String} className='Neo.manager.rpc.Api'
         * @protected
         */
        className: 'Neo.manager.rpc.Api',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Registers each service & method combination into the collection
     * @param api
     */
    registerApi(api) {
        Object.entries(api.services).forEach(([service, serviceValue]) => {
            Object.entries(serviceValue.methods || {}).forEach(([method, methodValue]) => {
                this.register({
                    id        : `${service}.${method}`,
                    method,
                    service,
                    type      : methodValue.type || serviceValue.type || api.type || 'ajax',
                    url       : methodValue.url  || serviceValue.url  || api.url,
                    parser    : methodValue.parser,
                    normalizer: methodValue.normalizer,
                    pipeline  : methodValue.pipeline
                })
            });

            Object.entries(serviceValue.streams || {}).forEach(([stream, streamValue]) => {
                this.register({
                    id        : `${service}.${stream}`,
                    isStream  : true,
                    method    : stream,
                    service,
                    type      : streamValue.type || serviceValue.type || api.type || 'websocket',
                    url       : streamValue.url  || serviceValue.url  || api.url,
                    parser    : streamValue.parser,
                    normalizer: streamValue.normalizer,
                    pipeline  : streamValue.pipeline
                })
            })
        })
    }
}

export default Neo.setupClass(Api);
