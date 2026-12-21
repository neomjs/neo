import WatchroomBase   from '../../../src/core/Base.mjs';
import StorageConflict from './StorageConflict.mjs';
/** Browser-local persistence in the App Worker. Writes no longer depend on a window staying open. */
/** @summary Owns the operations for CasebookStorage. */
class CasebookStorage extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.CasebookStorage'
    };

    /**
     * @summary open Storage for this Watchroom module.
     */
    static openStorage() {
        return new Promise((resolve,reject)=>{
            let request = indexedDB.open(name,1);
            request.onupgradeneeded=()=>request.result.createObjectStore(bucket);
            request.onsuccess=()=>resolve(request.result);
            request.onerror=()=>reject(request.error);
            request.onblocked=()=>reject(new Error('Casebook storage is blocked.'));
        });
    }

    /**
     * @summary read Stored Book for this Watchroom module.
     * @param {*} database The database used by this operation.
     * @param {*} storageKey The storage key used by this operation.
     */
    static readStoredBook(database, storageKey=key) {
        return new Promise((resolve,reject)=>{
            let txn     = database.transaction(bucket,'readonly');
            let request = txn.objectStore(bucket).get(storageKey);
            txn.oncomplete=()=>resolve(request.result);
            txn.onabort=()=>reject(txn.error);
        });
    }

    /**
     * @summary write Stored Book for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.database The database used by this operation.
     * @param {*} options.envelope The envelope used by this operation.
     * @param {*} options.priorStamp The prior stamp used by this operation.
     * @param {*} options.storageKey The storage key used by this operation.
     */
    static writeStoredBook({database, envelope, priorStamp, storageKey=key}) {
        return new Promise((resolve,reject)=>{
            let txn      = database.transaction(bucket,'readwrite');
            let store    = txn.objectStore(bucket);
            let request  = store.get(storageKey);
            let conflict = false;
            request.onsuccess=()=>{
                if ((request.result?.stamp??null)!==priorStamp) {
                    conflict=true;
                    txn.abort();
                } else {
                    store.put(envelope,storageKey);
                }
            };
            txn.oncomplete=()=>resolve();
            txn.onabort=()=>reject(conflict?new StorageConflict():txn.error);
        });
    }
}
Neo.setupClass(CasebookStorage);

export const {openStorage, readStoredBook, writeStoredBook} = CasebookStorage;

const name   = 'tidewatch-field-operations';
const bucket = 'casebooks';
const key    = 'king-tide';

/** Compare within the write transaction so a stale worker cannot overwrite another writer. */

export {StorageConflict};
