import Card from '../../../../src/board/Card.mjs';

/** @summary Read Only Card for the Tidewatch Watchroom. */
class ReadOnlyCard extends Card {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.ReadOnlyCard'
    };
    /**
     * @summary Suppress the board menu: Watchroom cards only project filed work.
     */
    onMenuButtonClick(){}

    /**
     * @summary Disable inline title changes on the read-only projection.
     */
    startTitleEdit(){}

}

export default Neo.setupClass(ReadOnlyCard);
