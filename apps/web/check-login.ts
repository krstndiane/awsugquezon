// Run with pnpm check:login. All requests are intercepted.
import { chromium, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mockResponses } from '@cloud-quezon/contract/mocks';
import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:' + (process.env.WEB_PORT || 4399);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  let wrongState = true;
  let expired = false;
  let tokenRequests = 0;
  let challenge: string | null = null;
  const token =
    'fake.' +
    Buffer.from(JSON.stringify({ 'cognito:groups': ['technical'] })).toString('base64url') +
    '.fake';
  await page.route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url()),
      p = url.pathname;
    if (url.hostname === 'login.example.org') {
      if (p === '/oauth2/authorize') {
        assert.equal(url.searchParams.get('scope'), 'openid');
        assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
        challenge = url.searchParams.get('code_challenge');
        return r.fulfill({
          contentType: 'text/html',
          body:
            "<script>location.replace('" +
            base +
            '/admin?code=fake&state=' +
            (wrongState ? 'wrong' : url.searchParams.get('state')) +
            "')</script>",
        });
      }
      if (p === '/oauth2/token') {
        tokenRequests++;
        if (expired)
          return r.fulfill({
            status: 400,
            json: { error: 'invalid_grant' },
            headers: { 'access-control-allow-origin': base },
          });
        const params = new URLSearchParams(req.postData() ?? '');
        assert.equal(
          createHash('sha256').update(params.get('code_verifier')!).digest('base64url'),
          challenge,
        );
        return r.fulfill({
          json: { access_token: token, id_token: 'different' },
          headers: { 'access-control-allow-origin': base },
        });
      }
      if (p === '/logout')
        return r.fulfill({
          contentType: 'text/html',
          body: "<script>location.replace('" + base + "/admin')</script>",
        });
    }
    assert.equal(url.origin, base);
    if (p.startsWith('/api/')) {
      assert.equal(req.headers().authorization, 'Bearer ' + token);
      return r.fulfill({
        json: p.endsWith('members')
          ? mockResponses.listMembers.firstPage.body
          : mockResponses.listEventRegistrations.open.body,
      });
    }
    return r.fulfill({ path: '.local/login/dist' + (p === '/admin' ? '/admin/index.html' : p) });
  });
  await page.goto(base + '/admin');
  await page.locator('#in').press('Enter');
  await expect(page.locator('#status')).toContainText("couldn't");
  assert.equal(tokenRequests, 0);
  wrongState = false;
  expired = true;
  await page.locator('#in').press('Enter');
  await expect.poll(() => tokenRequests).toBe(1);
  await expect(page.locator('#status')).toContainText("couldn't");
  expired = false;
  await page.locator('#in').press('Enter');
  await expect(page.locator('#lists')).toBeVisible();
  await expect(page.locator('#csv')).toBeVisible();
  assert.equal(page.url(), base + '/admin');
  await page.locator('#out').press('Enter');
  await expect(page.locator('#in')).toBeVisible();
  console.log('Managed flow passed');
} finally {
  await browser.close();
}
