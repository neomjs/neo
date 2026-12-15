import Card from '../../src/board/Card.mjs';

/**
 * @summary Makes a filed visit card a read-only projection of the watch rather than a second editing surface.
 * @class Neo.examples.tidewatch.FiledCard
 * @extends Neo.board.Card
 */
class FiledCard extends Card {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.FiledCard' */
        className: 'Neo.examples.tidewatch.FiledCard'
    }

    /**
     * @summary Keeps the underlying visit read-only from the board's dialog shortcut.
     * @returns {Null}
     */
    openEditor() {
        return null
    }

    /**
     * @summary Keeps the underlying visit read-only from the board's inline shortcut.
     * @returns {Boolean}
     */
    startTitleEdit() {
        return false
    }
}

export default Neo.setupClass(FiledCard);
