/**
 * Generates a Supabase magic link via Admin API, verifies its hashed_token
 * using `@supabase/ssr` (`createServerClient`), and prints the exact
 * `sb-*-auth-token` Cookie header string to stdout for DAST tools (ZAP/Nuclei).
 *
 * Required env vars:
 *   DAST_SUPABASE_URL
 *   DAST_SUPABASE_ANON_KEY
 *   DAST_SUPABASE_SERVICE_ROLE_KEY
 *   DAST_TEST_EMAIL
 */

import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';

const {
  DAST_SUPABASE_URL,
  DAST_SUPABASE_ANON_KEY,
  DAST_SUPABASE_SERVICE_ROLE_KEY,
  DAST_TEST_EMAIL,
} = process.env;

if (
  !DAST_SUPABASE_URL ||
  !DAST_SUPABASE_ANON_KEY ||
  !DAST_SUPABASE_SERVICE_ROLE_KEY ||
  !DAST_TEST_EMAIL
) {
  console.error(
    'Missing required env vars: DAST_SUPABASE_URL, DAST_SUPABASE_ANON_KEY, DAST_SUPABASE_SERVICE_ROLE_KEY, DAST_TEST_EMAIL'
  );
  process.exit(1);
}

const adminClient = createClient(
  DAST_SUPABASE_URL,
  DAST_SUPABASE_SERVICE_ROLE_KEY
);

const { data: linkData, error: linkError } =
  await adminClient.auth.admin.generateLink({
    type: 'magiclink',
    email: DAST_TEST_EMAIL,
  });

const hashedToken = linkData?.properties?.hashed_token;
if (linkError || !hashedToken) {
  console.error(
    'Failed to generate magic link:',
    linkError?.message || 'No hashed_token returned'
  );
  process.exit(1);
}

const cookieStore = new Map();

const ssrClient = createServerClient(
  DAST_SUPABASE_URL,
  DAST_SUPABASE_ANON_KEY,
  {
    cookies: {
      getAll() {
        return Array.from(cookieStore.entries()).map(([name, value]) => ({
          name,
          value,
        }));
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          if (value) {
            cookieStore.set(name, value);
          } else {
            cookieStore.delete(name);
          }
        }
      },
    },
  }
);

const { data: verifyData, error: verifyError } = await ssrClient.auth.verifyOtp({
  token_hash: hashedToken,
  type: 'magiclink',
});

if (verifyError || !verifyData?.session) {
  console.error(
    'Failed to verify OTP for DAST cookie:',
    verifyError?.message || 'No session returned'
  );
  process.exit(1);
}

if (cookieStore.size === 0) {
  console.error('No session cookies captured from @supabase/ssr.');
  process.exit(1);
}

const cookieHeader = Array.from(cookieStore.entries())
  .map(([name, value]) => `${name}=${value}`)
  .join('; ');

process.stdout.write(cookieHeader);
