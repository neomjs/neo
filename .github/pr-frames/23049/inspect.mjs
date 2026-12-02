import {chromium, expect} from '@playwright/test';
import {mkdir, writeFile} from 'node:fs/promises';
import path               from 'node:path';

const root = 'http://localhost:23054';
const out  = path.resolve('tmp/amber-23049', process.argv[2] ?? 'before');
await mkdir(out, {recursive:true});
const browser  = await chromium.launch({channel:'chrome'});
const tasks    = process.argv.slice(3);
const failures = [];

async function run(surface, scheme) {
    const theme   = 'neo-theme-emmy-' + scheme;
    const context = await browser.newContext({viewport:{width:1280,height:840},reducedMotion:'reduce',colorScheme:scheme, serviceWorkers:'block'});
    const page    = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const report = {surface,scheme,errors};
    async function paint(locator, pseudo) {
        return locator.first().evaluate((node, pseudo) => {
            const s = getComputedStyle(node,pseudo);
            return {text:node.textContent.trim().slice(0,40),background:s.backgroundColor,image:s.backgroundImage,
                ink:s.color,radius:s.borderRadius,border:s.borderTopColor,outline:s.outline,shadow:s.boxShadow,
                font:s.fontFamily,scheme:s.colorScheme,ancestor:node.closest('[class*="neo-theme-"]')?.className};
        },pseudo);
    }
    async function shot(name) {
        await page.evaluate(()=>document.fonts.ready);
        await page.screenshot({path:path.join(out,name+'-'+scheme+'.png'),animations:'disabled'});
    }
    try {
        if (surface === 'date') {
            await page.goto(root+'/examples/theme/kitchenSink/index.html?theme='+theme);
            await page.getByPlaceholder(/Filter by family or purpose/).fill('Date');
            const heading = page.getByRole('heading',{name:'Date',exact:true});
            await heading.scrollIntoViewIfNeeded();
            const picker = page.locator('.neo-kitchen-sink-card').filter({has:heading}).locator('.neo-dateselector').first();
            const day    = picker.locator('[id$="__2026-12-09"]');
            const worker = page.workers().find(w=>w.url().includes('/worker/App.mjs'));
            await worker.evaluate(id=>{Neo.get(id).selectionModel.selectOnNavigate=false},await picker.getAttribute('id'));
            await day.click();
            await day.focus();
            await page.keyboard.press('ArrowRight');
            const nav = picker.locator('.neo-navigated .neo-cell-content');
            await expect(nav).toHaveText('10');
            report.selected=await paint(day.locator('.neo-cell-content'));
            report.navigated=await paint(nav);
            report.disabled=await paint(picker.locator('[aria-disabled="true"]'));
            await shot('date');
            const center = picker.locator('.neo-center-region[role="button"]');
            if(await center.count()) {
                await center.click();
                await expect(picker.locator('.neo-monthyearselector')).toBeVisible();
                report.month=await paint(picker.locator('.neo-month.neo-selected'));
                await shot('month');
            }
        } else if (surface === 'circle' || surface === 'list') {
            await page.goto(root+'/examples/'+(surface==='circle'?'component':'list')+'/circle/index.html?theme='+theme);
            const circle = page.locator('.neo-circle-component').first();
            await expect(circle).toBeVisible();
            await expect(circle.locator('.neo-count-items').first()).toHaveText(/\d+/);
            if(surface==='circle') await page.getByText('Expand',{exact:true}).click();
            await circle.locator('.neo-circle').hover();
            const worker   = page.workers().find(w=>w.url().includes('/worker/App.mjs'));
            const circleId = await circle.getAttribute('id');
            await worker.evaluate(id=>{const c=Neo.get(id);c.expand();if (!c.selectionModel) c.selectionModel={}},circleId);
            report.stage=await paint(circle);
            report.face=await paint(circle.locator('.neo-circle'));
            const item = circle.locator('.neo-circle-item:visible').first();
            await expect(item).toBeVisible();
            await item.click();
            await item.focus();
            await page.keyboard.press('ArrowRight');
            const selected = circle.locator('.neo-circle-item.neo-selected');
            await expect.poll(()=>selected.count()).toBeGreaterThan(0);
            report.selectedCount=await selected.count();
            if(!out.endsWith('base')) await expect(selected).toHaveCount(1);
            report.item=await paint(selected.first());
            await shot(surface);
            await circle.locator('.neo-circle').click({button:'right'});
            await expect(circle.locator('.neo-circle-center')).toHaveClass(/neo-flipped/);
            report.back=await paint(circle.locator('.neo-circle-back'));
            await shot(surface+'-back');
        } else if (surface === 'portal') {
            await page.route('**/apps/portal/neo-config.json', async route=>{
                const response = await route.fetch(), config=await response.json();
                config.themes=[theme,...config.themes];
                await route.fulfill({response,json:config});
            });
            await page.addInitScript(t=>localStorage.setItem('portalTheme',t),theme);
            await page.goto(root+'/apps/portal/index.html#/examples/devmode');
            const rail = page.locator('.portal-examples-sidebar:visible nav.portal-examples-group-index-list');
            await expect(rail).toBeVisible();
            await rail.getByRole('link',{name:/^Grid & Table,/i}).click();
            const group = page.locator('.portal-examples-group-page:visible');
            const card  = group.locator('.portal-examples-list:not(.portal-examples-tiles) .neo-list-item').filter({has:page.locator('[data-record-id="grid-countries"]')}).first();
            const link  = card.locator('a.neo-title').first();
            await link.scrollIntoViewIfNeeded();
            await card.locator('.preview-image').click();
            await expect(card).toHaveClass(/neo-selected/);
            report.href=await link.getAttribute('href');
            report.card=await paint(card);
            report.band=await paint(card.locator('.portal-example-more'));
            await page.keyboard.press('Tab');
            await rail.getByRole('link',{name:/^Lists & Galleries,/i}).focus();
            await shot('portal');
            await rail.getByRole('link',{name:/^More components,/i}).click();
            const circleLink = group.locator('[data-record-id="circle"] a.neo-title').first();
            report.launch=await circleLink.getAttribute('href');
            const url = new URL(report.launch,root);
            await page.goto(root+url.pathname+url.search+url.hash);
            report.destination=await paint(page.locator('.neo-circle-component'));
        } else if (surface==='container') {
            await page.goto(root+'/examples/date/selectorContainer/index.html?theme='+theme);
            const picker = page.locator('.neo-dateselector.neo-container').first();
            const cell   = picker.locator('.neo-day-view .neo-cell:not(.neo-disabled)').filter({hasText:/^15$/}).first();
            await cell.click();
            await expect(cell).toHaveClass(/neo-selected/);
            report.selected=await paint(picker.locator('.neo-selected .neo-cell-content'));
            await shot('container');
        }
        console.log(surface,scheme,'OK', JSON.stringify(report).slice(0,780));
    } catch (e) {
        report.failure=String(e).slice(0,1800);
        failures.push([surface,scheme,report.failure]);
        console.error(surface,scheme,report.failure, (await page.locator('body').innerText()).slice(0,450));
        await shot(surface+'-failure').catch(()=>{});
    } finally {
        await writeFile(path.join(out,surface+'-'+scheme+'.json'),JSON.stringify(report,null,2));
        await context.close();
    }
}
try {
    for (const surface of tasks.length?tasks:['date','circle','list','portal','container']) {
        await Promise.all(['light','dark'].map(scheme=>run(surface,scheme)));
    }
} finally {
    await browser.close();
}
if(failures.length) process.exitCode=1;
