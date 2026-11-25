/**
 * Task Quality & Deliverable Validation Utility
 *
 * Enforces quality standards for next-day planned tasks:
 * 1. Task Title cannot be vague or generic (e.g. "bug fix", "work", "testing").
 * 2. Task Description must have at least 40 words detailing scope and criteria.
 * 3. Title and Description must be semantically relevant to each other.
 * 4. Repetitive filler text or keyboard mash is detected and blocked.
 */

const VAGUE_TITLES = new Set([
  'work',
  'working',
  'task',
  'tasks',
  'testing',
  'test',
  'bug fix',
  'bugfix',
  'bug fixes',
  'fixes',
  'fixing bugs',
  'changes',
  'change',
  'update',
  'updates',
  'code',
  'coding',
  'dev',
  'development',
  'meeting',
  'client call',
  'call',
  'discussion',
  'misc',
  'miscellaneous',
  'general',
  'general work',
  'todo',
  'review',
  'frontend',
  'backend',
  'working on tickets',
  'tickets',
  'client tasks',
  'pending items',
]);

const COMMON_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'about',
  'some',
  'will',
  'have',
  'has',
  'had',
  'are',
  'was',
  'were',
  'been',
  'being',
  'not',
  'but',
  'can',
  'could',
  'should',
  'would',
  'all',
  'any',
  'each',
  'both',
  'few',
  'more',
  'most',
  'other',
  'over',
  'such',
  'only',
  'own',
  'same',
  'then',
  'too',
  'very',
  'via',
  'per',
  'is',
  'a',
  'an',
  'in',
  'on',
  'at',
  'by',
  'to',
  'of',
  'my',
  'your',
  'new',
  'old',
  'next',
  'daily',
  'weekly',
  'today',
  'tomorrow',
  'yesterday',
  'now',
  'later',
  'monthly',
  'day',
  'days',
  'time',
  'date',
  'hour',
  'hours',
  'minute',
  'minutes',
  'morning',
  'afternoon',
  'evening',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);

export const GENERIC_ACTION_WORDS = new Set([
  'test',
  'tests',
  'testing',
  'implement',
  'implementation',
  'build',
  'create',
  'add',
  'added',
  'adding',
  'update',
  'updates',
  'updated',
  'updating',
  'refactor',
  'refactoring',
  'fix',
  'fixes',
  'fixing',
  'fixed',
  'write',
  'writing',
  'make',
  'making',
  'code',
  'coding',
  'work',
  'working',
  'done',
  'task',
  'tasks',
  'tsk',
  'item',
  'items',
  'ticket',
  'tickets',
  'issue',
  'issues',
  'check',
  'checking',
  'checked',
  'demo',
  'sample',
  'example',
  'temp',
]);

const TECH_ACRONYMS = new Set([
  'sql', 'jwt', 'xml', 'xhr', 'npm', 'cctv', 'sdk', 'ssl', 'ssh', 'tls',
  'csv', 'svg', 'rsc', 'ssr', 'ssg', 'pr', 'cr', 'qa', 'ui', 'ux', 'db',
  'png', 'jpg', 'pdf', 'gif', 'txt', 'md', 'api', 'aws', 's3', 'url', 'urls',
]);

const ENGLISH_VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
const ENGLISH_CONSONANTS = new Set([
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm',
  'n', 'p', 'q', 'r', 's', 't', 'v', 'w', 'x', 'z',
]);

/**
 * Checks if a word is random keyboard mash or unstructured gibberish
 */
export function isGibberishWord(w: string): boolean {
  const word = w.toLowerCase().replace(/[^a-z]/g, '');
  if (word.length < 3) return false;
  if (TECH_ACRONYMS.has(word)) return false;

  // 1. Check for missing vowels in 3+ letter words
  let hasVowel = false;
  for (let i = 0; i < word.length; i++) {
    if (ENGLISH_VOWELS.has(word[i])) {
      hasVowel = true;
      break;
    }
  }
  if (!hasVowel) return true;

  // 2. Check for 5 or more consecutive consonants (unnatural in English words)
  let consonantCount = 0;
  for (let i = 0; i < word.length; i++) {
    if (ENGLISH_CONSONANTS.has(word[i])) {
      consonantCount++;
      if (consonantCount >= 5) return true;
    } else {
      consonantCount = 0;
    }
  }

  // 3. Check for 3 identical consecutive characters (e.g. "ffff", "jjhffd")
  for (let i = 0; i < word.length - 2; i++) {
    if (word[i] === word[i + 1] && word[i] === word[i + 2]) {
      return true;
    }
  }

  return false;
}

export interface TaskQualityResult {
  isValid: boolean;
  wordCount: number;
  minWordCount: number;
  titleError?: string;
  descriptionError?: string;
  relevanceError?: string;
}

export const MIN_DESCRIPTION_WORDS = 40;

