
/** @summary Storage Conflict for the Tidewatch Watchroom. */
class StorageConflict extends Error {
    constructor() {
        super('This browser casebook changed in another worker.');
        this.name='StorageConflict';
    }
}

export default StorageConflict;
