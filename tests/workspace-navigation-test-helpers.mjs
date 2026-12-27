// Navigate the actual current Group overflow menu, including mobile.
export async function openCurrentGroupMenu(page){
 if(await page.locator('#openSidebar').isVisible()&&!(await page.locator('#sidebar').evaluate(el=>el.classList.contains('visible'))))
   await page.locator('#openSidebar').click();
 await page.locator('.groupRow[data-current-group="true"] .rowOptions').click();
 await page.locator('#rowMenu').waitFor();
}
