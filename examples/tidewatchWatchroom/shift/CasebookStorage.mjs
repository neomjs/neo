import WatchroomBase   from '../../../src/core/Base.mjs';
import StorageConflict from './StorageConflict.mjs';
/** Browser-local persistence in the App Worker. Writes no longer depend on a window staying open. */
/** @summary Owns the operations for CasebookStorage. */
class CasebookStorage extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.CasebookStorage'
    };

    /**
     * @returns {Promise<IDBDatabase>} Local casebook database after its object store exists.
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
     * @param {*} database
     * @param {*} storageKey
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
     * @summary Compares the stored stamp and writes the new book in one IndexedDB transaction.
     * @param {Object} options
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
export default Neo.setupClass(CasebookStorage);

const name   = 'tidewatch-field-operations';
const bucket = 'casebooks';
const key    = 'king-tide';

/** Compare within the write transaction so a stale worker cannot overwrite another writer. */

export {StorageConflict};
