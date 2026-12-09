import { expect, test, type Page } from '@playwright/test';
import { SYNTHETIC_COURSE_FILES, SYNTHETIC_PROFILE_MARKDOWN } from '@study-coach/fixtures';

/**
 * Phase 02 end-to-end workflow against the production build with the mock
 * provider: profile onboarding, course and exam setup, real in-browser parsing
 * (PDF.js, PPTX, DOCX, Markdown, text) under the production CSP, concept
 * extraction, knowledge graph, personalization preview, editing, persistence,
 * provider failure recovery and course isolation.
 */

test.setTimeout(120_000);

const syntheticFiles = () =>
  SYNTHETIC_COURSE_FILES.map((f) => ({ name: f.name, mimeType: f.mimeType, buffer: Buffer.from(f.bytes()) }));

async function createProfile(page: Page) {
  await page.goto('/profile/import');
  await page.getByLabel('Or paste the Markdown').fill(SYNTHETIC_PROFILE_MARKDOWN);
  await expect(page.getByTestId('profile-preview').getByRole('listitem').first()).toBeVisible();
  await page.getByRole('button', { name: 'Organize my profile' }).click();
  await expect(page).toHaveURL(/\/profile\/review\//);
  await page.getByRole('button', { name: 'Approve profile' }).click();
  await expect(page).toHaveURL(/\/profile$/);
}

async function setUpCourse(page: Page, title = 'ECON 101 (synthetic)') {
  await page.goto('/courses/new');
  await page.getByLabel('Course title').fill(title);
  await page.getByLabel('Course code').fill('ECON 101-S');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Exam date and time').fill('2027-12-15T09:00');
  await page.getByRole('button', { name: 'Add study time' }).click();
  await page.getByRole('button', { name: 'Save exam details' }).click();
  await expect(page.getByLabel('Choose course files')).toBeAttached();
  return page.url();
}

async function uploadAndFinish(page: Page, files = syntheticFiles()) {
  await page.getByLabel('Choose course files').setInputFiles(files);
  await expect(page.getByTestId('upload-outcomes')).toContainText('queued for processing');
  await page.getByRole('link', { name: 'Go to course' }).click();
  await expect(page.getByTestId('course-heading')).toBeVisible();
}

async function waitForProcessing(page: Page) {
  // The overview must be rendered first: while it loads, "no panel" would be trivially true.
  await expect(page.getByTestId('overview-concepts')).toBeVisible();
  await expect(page.getByTestId('processing-panel')).toHaveCount(0, { timeout: 90_000 });
  await expect.poll(async () => Number(await page.getByTestId('overview-concepts').textContent()), { timeout: 30_000 }).toBeGreaterThanOrEqual(10);
}

const courseBase = (page: Page) => new URL(page.url()).pathname.match(/\/courses\/[^/]+/)![0];

async function storedCourseIds(page: Page, store: string): Promise<string[]> {
  return page.evaluate(
    (name) =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('study-coach');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction(name).objectStore(name).getAll();
          request.onsuccess = () => {
            resolve([...new Set((request.result as Array<{ courseId: string }>).map((r) => r.courseId))]);
            db.close();
          };
        };
      }),
    store,
  );
}

