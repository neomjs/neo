import Card from '../../../../src/board/Card.mjs';

/** @summary Read Only Card for the Tidewatch Watchroom. */
class ReadOnlyCard extends Card {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.ReadOnlyCard'
    };
    /**
     * @summary On menu button click for this read only card.
     */
    onMenuButtonClick(){}

    /**
     * @summary Start title edit for this read only card.
     */
    startTitleEdit(){}

}

export default Neo.setupClass(ReadOnlyCard);