export const TECHNICAL_DELIVERABLE_KEYWORDS = new Set([
  // Architecture & Code
  'api', 'apis', 'endpoint', 'endpoints', 'route', 'routes', 'controller', 'service', 'services',
  'component', 'components', 'module', 'modules', 'hook', 'hooks', 'state', 'props', 'dom',
  'page', 'pages', 'view', 'views', 'screen', 'screens', 'modal', 'modals', 'dialog', 'form', 'forms',
  'table', 'tables', 'card', 'cards', 'button', 'buttons', 'layout', 'responsive', 'css', 'html',
  'tailwind', 'style', 'styles', 'ui', 'ux', 'frontend', 'backend', 'fullstack', 'web', 'mobile',
  'app', 'application', 'server', 'client', 'middleware', 'auth', 'authentication', 'authorization',
  'login', 'signup', 'logout', 'token', 'tokens', 'jwt', 'oauth', 'session', 'cookie', 'cookies',
  'permission', 'permissions', 'role', 'roles', 'user', 'users', 'admin', 'profile', 'avatar',
  // Database & Storage
  'database', 'db', 'sql', 'query', 'queries', 'postgres', 'postgresql', 'mysql', 'mongodb', 'schema',
  'migration', 'migrations', 'model', 'models', 'index', 'indexes', 'composite', 'foreign',
  'primary', 'key', 'keys', 'crud', 'insert', 'update', 'delete', 'select', 'join', 'cache', 'redis',
  'storage', 's3', 'bucket', 'buckets', 'blob', 'upload', 'uploads', 'download', 'downloads', 'file', 'files',
  // Testing & Quality
  'test', 'tests', 'testing', 'unit', 'e2e', 'integration', 'vitest', 'jest', 'cypress', 'playwright',
  'mock', 'mocks', 'mocking', 'stub', 'stubs', 'spy', 'spies', 'assert', 'assertion', 'assertions',
  'coverage', 'qa', 'bug', 'bugs', 'fix', 'fixes', 'fixed', 'fixing', 'defect', 'defects', 'issue', 'issues',
  'error', 'errors', 'exception', 'exceptions', 'boundary', 'validation', 'validate', 'validating',
  'verified', 'verify', 'verifying', 'verification', 'check', 'checks', 'checking',
  // Process, PR & Infrastructure
  'pr', 'pull', 'request', 'branch', 'branches', 'commit', 'commits', 'merge', 'merging', 'git',
  'github', 'gitlab', 'pipeline', 'ci', 'cd', 'docker', 'container', 'containers', 'deploy', 'deployment',
  'build', 'compilation', 'compile', 'lint', 'eslint', 'prettier', 'typescript', 'types', 'interface',
  'interfaces', 'class', 'classes', 'function', 'functions', 'method', 'methods', 'algorithm',
  'refactor', 'refactoring', 'optimize', 'optimization', 'performance', 'latency', 'memory', 'leak',
  'async', 'await', 'promise', 'promises', 'callback', 'event', 'events', 'listener', 'listeners',
  'webhook', 'webhooks', 'cron', 'job', 'jobs', 'queue', 'queues', 'worker', 'workers', 'sync', 'syncing',
  'payload', 'response', 'header', 'headers', 'status', 'parameter', 'parameters', 'param', 'params',
  'config', 'configuration', 'env', 'environment', 'secret', 'secrets', 'package', 'packages', 'library',
  'dependency', 'dependencies', 'npm', 'yarn', 'pnpm', 'sdk', 'framework', 'nextjs', 'react',
  // Business Logic & Features
  'acceptance', 'criteria', 'scope', 'deliverable', 'deliverables', 'requirement', 'requirements',
  'spec', 'specification', 'specifications', 'workflow', 'feature', 'features', 'dashboard', 'report',
  'reports', 'metric', 'metrics', 'analytics', 'tracking', 'billing', 'invoice', 'invoices', 'payment',
  'payments', 'stripe', 'checkout', 'cart', 'order', 'orders', 'subscription', 'subscriptions',
  'notification', 'notifications', 'email', 'emails', 'sms', 'chat', 'message', 'messages', 'feed',
  'zoho', 'project', 'projects', 'crm', 'portal', 'wiki', 'docs', 'documentation', 'readme',
  'audit', 'log', 'logs', 'logging', 'debug', 'debugging', 'trace', 'tracing', 'investigate', 'investigation',
]);

export function countTechnicalKeywords(text: string): number {
  if (!text) return 0;
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  let count = 0;
  for (const w of words) {
    if (TECHNICAL_DELIVERABLE_KEYWORDS.has(w)) count++;
  }
  return count;
}

/**
 * Counts words by splitting on whitespace sequences, ignoring standalone bullet markers (•, -, *)
 */
export function countWords(text: string): number {
  if (!text || !text.trim()) return 0;
  return text.trim().split(/\s+/).filter((w) => /[a-zA-Z0-9]/.test(w)).length;
}