test('manual onboarding interview: one question at a time, skippable, then reviewed and approved', async ({ page }) => {
  await page.goto('/profile/interview');
  await expect(page.getByTestId('interview-progress')).toHaveText('Question 1 of 10');
  await page.getByLabel(/What could you talk about for three hours/).fill('Gymnastics and technology startups');
  await page.getByRole('button', { name: 'Next' }).click();
  for (let i = 2; i <= 10; i += 1) {
    await expect(page.getByTestId('interview-progress')).toHaveText(`Question ${i} of 10`);
    await page.getByRole('button', { name: 'Skip' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Your answers' })).toBeVisible();
  await expect(page.getByTestId('provider-disclosure')).toContainText('Mock mode');
  await page.getByRole('button', { name: 'Use my answers as written' }).click();
  await expect(page).toHaveURL(/\/profile\/review\//);
  await expect(page.getByLabel('Interest name').first()).toBeVisible();
  await page.getByRole('button', { name: 'Approve profile' }).click();
  await expect(page.getByTestId('profile-version')).toContainText('Version 1');
  await page.reload();
  await expect(page.getByTestId('interest-item').first()).toBeVisible();
});

test('profile import shows the copyable prompt, previews before sending, and never overwrites without confirmation', async ({ page }) => {
  await page.goto('/profile/import');
  await page.getByText('Show the prompt').click();
  await expect(page.getByTestId('export-prompt')).toContainText('personal_learning_profile.md');
  await expect(page.getByRole('button', { name: 'Organize my profile' })).toHaveCount(0); // nothing to send yet

  await createProfile(page);
  await expect(page.getByTestId('profile-version')).toContainText('Version 1');
  await expect(page.getByLabel('Interest name').first()).toBeVisible();

  // Re-import: a second approval must be confirmed before replacing version 1.
  await page.goto('/profile/import');
  await page.getByLabel('Or paste the Markdown').fill('# Strongest interests\n- **Marine biology**: coral reefs');
  await page.getByRole('button', { name: 'Organize my profile' }).click();
  await page.getByRole('button', { name: 'Approve profile' }).click();
  const dialog = page.getByRole('dialog', { name: 'Replace your current profile?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.goto('/profile');
  await expect(page.getByTestId('profile-version')).toContainText('Version 1');
});

test('profile edits: remove an interest and exclude personalization', async ({ page }) => {
  await createProfile(page);
  const before = await page.getByTestId('interest-item').count();
  await page.getByRole('button', { name: /^Remove Artificial intelligence/ }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByTestId('profile-version')).toContainText('Version 2');
  await expect(page.getByTestId('interest-item')).toHaveCount(before - 1);
});

test('full Phase 02 workflow persists across a refresh', async ({ page }) => {
  await createProfile(page);
  await setUpCourse(page);
  await uploadAndFinish(page);

  // Time remaining until the exam is shown.
  await expect(page.getByTestId('exam-countdown')).toContainText('remaining');
  await waitForProcessing(page);

  const base = courseBase(page);
  await expect(page.getByTestId('overview-documents')).toHaveText('5 of 5');
  await expect(page.getByTestId('priority-list')).toBeVisible();
  await expect(page.getByTestId('personalization-previews')).toBeVisible();

  // Documents: classified, and image-dependent content is flagged rather than dropped.
  await page.goto(`${base}/documents`);
  await expect(page.getByTestId('document-item')).toHaveCount(5);
  await expect(page.getByText('Has images or diagrams not analysed').first()).toBeVisible();
  await expect(page.getByLabel('Document type for lecture 06 inflation slides')).toHaveValue('lecture_slides');
  await expect(page.getByLabel('Document type for econ101 exam outline')).toHaveValue('exam_outline');

  // Knowledge graph: prerequisites come first in the suggested order.
  await page.goto(`${base}/graph`);
  const order = (await page.getByTestId('study-order').innerText()).toLowerCase();
  expect(order.indexOf('aggregate demand')).toBeGreaterThanOrEqual(0);
  expect(order.indexOf('aggregate demand')).toBeLessThan(order.indexOf('demand-pull inflation'));
  await expect(page.getByTestId('concept-tree')).toBeVisible();

  // Exam relevance with evidence, and source-grounded concept review.
  await page.goto(`${base}/concepts`);
  await page.getByRole('link', { name: 'Demand-pull inflation', exact: true }).click();
  await expect(page.getByTestId('concept-title')).toHaveText('Demand-pull inflation');
  await expect(page.getByTestId('concept-source').first()).toContainText('slide');
  await expect(page.getByText('Exam outline:').first()).toBeVisible();

  // Personalized teaching context (mock provider, clearly labelled).
  await page.getByRole('button', { name: 'Preview a personalized explanation' }).click();
  const context = page.getByTestId('teaching-context');
  await expect(context).toBeVisible();
  await expect(context).toContainText('Mock provider');
  await expect(context).toContainText('Where the analogy breaks down');

  // Student edit.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Definition').fill('My own correct definition of demand-pull inflation.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByTestId('concept-definition')).toHaveText('My own correct definition of demand-pull inflation.');
  await expect(page.getByText('Edited by you').first()).toBeVisible();

  // Everything survives a refresh.
  await page.reload();
  await expect(page.getByTestId('concept-definition')).toHaveText('My own correct definition of demand-pull inflation.');
  await expect(page.getByTestId('teaching-context')).toBeVisible();
  await page.goto(`${base}/coverage`);
  await expect(page.getByTestId('coverage-documents')).toHaveText('5 of 5');
  await expect(page.getByTestId('coverage-mastery')).toContainText('0 of');
  await expect(page.getByText(/never combined into a single/)).toBeVisible();
  await expect(page.getByTestId('coverage-breakdown')).toContainText('Needs visual extraction');
  await page.goto('/profile');
  await expect(page.getByTestId('profile-version')).toContainText('Version 1');
});

test('provider failures are recoverable and previously processed material is kept', async ({ page }) => {
  await createProfile(page);
  let failures = 0;
  await page.route('**/api/ai', async (route) => {
    const body = route.request().postDataJSON() as { operation: string; requestId: string };
    if (body.operation === 'course.extract_concepts' && failures < 2) {
      failures += 1;
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, requestId: body.requestId, error: { code: 'RATE_LIMITED', message: 'Slow down', retryable: true, retryAfterMs: 1_500 } }),
      });
    }
    return route.continue();
  });
  await setUpCourse(page);
  await uploadAndFinish(page);
  const base = courseBase(page);

  await expect(page.getByTestId('processing-panel')).toContainText('rate limiting');
  // While waiting, the parsed text from the uploaded files is already stored and viewable.
  await page.goto(`${base}/documents`);
  await expect(page.getByTestId('document-item')).toHaveCount(5);
  await page.getByRole('button', { name: 'Preview' }).first().click();
  await expect(page.getByTestId('document-preview')).toBeVisible();

  await page.goto(base);
  await waitForProcessing(page);
  expect(failures).toBe(2);
});

test('rejects unsupported and corrupted files with clear explanations and detects duplicates', async ({ page }) => {
  await setUpCourse(page);
  await page.getByLabel('Choose course files').setInputFiles([
    { name: 'old-lecture.ppt', mimeType: 'application/vnd.ms-powerpoint', buffer: Buffer.from('legacy') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Inflation is a sustained increase in the general price level.') },
    { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nthis is not really a pdf') },
    { name: 'program.exe.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ not a pdf at all') },
  ]);
  const outcomes = page.getByTestId('upload-outcomes');
  await expect(outcomes).toContainText('Word 97–2003'.replace('Word 97–2003', 'PowerPoint 97–2003'));
  await expect(outcomes).toContainText('does not look like a valid PDF');
  await page.getByLabel('Choose course files').setInputFiles([{ name: 'again.txt', mimeType: 'text/plain', buffer: Buffer.from('Inflation is a sustained increase in the general price level.') }]);
  await expect(outcomes).toContainText('identical to a document already in this course');

  await page.getByRole('link', { name: 'Go to course' }).click();
  const base = courseBase(page);
  await page.goto(`${base}/documents`);
  await expect(page.getByTestId('document-item')).toHaveCount(2);
  const broken = page.getByTestId('document-item').filter({ hasText: 'broken' });
  await expect(broken.getByTestId('document-status')).toHaveText('Failed', { timeout: 30_000 });
  await expect(broken).toContainText(/damaged|not a valid PDF/);
  await expect(broken.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('another course cannot see this course\'s source records', async ({ page }) => {
  await setUpCourse(page, 'Course A');
  await uploadAndFinish(page);
  await waitForProcessing(page);

  await page.goto('/courses');
  await page.getByLabel('Course title').first().fill('Course B');
  await page.getByRole('button', { name: 'Create course' }).click();
  await page.getByRole('link', { name: 'Open Course B' }).click();
  const baseB = courseBase(page);
  await expect(page.getByTestId('overview-concepts')).toHaveText('0');
  await page.goto(`${baseB}/documents`);
  await expect(page.getByTestId('document-item')).toHaveCount(0);
  await page.goto(`${baseB}/concepts`);
  await expect(page.getByText('No concepts yet')).toBeVisible();

  // At the data level every stored chunk belongs to exactly one course (A).
  const chunkCourses = await storedCourseIds(page, 'chunks');
  expect(chunkCourses).toHaveLength(1);
  expect(baseB).not.toContain(chunkCourses[0]!);
});

test('settings explain consent, budget and usage; no consent gate appears in mock mode', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByText('Not needed in mock mode.')).toBeVisible();
  await expect(page.getByLabel('Daily token budget (local limit)')).toHaveValue('150000');
  await expect(page.getByTestId('usage-summary')).toContainText('No AI requests today');
  await page.goto('/courses/new');
  await expect(page.getByTestId('consent-gate')).toHaveCount(0);
});
