import { type Browser, expect, type Page } from '@playwright/test';

/** Names are unique per run: tests share one database and run in parallel. */
export function uniqueName(prefix: string) {
  return `${prefix} ${Math.random().toString(36).slice(2, 7)}`;
}

export async function devLogin(page: Page, name: string) {
  await page.goto('/');
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Als Testnutzer anmelden' }).click();
  await expect(page.getByRole('heading', { name: `Hallo, ${name}!` })).toBeVisible();
}

/** A person in their own browser, logged in. */
export async function person(browser: Browser, prefix: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const name = uniqueName(prefix);
  await devLogin(page, name);
  return { context, page, name };
}

export type Person = Awaited<ReturnType<typeof person>>;
