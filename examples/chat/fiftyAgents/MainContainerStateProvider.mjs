import AgentModel    from './AgentModel.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import Store         from '../../../src/data/Store.mjs';
import ThreadsStore  from '../../../src/chat/store/Threads.mjs';

/**
 * @summary The numbers of the meter, and the agents twice: in a fixed order for the wall, and by who waits for the list.
 *
 * Two stores on purpose. A wall that sorts itself moves the tile under the finger.
 *
 * @class Neo.examples.chat.fiftyAgents.MainContainerStateProvider
 * @extends Neo.state.Provider
 */
class MainContainerStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.MainContainerStateProvider'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.MainContainerStateProvider',
        /**
         * @member {Object} data
         * @reactive
         */
        data: {
            count         : 50,
            idle          : 0,
            longTasks     : '–',
            measuredFor   : '–',
            paused        : false,
            running       : 0,
            slowestFrame  : '–',
            waiting       : 0,
            wordsPerSecond: 0
        },
        /**
         * @member {Object} stores
         * @reactive
         */
        stores: {
            agents: {
                module: Store,
                model : AgentModel
            },
            threads: {
                module : ThreadsStore,
                sorters: [{
                    direction            : 'DESC',
                    fields               : ['status'],
                    property             : 'status',
                    reapplyOnRecordChange: true,
                    sortBy               : ThreadsStore.compareWaitingStatus
                }, {
                    property: 'id'
                }]
            }
        }
    }
}

export default Neo.setupClass(MainContainerStateProvider);
