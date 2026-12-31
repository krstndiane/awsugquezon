import { expect, type Page } from '@playwright/test';
import { mockResponses, mockToken } from '@cloud-quezon/contract/mocks';

export async function checkNavigation(page: Page) {
  for (const path of ['/confirm', '/seat']) {
    await page.goto(path + '#token=' + mockToken);
    await expect(page.locator('#action')).toBeVisible();
    await page.locator('.skip').press('Enter');
    await expect(page).toHaveURL(/#main$/);
    await page.reload();
    await expect(page.locator('#action')).toBeVisible();
    await expect(page).toHaveURL(/#main$/);
  }

  await page.goto('/admin');
  await page.locator('#in').press('Enter');
  await expect(page.locator('#lists')).toBeVisible();
  const rows = page.locator('summary');
  await expect(rows).toHaveCount(2);
  const original = await rows.allTextContents();
  await page.route(
    '**/api/admin/members?cursor=*',
    (route) => route.fulfill({ json: mockResponses.listMembers.empty.body }),
    { times: 1 },
  );
  await page.locator('#next').press('Enter');
  await expect(page.locator('#membersStatus')).toBeEmpty();
  await expect(page.locator('#next')).toBeDisabled();
  await expect(page.locator('#prev')).toBeDisabled();
  await expect(rows).toHaveText(original);
}
