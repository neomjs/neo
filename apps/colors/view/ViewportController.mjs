/* global Colors */
import ColorService from '../service/ColorService.mjs';
import Controller   from '../../../src/controller/Component.mjs';

/**
 * @summary The main controller for the Colors demo application.
 * @description This controller orchestrates the entire Colors application, managing the dashboard widgets (grid, pie chart, bar chart),
 * handling real-time data updates, and demonstrating some of Neo.mjs's most advanced features.
 * It serves as a central hub for state management, cross-window communication, and the seamless drag-to-popup functionality.
 * This class is a key example of how to build a complex, interactive, and multi-window application.
 * @class Colors.view.ViewportController
 * @extends Neo.controller.Component
 * @see Neo.draggable.container.SortZone
 */
class ViewportController extends Controller {
    static config = {
        /**
         * @member {String} className='Colors.view.ViewportController'
         * @protected
         */
        className: 'Colors.view.ViewportController',
        /**
         * How long a call to the backend may take, in milliseconds, before the app generates its data itself.
         * @member {Number} backendDeadline=2000
         */
        backendDeadline: 2000
    }

    /**
     * @summary Builds the environment-aware child URL and carries the source theme.
     * @param {Object} [options={}] Child launch parameters.
     * @param {String} [options.name] Widget name for a standalone launch. Dashboard appends it for a popup.
     * @param {String} [options.theme] Effective theme of the initiating viewport or retained widget.
     * @returns {String}
     */
    static getWidgetPopupUrl({name, theme} = {}) {
        let {environment} = Neo.config,
            prefix        = environment === 'development' ? '' : environment + '/',
            path          = `${prefix}apps/colors/childapps/widget/index.html`,
            query         = new URLSearchParams();

        if (theme) query.set('theme', theme);
        if (name) query.set('name', name);

        return query.size ? `${path}?${query}` : path
    }

    /**
     * @summary The ID for the `setInterval` used for real-time data updates.
     * @member {Number|null} intervalId
     */
    intervalId = null

    /**
     * @summary Factory method to open a widget in a new browser window or popup.
     * @description Determines whether to open a full browser window or a frameless popup based on the
     * `openWidgetsAsPopups` state. It calculates the correct URL and window features.
     * @param {String} name The reference name of the widget to open (e.g., 'grid').
     */
    async createBrowserWindow(name) {
        let me = this;

        if (me.getStateProvider().getData('openWidgetsAsPopups')) {
            let dashboard = me.getReference('dashboard'),
                widget    = me.getReference(name),
                rect      = await me.component.getDomRect(widget.vdom.id); // using the vdom id to always get the top-level node

            await dashboard.openWidgetInPopup(widget, rect)
        } else {
            let {component} = me,
                {windowId}  = component,
                {basePath}  = Neo.windowConfigs?.[windowId] || Neo.config,
                url         = basePath + ViewportController.getWidgetPopupUrl({name, theme: component.getTheme()});

            await Neo.Main.windowOpen({url, windowId, windowName: '_blank'})
        }
    }

    /**
     * @summary Cleans up the real-time update interval when the controller is destroyed.
     * @param args
     */
    destroy(...args) {
        this.intervalId && clearInterval(this.intervalId);
        super.destroy(...args)
    }

    /**
     * @summary Handles the change event from the 'Amount of Colors' slider.
     * @param {Object} data The event data.
     */
    onChangeAmountColors(data) {
        this.updateDataProperty({data, name: 'amountColors', value: data.value})
    }

    /**
     * @summary Handles the change event from the 'Amount of Columns' radiofield.
     * @param {Object} data The event data.
     */
    onChangeAmountColumns(data) {
        this.updateDataProperty({data, name: 'amountColumns', value: parseInt(data.value.name)})
    }

    /**
     * @summary Handles the change event from the 'Amount of Rows' radiofield.
     * @param {Object} data The event data.
     */
    onChangeAmountRows(data) {
        this.updateDataProperty({data, name: 'amountRows', value: parseInt(data.value.name)})
    }

    /**
     * @summary Handles the change event from the 'Open widgets as Popups' checkbox.
     * @param {Object} data The event data.
     */
    onChangeOpenWidgetsAsPopups(data) {
        this.setState('openWidgetsAsPopups', data.value)
    }

    /**
     * @summary Lifecycle method, called after the controller's component is constructed.
     * @description Triggers the initial data load for the widgets.
     */
    onComponentConstructed() {
        super.onComponentConstructed();
        this.updateWidgets()
    }

    /**
     * @summary Handles the click event for the 'Detach Bar Chart' button.
     * @param {Object} data The event data.
     */
    async onDetachBarChartButtonClick(data) {
        await this.createBrowserWindow('bar-chart')
    }

    /**
     * @summary Handles the click event for the 'Detach Grid' button.
     * @param {Object} data The event data.
     */
    async onDetachGridButtonClick(data) {
        await this.createBrowserWindow('grid')
    }

    /**
     * @summary Handles the click event for the 'Detach Pie Chart' button.
     * @param {Object} data The event data.
     */
    async onDetachPieChartButtonClick(data) {
        await this.createBrowserWindow('pie-chart')
    }