/**
 * Extracts meaningful keyword tokens from text (lowercase, alphanumeric, >2 chars, non-stopwords)
 */
export function extractKeywords(text: string): string[] {
  if (!text) return [];
  // Clean punctuation
  const cleaned = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const tokens = cleaned.split(/\s+/).filter((w) => w.length > 2 && !COMMON_STOP_WORDS.has(w));
  return Array.from(new Set(tokens));
}

/**
 * Validates planned task title and description quality
 */
export function validateTaskQuality(
  title: string,
  description: string,
  minWords = MIN_DESCRIPTION_WORDS
): TaskQualityResult {
  const cleanTitle = (title || '').trim();
  const cleanDesc = (description || '').trim();
  const wordCount = countWords(cleanDesc);

  const result: TaskQualityResult = {
    isValid: true,
    wordCount,
    minWordCount: minWords,
  };

  // 1. Task Title Validation
  if (!cleanTitle) {
    result.isValid = false;
    result.titleError = 'Task Title is compulsory.';
    return result;
  }

  const lowerTitle = cleanTitle.toLowerCase();
  if (VAGUE_TITLES.has(lowerTitle) || cleanTitle.length < 8) {
    result.isValid = false;
    result.titleError =
      'Task Title is too vague. Please specify the concrete feature, component, or bug being worked on.';
    return result;
  }

  const titleTokens = extractKeywords(cleanTitle);
  if (titleTokens.length < 2) {
    result.isValid = false;
    result.titleError =
      'Task Title must describe specific technical deliverables (e.g. "Implement user profile picture upload & API tests").';
    return result;
  }

  // Ensure title contains at least one concrete feature/deliverable domain token (not pure generic filler like "this is a task added for testing")
  const domainTokens = titleTokens.filter((tok) => !GENERIC_ACTION_WORDS.has(tok));
  if (domainTokens.length < 1) {
    result.isValid = false;
    result.titleError =
      'Task Title is too generic. Please specify the concrete feature, component, or module (e.g. "User profile upload & avatar endpoint").';
    return result;
  }

  // 2. Task Description Word Count Validation
  if (!cleanDesc) {
    result.isValid = false;
    result.descriptionError = `Task Description is compulsory and must contain at least ${minWords} words.`;
    return result;
  }

  if (wordCount < minWords) {
    result.isValid = false;
    result.descriptionError = `Task description has ${wordCount} words. At least ${minWords} words are required detailing technical deliverables, acceptance criteria, or endpoints.`;
    return result;
  }

  // 3. Gibberish & Random Keyboard-Mash Detection
  const rawWords = cleanDesc.trim().split(/\s+/).filter((w) => /[a-zA-Z0-9]/.test(w));
  const gibberishWords = rawWords.filter(isGibberishWord);
  if (gibberishWords.length >= 3 || (rawWords.length > 0 && gibberishWords.length / rawWords.length > 0.15)) {
    result.isValid = false;
    result.descriptionError =
      'Task Description contains unstructured random characters or gibberish. Please write genuine technical acceptance criteria in plain English.';
    return result;
  }

  // 4. Repetition / Filler Detection
  const descTokens = cleanDesc
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const uniqueTokens = new Set(descTokens);
  const uniqueRatio = descTokens.length > 0 ? uniqueTokens.size / descTokens.length : 0;

  if (uniqueRatio < 0.35) {
    result.isValid = false;
    result.descriptionError =
      'Task Description contains excessive repetitive words or filler text. Please provide genuine technical details.';
    return result;
  }

  // 5. Technical Scope & Engineering Deliverable Verification
  const technicalKeywordCount = countTechnicalKeywords(cleanDesc);
  if (technicalKeywordCount < 2) {
    result.isValid = false;
    result.descriptionError =
      'Task Description lacks technical scope or engineering deliverables. Please detail specific components, endpoints, database changes, acceptance criteria, or QA verification notes.';
    return result;
  }

  // 6. Relevance & Semantic Match between Title and Description
  // Strictly check domain tokens (never match on generic filler words like "task" or "test")
  const tokensToCheck = domainTokens;

  const hasDomainOverlap = tokensToCheck.some((tok) => {
    // Exact word or meaningful stem match (min 4 chars to prevent short preposition collisions)
    return descTokens.some((dTok) => {
      if (dTok === tok) return true;
      if (tok.length >= 4 && dTok.length >= 4) {
        const prefixLen = Math.min(4, Math.min(tok.length, dTok.length));
        return tok.slice(0, prefixLen) === dTok.slice(0, prefixLen);
      }
      return false;
    });
  });

  if (!hasDomainOverlap) {
    result.isValid = false;
    result.relevanceError =
      'Task Description does not appear relevant to the Task Title. Please ensure your technical scope directly elaborates on the planned title.';
    return result;
  }

  return result;
}
