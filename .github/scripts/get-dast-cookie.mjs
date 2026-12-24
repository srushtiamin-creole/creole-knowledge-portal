/**
 * Generates a Supabase magic link via the Admin API, opens it in headless
 * Playwright so `@supabase/ssr` sets the exact session cookies, and prints
 * the formatted `Cookie` header string to stdout for DAST tools (ZAP/Nuclei).
 *
 * Required env vars:
 *   DAST_SUPABASE_URL
 *   DAST_SUPABASE_SERVICE_ROLE_KEY
 *   DAST_TEST_EMAIL
 *   TARGET_URL
 */

import { createClient } from '@supabase/supabase-js';
import { chromium } from '@playwright/test';

const {
  DAST_SUPABASE_URL,
  DAST_SUPABASE_SERVICE_ROLE_KEY,
  DAST_TEST_EMAIL,
  TARGET_URL,
} = process.env;

if (
  !DAST_SUPABASE_URL ||
  !DAST_SUPABASE_SERVICE_ROLE_KEY ||
  !DAST_TEST_EMAIL ||
  !TARGET_URL
) {
  console.error(
    'Missing required env vars: DAST_SUPABASE_URL, DAST_SUPABASE_SERVICE_ROLE_KEY, DAST_TEST_EMAIL, TARGET_URL'
  );
  process.exit(1);
}

const normalizedTarget = TARGET_URL.replace(/\/+$/, '');
const supabase = createClient(DAST_SUPABASE_URL, DAST_SUPABASE_SERVICE_ROLE_KEY);

const { data, error } = await supabase.auth.admin.generateLink({
  type: 'magiclink',
  email: DAST_TEST_EMAIL,
  options: {
    redirectTo: `${normalizedTarget}/auth/callback`,
  },
});

if (error || !data?.properties?.action_link) {
  console.error('Failed to generate magic link:', error?.message || 'No action_link returned');
  process.exit(1);
}

const localCheck = await fetch(normalizedTarget).catch((err) => err);
if (localCheck instanceof Error) {
  console.error(`Target ${normalizedTarget} not reachable from Node:`, localCheck.message);
  process.exit(1);
}

const verifyRes = await fetch(data.properties.action_link, { redirect: 'manual' });
const location = verifyRes.headers.get('location');
if (!location) {
  console.error(`Supabase verify returned status ${verifyRes.status} with no Location header`);
  process.exit(1);
}
const locUrl = new URL(location, normalizedTarget);
console.error(`Supabase verify (${verifyRes.status}) redirected to: ${locUrl.origin}${locUrl.pathname}`);

const browser = await chromium.launch({
  headless: true,
  args: ['--host-resolver-rules=MAP localhost 127.0.0.1'],
});
try {
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(locUrl.toString(), {
    waitUntil: 'load',
    timeout: 30000,
  });

  await page.waitForURL(
    (url) =>
      url.pathname.startsWith('/dashboard') || url.pathname.startsWith('/admin'),
    { timeout: 20000 }
  );

  const cookies = await context.cookies(normalizedTarget);
  if (!cookies.length) {
    console.error('No session cookies captured after login.');
    process.exit(1);
  }

  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  process.stdout.write(cookieHeader);
} finally {
  await browser.close();
}
