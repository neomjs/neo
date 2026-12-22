import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';
import Workspace     from './Workspace.mjs';

/**
 * @summary The gallery plan starts docked on desktop or in three tabs on a phone. An opened
 * vessel mounts no second workspace; the shared worker moves the existing pane into its viewport.
 * @class Neo.examples.dashboard.planning.Viewport
 * @extends Neo.container.Viewport
 */
class PlanningViewport extends Viewport {
    static config = {
        className: 'Neo.examples.dashboard.planning.Viewport',
        cls      : ['planning-viewport'],
        layout   : {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @summary Wears the theme of the desk whose pane this window shows, now and whenever it changes.
     * @param {Neo.examples.dashboard.planning.Viewport} desk
     */
    followTheme(desk) {
        let me = this;

        me.theme = desk.getTheme();
        me.observeConfig(desk, 'theme', theme => { if (theme) me.theme = theme })
    }

    /**
     * @summary Creates the visible desk only in its owning window. After a reload that is the desk whose panes stayed
     * open in other windows, and those windows follow this page from now on.
     */
    async onConstructed() {
        super.onConstructed();
        let {windowId} = this, [url, dimensions] = await Promise.all([
            Neo.Main.getByPath({path: 'document.URL', windowId}), Neo.Main.getWindowData({windowId})
        ]);
        if (this.isDestroyed) return;
        if (new URL(url).searchParams.has('tearout')) {
            this.addCls('planning-target');
            let route   = dimensions.nativeRoute,
                  owner = route?.targetWindowId === windowId && Neo.apps[route.ownerWindowId]?.mainView;
            if (owner instanceof PlanningViewport) this.followTheme(owner);
            return
        }
        let compact   = dimensions.innerWidth < 720,
            workspace = Workspace.takeRetained(windowId);
        workspace?.nativeWindows.ownerEntries(workspace.id).forEach(([, {windowId}]) =>
            Neo.apps[windowId]?.mainView?.followTheme(this));
        this.add([{
            module: Container, cls: ['planning-header'], flex: 'none', layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module: Component, cls: ['planning-intro'],
                html  : '<h1>One plan, three windows</h1><p>Gallery opening · 9–20 November 2026</p>'
            }, {
                module: Component, cls: ['planning-hint'], flex: 1,
                text  : compact
                    ? 'Drag Focus lighting to another day or person. Switch tabs to follow the task.'
                    : 'Drag Focus lighting to another day or person. Pop out the Scheduler and Gantt to follow it across windows.'
            }, {module: ThemeSwitcher}]
        }, workspace ?? {
            module: Workspace, flex: 1, reference: 'plan', compactRows: dimensions.innerHeight <= 640 && !compact,
            ...(compact && {enableDockTearOutLifecycle: false, zones: {center: {items: ['board', 'scheduler', 'gantt']}}})
        }])
    }
}

export default Neo.setupClass(PlanningViewport);