    /**
     * @summary Handles the click event to request Window Management permissions.
     * @description The Window Management API is a new browser feature that allows web apps to control
     * the placement of windows, which is essential for the drag-to-popup feature.
     * @param {Object} data The event data.
     */
    async onEnableWindowManagementClick(data) {
        let me       = this,
            response = await Neo.main.addon.DragDrop.requestWindowManagementPermission({windowId: me.windowId}),
            button   = me.getReference('window-management-button');

        if (response.success) {
            button.text = 'W-M enabled';
            button.iconCls = 'fa fa-check-square';
            button.disabled = true;
        } else {
            button.text = 'W-M disabled';
            button.iconCls = 'fa fa-exclamation-triangle';
        }
    }

    /**
     * @summary Starts the real-time data update interval.
     * @param {Object} data The event data.
     */
    onStartButtonClick(data) {
        let me           = this,
            intervalTime = 1000 / 60; // assuming 60 FPS

        me.setState({isUpdating: true});

        if (!me.intervalId) {
            me.intervalId = setInterval(() => {
                me.updateWidgets()
            }, intervalTime)
        }
    }

    /**
     * @summary Stops the real-time data update interval.
     * @param {Object} data The event data.
     */
    onStopButtonClick(data) {
        let me = this;

        me.setState({isUpdating: false});

        if (me.intervalId) {
            clearInterval(me.intervalId);
            me.intervalId = null
        }
    }

    /**
     * @summary Asks the backend for a batch, and answers null when none arrives before `backendDeadline`.
     * @description This is the RPC layer at work: the app worker calls the backend's `ColorService.read()` as if it
     * were a local method. A call on a socket that cannot connect never settles, so it races a deadline; a rejected
     * call and a remotes api that never registers count as no answer too.
     * @returns {Promise<Object|null>} The batch (`{summaryData, tableData}`), or null
     */
    async readFromBackend() {
        let me            = this,
            stateProvider = me.getStateProvider(),
            abort         = new AbortController(),
            expired       = false,
            deadline      = me.timeout(me.backendDeadline, {signal: abort.signal}).then(() => {expired = true}, Neo.emptyFn),
            answer, data, response;

        answer = (async () => {
            // The remotes api registers asynchronously: inside dist/development its namespace might not exist yet
            while (!Colors.backend) {
                await me.timeout(50);
                if (expired) return null
            }

            response = await Colors.backend.ColorService.read({
                amountColors : stateProvider.getData('amountColors'),
                amountColumns: stateProvider.getData('amountColumns'),
                amountRows   : stateProvider.getData('amountRows')
            });

            return response.data
        })().catch(() => null);

        data = await Promise.race([answer, deadline]);

        abort.abort();

        return data || null
    }

    /**
     * @summary Updates the chart components with new data.
     * @param {Object} data The data for the charts.
     */
    updateCharts(data) {
        ['bar-chart', 'pie-chart'].forEach(name => {
            let chart = this.getReference(name);

            if (chart) {
                chart.chartData = data
            }
        })
    }

    /**
     * @summary A generic handler to update a property in the state provider.
     * @description Also triggers a manual widget update if real-time updates are not currently running.
     * @param {Object}             opts
     * @param {Object}             opts.data  The change event data.
     * @param {String}             opts.name  The name of the property to update in the state provider.
     * @param {Number|Object|null} opts.value The new value for the property.
     */
    updateDataProperty({data, name, value}={}) {
        let stateProvider = this.getStateProvider();

        stateProvider.setData(name, value);

        if (data.oldValue !== null && !stateProvider.getData('isUpdating')) {
            this.updateWidgets()
        }
    }

    /**
     * @summary Updates the data grid component with new records.
     * @description Uses `bulkUpdateRecords` for performance if the store already has data, otherwise sets the initial data.
     * @param {Object[]} records The array of new records for the grid.
     */
    updateGrid(records) {
        let grid  = this.getReference('grid'),
            store = grid?.store;

        if (!store) {
            return
        }

        if (store.getCount()) {
            grid.bulkUpdateRecords(records)
        } else {
            // Depending on the delay of the Socket Connection,
            // the next data package could still contain the old settings
            if (this.getStateProvider().getData('amountRows') === records.length) {
                store.data = records
            }
        }
    }

    /**
     * @summary Fetches a new batch and hands it to the grid and the charts.
     * @description The batch comes from the backend (`readFromBackend()`). When the backend does not answer in
     * time, the state provider's `dataSource` switches to 'local', and this and every later batch come from
     * `Colors.service.ColorService` inside the app: the same call, answered without a network. A reload asks the
     * backend again.
     */
    async updateWidgets() {
        let me            = this,
            stateProvider = me.getStateProvider(),
            data;

        if (stateProvider.getData('dataSource') === 'backend') {
            data = await me.readFromBackend();

            if (me.isDestroyed) return;

            if (!data) {
                // Calls in flight together pass their deadlines together: the first one switches the source
                if (stateProvider.getData('dataSource') === 'local') return;

                stateProvider.setData('dataSource', 'local')
            }
        }

        data ??= ColorService.read({
            amountColors : stateProvider.getData('amountColors'),
            amountColumns: stateProvider.getData('amountColumns'),
            amountRows   : stateProvider.getData('amountRows')
        }).data;

        me.updateGrid(data.tableData);
        me.updateCharts(data.summaryData)
    }
}

export default Neo.setupClass(ViewportController);
