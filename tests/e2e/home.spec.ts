import { expect, test } from '@playwright/test';

// Placeholder from workspace setup (T1). Replace it with real tests.
test('the home page loads', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.ok()).toBe(true);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
