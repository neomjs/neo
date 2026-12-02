import {chromium, expect} from '@playwright/test';
import {writeFile}        from 'node:fs/promises';
const browser = await chromium.launch({channel:'chrome'});
try {
    for (const scheme of ['light','dark']) {
        const page = await browser.newPage({viewport:{width:1280,height:840},reducedMotion:'reduce'});
        await page.goto('http://127.0.0.1:23055/amber-'+scheme);
        const theme = 'neo-theme-emmy-'+scheme;
        const group = page.locator('.portal-examples-group-page:visible');
        const title = group.getByRole('heading',{name:'Grid & Table',exact:true});
        await expect(title).toBeVisible();
        await expect(page.locator('.neo-viewport').first()).toHaveClass(new RegExp(theme));
        const card = group.locator('.portal-examples-list:not(.portal-examples-tiles) .neo-list-item').first();
        await expect(card).toHaveCSS('border-top-left-radius','2px');
        await page.evaluate(()=>document.fonts.ready);
        await page.screenshot({path:'tmp/amber-23049/final/portal-entry-'+scheme+'.png'});
        const box    = await title.boundingBox();
        const header = await page.locator('.portal-header-toolbar').first().boundingBox({timeout:2000}).catch(()=>null);
        const sample = {scheme,theme,heading:await title.innerText(),headingBox:box,headerBox:header,radius:await card.evaluate(n=>getComputedStyle(n).borderRadius)};
        console.log(sample);
        await writeFile('tmp/amber-23049/final/portal-entry-'+scheme+'.json',JSON.stringify(sample,null,2));
        await page.close();
    }
} finally {
    await browser.close()
}
