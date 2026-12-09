import { expect, test, type Page } from '@playwright/test';

/**
 * Runs in both the "desktop" and "mobile" Playwright projects, so every flow is
 * verified at both viewport sizes. Each test starts with a fresh browser
 * context, i.e. an empty IndexedDB.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function workspaceId(page: Page): Promise<string> {
  await page.goto('/settings');
  const id = (await page.getByTestId('workspace-id').textContent())?.trim() ?? '';
  expect(id).toMatch(UUID);
  return id;
}

async function createCourse(page: Page, title: string, description = '') {
  await page.goto('/courses');
  await page.getByLabel('Course title').first().fill(title);
  if (description) await page.getByLabel(/Description/).first().fill(description);
  await page.getByRole('button', { name: 'Create course' }).click();
  await expect(page.getByTestId('course-title').filter({ hasText: title })).toBeVisible();
}

test('loads, creates a workspace on first visit and shows the onboarding entry screen', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole('heading', { name: 'Welcome to your study coach' })).toBeVisible();
  await workspaceId(page);
});

test('keeps the same workspace after refreshing', async ({ page }) => {
  const first = await workspaceId(page);
  await page.reload();
  await expect(page.getByTestId('workspace-id')).toHaveText(first);
  await page.goto('/');
  expect(await workspaceId(page)).toBe(first);
});

test('home dashboard shows honest empty state and provider status', async ({ page }) => {
  // First visit creates the workspace and lands on onboarding; the second visit is a normal Home load.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome to your study coach' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome', exact: true })).toBeVisible();
  await expect(page.getByTestId('profile-status')).toHaveText('Not created yet');
  await expect(page.getByTestId('course-status')).toHaveText('No courses yet');
  await expect(page.getByRole('link', { name: 'Start onboarding' })).toBeVisible();
  await expect(page.getByTestId('active-provider')).toHaveText('Mock provider');
  await expect(page.getByText('Mock mode · synthetic responses')).toBeVisible();
  await expect(page.getByText(/%/)).toHaveCount(0); // no fabricated readiness percentages
});

test('creates, edits and deletes a course, persisting across refreshes', async ({ page }) => {
  await createCourse(page, 'Intro Macroeconomics', 'ECON 102');
  await page.reload();
  await expect(page.getByTestId('course-title')).toHaveText('Intro Macroeconomics');
  await expect(page.getByTestId('course-description')).toHaveText('ECON 102');

  await page.getByRole('button', { name: 'Edit Intro Macroeconomics' }).click();
  await page.getByTestId('course-item').getByLabel('Course title').fill('Macroeconomics 102');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByTestId('course-title')).toHaveText('Macroeconomics 102');
  await page.reload();
  await expect(page.getByTestId('course-title')).toHaveText('Macroeconomics 102');

  // Cancelling the confirmation keeps the course.
  await page.getByRole('button', { name: 'Delete Macroeconomics 102' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete this course?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('course-item')).toHaveCount(1);

  await page.getByRole('button', { name: 'Delete Macroeconomics 102' }).click();
  await page.getByRole('button', { name: 'Delete course' }).click();
  await expect(page.getByTestId('courses-empty')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('courses-empty')).toBeVisible();
});

test('validates course input', async ({ page }) => {
  await page.goto('/courses');
  await page.getByRole('button', { name: 'Create course' }).click();
  await expect(page.getByText('Enter a course title.')).toBeVisible();
  await expect(page.getByTestId('courses-empty')).toBeVisible();
});

test('settings shows storage and gateway information', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByTestId('storage-usage')).toContainText(/available to this site|Not reported/);
  await expect(page.getByTestId('storage-persistence')).not.toHaveText('Checking…');
  await expect(page.getByTestId('gateway-status')).toHaveText(/Connected \(version \d+\.\d+\.\d+\)/);
  await expect(page.getByTestId('active-provider')).toHaveText('Mock provider');
  await expect(page.getByTestId('provider-configuration')).toHaveText('Available');
  await expect(page.getByText('Local-first does not mean offline or private inference.')).toBeVisible();
});

test('mock AI diagnostics succeed without credentials', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByTestId('gateway-status')).toContainText('Connected');
  await page.getByRole('button', { name: 'Run AI connection test' }).click();
  const result = page.getByTestId('diagnostic-result');
  await expect(result).toContainText('Connection test succeeded');
  await expect(result).toContainText('Mock provider');
  await expect(result).toContainText('Demand-pull inflation');
});

for (const [scenario, label, message] of [
  ['rate_limited', 'Rate limited', 'Too many requests right now'],
  ['malformed_output', 'Malformed output', 'The AI returned an unusable answer'],
  ['provider_error', 'Provider outage', 'The AI provider is unavailable'],
  ['timeout', 'Timeout', 'The AI provider took too long to respond'],
] as const) {
  test(`failed diagnostics explain the ${scenario} failure`, async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByTestId('gateway-status')).toContainText('Connected');
    await page.getByLabel('Mock scenario').selectOption({ label });
    await page.getByRole('button', { name: 'Run AI connection test' }).click();
    await expect(page.getByRole('alert')).toContainText(message);
  });
}

test('an unreachable gateway is explained and local data is untouched', async ({ page }) => {
  await createCourse(page, 'Still here');
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await page.goto('/settings');
  await expect(page.getByTestId('gateway-status')).toHaveText('Not reachable');
  await page.getByRole('button', { name: 'Run AI connection test' }).click();
  await expect(page.getByRole('alert')).toContainText('The local AI gateway is not reachable');
  await page.goto('/courses');
  await expect(page.getByTestId('course-title')).toHaveText('Still here');
});

test('resets local data only after explicit confirmation', async ({ page }) => {
  await createCourse(page, 'Delete me on reset');
  const before = await workspaceId(page);

  await page.getByRole('button', { name: 'Reset all local data…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Erase all local data?' });
  const confirm = dialog.getByRole('button', { name: 'Erase everything' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/Type RESET to confirm/).fill('reset');
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('workspace-id')).toHaveText(before);

  await page.getByRole('button', { name: 'Reset all local data…' }).click();
  await dialog.getByLabel(/Type RESET to confirm/).fill('RESET');
  await confirm.click();
  await expect(page.getByText('All local data was erased')).toBeVisible();
  const after = (await page.getByTestId('workspace-id').textContent())?.trim();
  expect(after).toMatch(UUID);
  expect(after).not.toBe(before);

  await page.goto('/courses');
  await expect(page.getByTestId('courses-empty')).toBeVisible();
});

test('loads synthetic demo data only when explicitly requested', async ({ page }) => {
  await page.goto('/courses');
  await expect(page.getByTestId('courses-empty')).toBeVisible();
  await page.goto('/onboarding');
  await page.getByRole('button', { name: 'Load synthetic demo data' }).click();
  await expect(page.getByText('Loaded a synthetic profile and a synthetic economics course.')).toBeVisible();
  await page.goto('/courses');
  await expect(page.getByTestId('course-title')).toContainText('Introductory Macroeconomics (synthetic demo)');
  await expect(page.getByTestId('course-title')).toContainText('Synthetic');
});

test('saves interests from onboarding', async ({ page }) => {
  await page.goto('/onboarding');
  await page.getByLabel(/What could you talk about for hours/).fill('Gymnastics\nTechnology startups');
  await page.getByRole('button', { name: 'Save interests' }).click();
  await expect(page.getByText('Interests saved on this device.')).toBeVisible();
  await page.goto('/');
  await expect(page.getByTestId('profile-status')).toHaveText('Saved (2 interests)');
});

test('navigation reaches every route and upcoming features are labelled honestly', async ({ page, isMobile }) => {
  await page.goto('/courses');
  const routes = [
    ['Study', 'Study workspace'],
    ['Study plan', 'Study plan'],
    ['Flashcards', 'Flashcards'],
    ['Mock exams', 'Mock exams'],
  ] as const;
  for (const [link, heading] of routes) {
    if (isMobile) await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText(/^Upcoming · /)).toBeVisible();
  }
  if (isMobile) await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
});

test('the production build ships a restrictive Content-Security-Policy', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toContain("object-src 'none'");
});
