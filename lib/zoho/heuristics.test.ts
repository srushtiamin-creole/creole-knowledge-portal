import { describe, it, expect } from 'vitest';
import { parseDurationToMinutes, parseZohoTimesheetHours, parseZohoCommentDate, extractPlannedMinutesFromTask } from './client';
import {
  calculateTimeAdherence,
  evaluateWorkAndCommentMatch,
  detectRepetitiveTask,
  getRollingWeekStartDate,
  buildWeeklyHistoricalTasks,
  resolveTaskRepetitionEvaluation,
  computeCompositeTaskScore,
  generateDynamicPerformanceSummary,
  detectPendingScope,
  calculateItemizedDeductions,
} from './heuristics';

describe('Zoho Heuristics Engine', () => {
  describe('calculateTimeAdherence (+5m / -30m Buffer)', () => {
    it('awards 10/10 score when task is 4 hours and user logs up to 4 hours 5 minutes (+5m buffer)', () => {
      // 4 hours = 240 mins, 4:05 = 245 mins (+5 mins)
      const result = calculateTimeAdherence(240, 245);
      expect(result.timeScore).toBe(10);
      expect(result.timeVarianceMinutes).toBe(5);
      expect(result.assessmentLabel).toBe('SLIGHT_OVERRUN_TOLERATED');
      expect(result.explanation).toContain('Full score (10/10) awarded');
    });

    it('awards 10/10 score when task is 4 hours and user logs down to 3 hours 30 minutes (-30m buffer)', () => {
      // 4 hours = 240 mins, 3:30 = 210 mins (-30 mins)
      const result = calculateTimeAdherence(240, 210);
      expect(result.timeScore).toBe(10);
      expect(result.timeVarianceMinutes).toBe(-30);
      expect(result.assessmentLabel).toBe('ON_TIME');
      expect(result.explanation).toContain('Full score (10/10) awarded');
    });

    it('awards 10/10 score when task is completed exactly on planned time', () => {
      const result = calculateTimeAdherence(120, 120);
      expect(result.timeScore).toBe(10);
      expect(result.timeVarianceMinutes).toBe(0);
      expect(result.assessmentLabel).toBe('ON_TIME');
    });

    it('penalizes early completion when gap exceeds 30 minutes (e.g. 4h task done in 3h 15m)', () => {
      // 4 hours = 240 mins, 3:15 = 195 mins (-45 mins variance, 15m beyond buffer)
      const result = calculateTimeAdherence(240, 195);
      expect(result.timeScore).toBeLessThan(10);
      expect(result.timeVarianceMinutes).toBe(-45);
      expect(result.assessmentLabel).toBe('UNEXPECTED_EARLY');
      expect(result.explanation).toContain('beyond the -30m buffer');
    });

    it('penalizes overdue task when overtime exceeds 5-minute buffer (e.g. 4h task took 4h 15m)', () => {
      // 4 hours = 240 mins, 4:15 = 255 mins (+15 mins variance, 10m beyond buffer)
      const result = calculateTimeAdherence(240, 255);
      expect(result.timeScore).toBeLessThan(10);
      expect(result.timeVarianceMinutes).toBe(15);
      expect(result.assessmentLabel).toBe('OVERDUE');
      expect(result.explanation).toContain('beyond the +5m buffer');
    });

    it('returns score 0 and NOT_LOGGED label when user has logged 0 minutes', () => {
      const result = calculateTimeAdherence(480, 0);
      expect(result.timeScore).toBe(0);
      expect(result.assessmentLabel).toBe('NOT_LOGGED');
      expect(result.explanation).toContain('No hours were logged');
    });
  });

  describe('evaluateWorkAndCommentMatch', () => {
    it('awards high score (>= 8.5/10) when comments match description and document completed work', () => {
      const desc = 'Implement Image Upload Validation and Review Server Settings';
      const comments = [
        'Added client-side image size validation and server-side MIME type checks. Configured upload limit to 10MB and tested edge cases. PR submitted.',
      ];

      const result = evaluateWorkAndCommentMatch(desc, comments);
      expect(result.workMatchScore).toBeGreaterThanOrEqual(8.5);
      expect(result.alignmentLabel).toBe('STRONG_ALIGNMENT');
      expect(result.explanation).toContain('strongly justify the description');
    });

    it('penalizes score to 0 when task description is provided but zero comments were logged', () => {
      const desc = 'Write unit tests for authentication endpoint';
      const result = evaluateWorkAndCommentMatch(desc, []);
      expect(result.workMatchScore).toBe(0);
      expect(result.alignmentLabel).toBe('NO_COMMENTS');
      expect(result.explanation).toContain('Score is 0');
    });

    it('penalizes score when comment is superficial (e.g. just "done")', () => {
      const desc = 'Refactor database models and add migration scripts';
      const result = evaluateWorkAndCommentMatch(desc, ['done']);
      expect(result.workMatchScore).toBeLessThanOrEqual(5.5);
      expect(result.alignmentLabel).toBe('WEAK_ALIGNMENT');
      expect(result.explanation).toContain('superficial');
    });

    it('penalizes score when comment simply copy-pastes description and appends "- Done" checklist markers', () => {
      const desc = 'Do Server (Ubuntu) Upgrade. Do php upgrade Update 3 plugins on live Testing on live.';
      const comments = [
        'Do Server (Ubuntu) Upgrade. - Done Do php upgrade - Done Update 3 plugins on live - 1 is done 2 are pending which are depnedent on key by client. Testing on live. - Done',
      ];

      const result = evaluateWorkAndCommentMatch(desc, comments);
      expect(result.workMatchScore).toBeLessThanOrEqual(5.0);
      expect(result.isChecklistComment).toBe(true);
      expect(result.isBriefDescription).toBe(true);
      expect(result.alignmentLabel).toBe('WEAK_ALIGNMENT');
      expect(result.explanation).toContain('mirror the task checklist with status indicators');
    });

    it('strictly penalizes verbatim copy-pasting of task description (Divyaraj case, <= 3.0/10)', () => {
      const desc = 'Implement OAuth2 authorization flow for Zoho Projects integration including refresh token rotation, error telemetry, and callback route handling with unit tests.';
      // User verbatim copy-pastes the description as the progress comment without adding any new explanation words
      const comments = [
        'Implement OAuth2 authorization flow for Zoho Projects integration including refresh token rotation, error telemetry, and callback route handling with unit tests.'
      ];

      const result = evaluateWorkAndCommentMatch(desc, comments, {
        taskName: 'OAuth2 Zoho Integration',
        plannedMinutes: 240,
        actualMinutes: 240,
      });

      expect(result.isVerbatimMirror).toBe(true);
      expect(result.workMatchScore).toBeLessThanOrEqual(3.0);
      expect(result.alignmentLabel).toBe('VERBATIM_COPY_PASTE');
      expect(result.explanation).toContain('copy-paste');
      expect(result.explanation).toContain('verbatim');
    });

    it('does not falsely classify narrative descriptive sentences containing "Completed" as checklist comments (Srushti case)', () => {
      const desc = 'Perform end-to-end testing of the complete task management workflow, starting from task creation through the user dashboard to ensure tasks are correctly added and synchronized with Zoho. Validate task details, parent task association, subtask creation, checklist handling, user mapping, and task status synchronization.';
      const comments = [
        'Performed end-to-end testing of the complete task management workflow, from task creation through the user dashboard to synchronization with Zoho. Validated task details, parent task association, subtask creation, checklist handling, user mapping, and task status synchronization. Tested the Admin evaluation workflow, covering task review, and daily evaluation generation. Executed end-to-end workflow verification across core user touchpoints. Verified performance evaluation insights, actionable improvement suggestions, and score computations. Executed end-to-end verification of the next day planning flow. Confirmed planned tasks are saved, synchronized to Zoho, and reflected in the dashboard. Completed post-deployment testing on the QA environment, confirming all end-to-end user journeys pass successfully.'
      ];

      const result = evaluateWorkAndCommentMatch(desc, comments, {
        taskName: 'End-to-End Task Addition, Evaluation Workflow Testing & Deployment',
        plannedMinutes: 480,
        actualMinutes: 449,
      });

      expect(result.isChecklistComment).toBe(false);
      expect(result.isVerbatimMirror).toBe(false);
      expect(result.workMatchScore).toBeGreaterThanOrEqual(8.0);
    });

    it('strictly penalizes score (<= 5.2/10) when extended duration task leaves deliverables pending with checklist markers (Navratan case)', () => {
      const desc = `Cash Free Integration
Gemstone for Every purpose detail page image change
S3 Bucket integration
check with anant sir about CTA Ai else will do video section changes for the 2-3 sections on the mobile and desktop different videos.`;

      const comments = [
        `Cash Free Integration - Added the plugin and configured , Testing is pending as there is some issue in cart cant go till the payment section. Gemstone for Every purpose detail page image change - Done S3 Bucket integration - Done check with anant sir about CTA Ai else will do video section changes for the 2-3 sections on the mobile and desktop different videos. - Pending (Instead did the mega menu discussed in todays meeting)
Note: 1Hr of meeting is logged in this task itself.`
      ];

      const result = evaluateWorkAndCommentMatch(desc, comments, {
        taskName: 'CTA for the Kundli and Gemstone suggestion (first need to confirm from Anant Sir. ) , Few feed back...',
        plannedMinutes: 480,
        actualMinutes: 479,
        userExperienceYears: 2,
        seniorityLevel: 'Junior',
        aiSubscriptions: [],
      });

      expect(result.workMatchScore).toBeLessThanOrEqual(5.2);
      expect(result.hasPendingScope).toBe(true);
      expect(result.hasMeetingLogged).toBe(true);
      expect(result.isChecklistComment).toBe(true);
      expect(result.isPartialDelivery).toBe(true);
      expect(result.alignmentLabel).toBe('PARTIAL_DELIVERY');
      expect(result.explanation).toContain('left pending or unverified');

      const dynSummary = generateDynamicPerformanceSummary({
        taskDescription: desc,
        comments,
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: result.workMatchScore,
        seniorityLevel: 'Junior',
        userExperienceYears: 2,
        isQAReview: true,
      });

      expect(dynSummary.whereLacked).toContain('pending or unverified');
      expect(dynSummary.improvementItems.some(i => i.includes('Pending Deliverables') || i.includes('Pending'))).toBe(true);
      expect(dynSummary.improvementItems.some(i => i.toLowerCase().includes('meeting'))).toBe(true);
    });

    it('does not penalize architectural roadmap notes (e.g. "remain deferred") when current deliverables are fully completed and tested', () => {
      const desc = 'Will continue developing the project-scoped searchable library for Meridian, supporting document uploads, text extraction, full-text search, secure downloads, and item management. Will complete the Supabase storage migration and prepare the backend foundation for UI integration.';
      const comments = [
        '- Worked on MAS-302 to implement a centralized, project-scoped library for uploaded documents and horizon-scan items. - Implemented the database foundation in the hosted development environment, including default project folders, foundational and must-read tagging, and full-text search. - Built backend support for PDF, Word, PowerPoint, and plain-text uploads, including text extraction for searchable content. - Implemented secure download links and library item deletion. - Confirmed that legacy .doc and .ppt files can be stored but are not yet searchable; audio and video support remain deferred. - Completed Phase 2 storage, upload, download, and delete functionality, with local testing and API/extraction tests passing. - Verified that unauthenticated requests are rejected. - Documented the design decision that search results are not automatically saved to projects; analysts must explicitly link relevant items. - Ensured document text is excluded from edit history to avoid permanently duplicating confidential document content.',
      ];

      const result = evaluateWorkAndCommentMatch(desc, comments, {
        plannedMinutes: 240,
        actualMinutes: 257,
        userExperienceYears: 2,
        seniorityLevel: 'Mid',
      });

      expect(result.hasPendingScope).toBe(false);
      expect(result.isPartialDelivery).toBe(false);
      expect(result.workMatchScore).toBeGreaterThanOrEqual(9.0);
      expect(result.alignmentLabel).toBe('STRONG_ALIGNMENT');
    });

    it('penalizes score when task description is vague and brief (e.g. "Continue AI chatbot research")', () => {
      const desc = 'Continue AI chatbot research. Make home page section changes';
      const comments = ['Worked on chatbot and updated home page sections'];

      const result = evaluateWorkAndCommentMatch(desc, comments);
      expect(result.workMatchScore).toBeLessThanOrEqual(5.5);
      expect(result.isBriefDescription).toBe(true);
      expect(result.isBriefComment).toBe(true);
    });

    it('strictly gives 0.0 as score when description is completely missing even if comments exist', () => {
      const desc = '';
      const comments = [
        'Implemented the feature and resolved database query bottlenecks. All unit tests passing cleanly.',
      ];

      const result = evaluateWorkAndCommentMatch(desc, comments);
      expect(result.workMatchScore).toBe(0.0);
      expect(result.alignmentLabel).toBe('MISSING_TASK_DESCRIPTION');
      expect(result.isMissingDescription).toBe(true);
      expect(result.explanation).toContain('Task description is completely missing in Zoho Projects');
    });

    it('dynamically penalizes score when a Senior with Antigravity Pro logs inflated time', () => {
      const desc = 'Add form validation to 3 inputs on profile settings';
      const comments = ['Added regex validation for phone and zip code. Form updates properly.'];

      // Planned 4h (240m), Senior with Antigravity Pro benchmark is ~1.2h (72m), but logged 4.5h (270m)
      const result = evaluateWorkAndCommentMatch(desc, comments, {
        userExperienceYears: 6,
        seniorityLevel: 'Senior',
        aiSubscriptions: ['Antigravity Pro'],
        plannedMinutes: 240,
        actualMinutes: 270,
      });

      expect(result.timeReasonableness).toBeDefined();
      expect(result.timeReasonableness?.velocityLabel).toBe('TIME_INFLATED_FOR_AI_TIER');
      expect(result.timeReasonableness?.penalty).toBeGreaterThan(0);
      expect(result.workMatchScore).toBeLessThan(7.0);
    });

    it('awards velocity bonus when a Junior with Antigravity Pro delivers within benchmark', () => {
      const desc = 'Build responsive user profile card with badge components';
      const comments = [
        'Implemented card layout with Antigravity Pro assistance. Added Tailwind classes and wrote 4 unit tests.',
      ];

      // Planned 4h (240m), Junior with Antigravity Pro benchmark is ~3.5h, logged 3.2h (192m)
      const result = evaluateWorkAndCommentMatch(desc, comments, {
        userExperienceYears: 1,
        seniorityLevel: 'Junior',
        aiSubscriptions: ['Antigravity Pro'],
        plannedMinutes: 240,
        actualMinutes: 192,
      });

      expect(result.timeReasonableness).toBeDefined();
      expect(result.timeReasonableness?.velocityLabel).toBe('OPTIMAL');
      expect(result.timeReasonableness?.bonus).toBeGreaterThan(0);
      expect(result.workMatchScore).toBeGreaterThanOrEqual(9.0);
    });
  });

  describe('detectRepetitiveTask', () => {
    it('detects repetitive task when title and description are almost identical', () => {
      const historical = [
        {
          id: 'task-1',
          name: 'Fix UI alignment on user dashboard header',
          description: 'Adjust css padding and flex alignment for responsive cards',
        },
      ];

      const current = {
        name: 'Fix UI alignment on user dashboard header',
        description: 'Adjust padding and flex alignment on responsive cards',
      };

      const result = detectRepetitiveTask(current.name, current.description, historical);
      expect(result.isRepetitive).toBe(true);
      expect(result.similarityPct).toBeGreaterThanOrEqual(60);
      expect(result.matchedTaskId).toBe('task-1');
      expect(result.repetitionScore).toBeLessThan(10);
    });

    it('passes unique tasks with full score (10/10)', () => {
      const historical = [
        {
          id: 'task-1',
          name: 'Setup PostgreSQL migrations for user roles',
          description: 'Add RLS policies and indexes on auth users',
        },
      ];

      const current = {
        name: 'Implement OAuth callback handler for Zoho API',
        description: 'Store refresh token securely in encrypted vault',
      };

      const result = detectRepetitiveTask(current.name, current.description, historical);
      expect(result.isRepetitive).toBe(false);
      expect(result.repetitionScore).toBe(10);
      expect(result.matchedTaskId).toBeNull();
    });

    it('detects weekly repetition across days in a 7-day rolling window without penalizing the first occurrence', () => {
      expect(getRollingWeekStartDate('2026-11-25')).toBe('2026-11-19');
      expect(getRollingWeekStartDate('2026-12-02')).toBe('2026-11-26');

      const candidates = [
        {
          id: 't-old',
          zohoTaskId: 'z-old',
          projectId: 'p-1',
          projectName: 'CKP Portal',
          taskDate: '2026-11-10', // > 7 days ago -> ignored
          createdTime: '2026-11-10T09:00:00Z',
          name: 'Build user authentication and session handling',
          description: 'Implement middleware session refresh and route protection',
        },
        {
          id: 't-first',
          zohoTaskId: 'z-first',
          projectId: 'p-1',
          projectName: 'CKP Portal',
          taskDate: '2026-11-21', // within 7-day window
          createdTime: '2026-11-21T09:00:00Z',
          name: 'Build user authentication and session handling',
          description: 'Implement middleware session refresh and route protection',
        },
        {
          id: 't-queued',
          zohoTaskId: null,
          projectId: 'p-1',
          projectName: 'CKP Portal',
          taskDate: '2026-11-24',
          syncStatus: 'queued', // queued draft -> ignored
          name: 'Build user authentication and session handling',
          description: 'Implement middleware session refresh and route protection',
        },
        {
          id: 't-other-proj',
          zohoTaskId: 'z-other-proj',
          projectId: 'p-2',
          projectName: 'Other Project',
          taskDate: '2026-11-23',
          name: 'Build user authentication and session handling',
          description: 'Implement middleware session refresh and route protection',
        },
        {
          id: 't-repeat',
          zohoTaskId: 'z-repeat',
          projectId: 'p-1',
          projectName: 'CKP Portal',
          taskDate: '2026-11-25',
          createdTime: '2026-11-25T10:00:00Z',
          name: 'Build user authentication and session handling',
          description: 'Implement middleware session refresh and route protection',
        },
      ];

      // First occurrence on 2026-11-21 ignores 2026-11-10 (too old) and future 2026-11-25
      const firstEval = resolveTaskRepetitionEvaluation({
        currentTask: candidates[1],
        weeklyCandidates: candidates,
      });
      expect(firstEval.isRepetitive).toBe(false);
      expect(firstEval.repetitionScore).toBe(10);

      // Repeat occurrence on 2026-11-25 catches 2026-11-21 in same project & 7-day window and heals stale DB score
      const repeatHist = buildWeeklyHistoricalTasks(candidates[4], candidates);
      expect(repeatHist.map((h) => h.id)).toEqual(['z-first']);

      const repeatEval = resolveTaskRepetitionEvaluation({
        currentTask: candidates[4],
        weeklyCandidates: candidates,
        storedRepetitionScore: 100,
        storedIsRepetitive: false,
      });
      expect(repeatEval.isRepetitive).toBe(true);
      expect(repeatEval.repetitionSimilarityPct).toBeGreaterThanOrEqual(60);
      expect(repeatEval.matchedTaskId).toBe('z-first');
      expect(repeatEval.matchedTaskName).toBe('Build user authentication and session handling');
      expect(repeatEval.repetitionScore).toBeLessThan(10);
      expect(repeatEval.hasNewWeeklyRepetition).toBe(true);
    });
  });

  describe('computeCompositeTaskScore', () => {
    it('correctly calculates weighted score out of 10 with QA review bonus', () => {
      const score = computeCompositeTaskScore({
        timeScore: 9.0,
        commentQualityScore: 8.5,
        complexityScore: 8.0,
        repetitionScore: 10.0,
        isQAReview: true,
      });

      // 8.5*0.50 + 9.0*0.10 + 8.0*0.30 + 10.0*0.10 = 4.25 + 0.90 + 2.40 + 1.00 = 8.55 -> 8.6
      expect(score).toBe(8.6);
      expect(score).toBeLessThanOrEqual(10.0);
    });

    it('deducts points from composite score when status is not moved to QA review (e.g. In Progress or Backlog)', () => {
      const scoreWithoutQA = computeCompositeTaskScore({
        timeScore: 9.0,
        commentQualityScore: 8.5,
        complexityScore: 8.0,
        repetitionScore: 10.0,
        isQAReview: false,
      });

      // 8.55 - 1.0 (1.0 point deduction when not in QA review) = 7.55 -> 7.6
      expect(scoreWithoutQA).toBe(7.6);
    });

    it('does not deduct from composite overall score when task description is brief (deduction occurs on work score)', () => {
      const scoreWithBrief = computeCompositeTaskScore({
        timeScore: 9.0,
        commentQualityScore: 8.5,
        complexityScore: 8.0,
        repetitionScore: 10.0,
        isQAReview: true,
        isBriefDescription: true,
      });

      // Deduction occurs on the Score (work match) directly, not from composite overall score
      // 8.5*0.50 + 9.0*0.10 + 8.0*0.30 + 10.0*0.10 = 8.55 -> 8.6
      expect(scoreWithBrief).toBe(8.6);
    });

    it('returns 0.0 when both time and comments are zero (unlogged and no comments)', () => {
      const unloggedScore = computeCompositeTaskScore({
        timeScore: 0,
        commentQualityScore: 0,
        complexityScore: 6.0,
        repetitionScore: 10.0,
        isQAReview: false,
      });
      expect(unloggedScore).toBe(0.0);
    });
  });

  describe('generateDynamicPerformanceSummary', () => {
    it('generates non-repetitive performance summary without repeating numerical hours or variance', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: 'Implement audio chunking logic for interview transcription',
        comments: ['Implemented 30-second audio buffer with fallback to local storage. Unit tests verified.'],
        timeAssessmentLabel: 'OVERDUE',
        workMatchScore: 9.0,
        seniorityLevel: 'Senior',
        userExperienceYears: 5,
        aiSubscriptions: ['GitHub Copilot'],
        isQAReview: true,
      });

      // Does not repeat raw numerical hours or stats
      expect(summary.performanceSummary).not.toContain('mins');
      expect(summary.performanceSummary).toContain('Work was completed well with clear progress updates');
      expect(summary.performanceSummary.split('\n').length).toBeGreaterThanOrEqual(3);

      // Flags where user lacked based on overdue status
      expect(summary.whereLacked).toContain('Exceeded the scheduled delivery buffer');

      // Provides actionable advice factoring in active AI tools
      expect(summary.whereToImprove).toContain('GitHub Copilot');
      expect(summary.improvementItems.length).toBeGreaterThanOrEqual(2);
    });

    it('flags lack of progress comments when comments array is empty', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: 'Refactor database indexing',
        comments: [],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 0,
        seniorityLevel: 'Junior',
        userExperienceYears: 1,
      });

      expect(summary.whereLacked).toContain('Lacked progress comments');
      expect(summary.whereToImprove).toContain('Always log a brief technical wrap-up in Zoho');
    });

    it('flags checklist comments and vague descriptions with actionable guidance without mentioning word counts', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: 'Do Server (Ubuntu) Upgrade. Do php upgrade Update 3 plugins on live Testing on live.',
        comments: [
          'Do Server (Ubuntu) Upgrade. - Done Do php upgrade - Done Update 3 plugins on live - 1 is done 2 are pending which are depnedent on key by client. Testing on live. - Done',
        ],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 4.8,
        seniorityLevel: 'Mid',
        userExperienceYears: 3,
      });

      // Does not mention explicit word count numbers
      expect(summary.performanceSummary).not.toMatch(/\b\d+\s*words\b/i);
      expect(summary.whereLacked).not.toMatch(/\b\d+\s*words\b/i);
      expect(summary.whereToImprove).not.toMatch(/\b\d+\s*words\b/i);

      // Flags checklist and brief description specifically
      expect(summary.whereLacked).toContain('status markers');
      expect(summary.improvementItems.some((i) => i.includes('Explain Work Done Beyond Status Updates'))).toBe(true);
      expect(summary.improvementItems.some((i) => i.includes('Define Comprehensive Task Scope'))).toBe(true);

      // Instructs user on 40-50 words benchmark inside improvementItems only
      expect(summary.improvementItems.some((i) => i.includes('40–50 words') || i.includes('40-50 words'))).toBe(true);
      expect(summary.performanceSummary).not.toContain('40');
      expect(summary.whereLacked).not.toContain('40');
      expect(summary.whereToImprove).not.toContain('40');
    });

    it('flags completely missing description and informs user of 0.0 score', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: '',
        comments: ['Created lib/zoho/cache.ts with Redis TTL helper. Added error fallback. Tests pass.'],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 0.0,
        seniorityLevel: 'Mid',
        userExperienceYears: 3,
        complexityScore: 8.0,
        repetitionScore: 10.0,
      });

      expect(summary.whereLacked).toContain('Task description was completely missing in Zoho Projects');
      expect(summary.whereToImprove).toContain('Always provide clear task descriptions');
      expect(summary.improvementItems.some((i) => i.includes('Missing Task Description') && i.includes('Score was set to 0.0/10'))).toBe(true);
    });

    it('deducts 4 to 5 points directly from Score when description is very short (e.g. 5 words)', () => {
      const desc = 'Update user profile settings page.'; // 5 words
      const comments = [
        'Added multi-select dropdown for ai_subscriptions, added toggle for daily email digest, created Supabase schema migration 20261102_user_subs.sql, and validated inputs using Zod. Unit tests pass in profile.test.ts.',
      ];
      const result = evaluateWorkAndCommentMatch(desc, comments);
      expect(result.isBriefDescription).toBe(true);
      expect(result.descriptionDeduction).toBe(4.5);
      expect(result.workMatchScore).toBe(5.5); // 10.0 - 4.5 = 5.5
    });
  });

  describe('parseDurationToMinutes & Clock Conversion', () => {
    it('accurately parses 8.25 decimal hours to 495 minutes (8h 15m)', () => {
      expect(parseDurationToMinutes(8.25)).toBe(495);
      expect(parseDurationToMinutes('8.25')).toBe(495);
    });

    it('accurately parses colon duration strings like 08:15 and 8:15 to 495 minutes', () => {
      expect(parseDurationToMinutes('08:15')).toBe(495);
      expect(parseDurationToMinutes('8:15')).toBe(495);
    });

    it('preserves H.MM timesheet entries like 3.55 (235m) and 3.18 (198m)', () => {
      expect(parseDurationToMinutes(3.55)).toBe(235);
      expect(parseDurationToMinutes(3.18)).toBe(198);
    });

    it('correctly parses zero-hour decimal strings like 0.59 and 0.57 to exact minutes', () => {
      expect(parseDurationToMinutes('0.59')).toBe(59);
      expect(parseDurationToMinutes('0.57')).toBe(57);
      expect(parseDurationToMinutes('0.18')).toBe(18);
    });

    it('handles clean integers like 4 to 240 minutes and 0 to 0', () => {
      expect(parseDurationToMinutes(4)).toBe(240);
      expect(parseDurationToMinutes(0)).toBe(0);
      expect(parseDurationToMinutes(null)).toBe(0);
    });
  });

  describe('parseZohoTimesheetHours (Zoho H.MM format)', () => {
    it('accurately parses zero-hour entries like 0.59 (59m), 0.57 (57m), 0.17 (17m)', () => {
      expect(parseZohoTimesheetHours('0.59')).toBe(59);
      expect(parseZohoTimesheetHours('0.57')).toBe(57);
      expect(parseZohoTimesheetHours('0.17')).toBe(17);
      expect(parseZohoTimesheetHours('0.01')).toBe(1);
      expect(parseZohoTimesheetHours('0.00')).toBe(0);
      expect(parseZohoTimesheetHours('0.0')).toBe(0);
    });

    it('accurately parses full-hour entries like 7.50 (7h 50m = 470m) and 7.25 (7h 25m = 445m)', () => {
      expect(parseZohoTimesheetHours('7.50')).toBe(470);
      expect(parseZohoTimesheetHours('7.25')).toBe(445);
      expect(parseZohoTimesheetHours('4.01')).toBe(241);
      expect(parseZohoTimesheetHours('3.58')).toBe(238);
    });

    it('handles colon strings, integers, and nulls seamlessly', () => {
      expect(parseZohoTimesheetHours('0:59')).toBe(59);
      expect(parseZohoTimesheetHours('07:50')).toBe(470);
      expect(parseZohoTimesheetHours(4)).toBe(240);
      expect(parseZohoTimesheetHours(0)).toBe(0);
      expect(parseZohoTimesheetHours(null)).toBe(0);
      expect(parseZohoTimesheetHours(undefined)).toBe(0);
    });
  });

  describe('parseZohoCommentDate', () => {
    it('safely parses Indian/UK format date string "30-10-2026 07:10 PM" without throwing', () => {
      const iso = parseZohoCommentDate('30-10-2026 07:10 PM');
      expect(iso).toBeDefined();
      expect(iso).toContain('2026-10-30');
    });

    it('safely handles millisecond timestamps', () => {
      const timestamp = 1793361000000;
      const iso = parseZohoCommentDate(null, timestamp);
      expect(iso).toBe(new Date(timestamp).toISOString());
    });

    it('gracefully falls back to current time on empty or invalid inputs', () => {
      const iso = parseZohoCommentDate(null);
      expect(iso).toBeDefined();
      expect(new Date(iso).getTime()).toBeGreaterThan(0);
    });
  });

  describe('extractPlannedMinutesFromTask', () => {
    it('extracts planned minutes from explicit duration when present', () => {
      expect(extractPlannedMinutesFromTask('4:00', null, 'Some task')).toBe(240);
      expect(extractPlannedMinutesFromTask(2, null, 'Some task')).toBe(120);
    });

    it('extracts bracketed duration from task name when raw duration is 0 or missing', () => {
      expect(extractPlannedMinutesFromTask(0, null, 'Shelter pets detail page - [4 hours]')).toBe(240);
      expect(extractPlannedMinutesFromTask(null, null, 'Starting on service page - [2 hours ]')).toBe(120);
      expect(extractPlannedMinutesFromTask(0, null, 'Research on user role wise action in sign in and sign up - [2 hours]')).toBe(120);
      expect(extractPlannedMinutesFromTask(null, null, 'Working on the pricing page of a sailor [6.5 hours]')).toBe(390);
    });

    it('extracts suffix hours from task name when raw duration is 0', () => {
      expect(extractPlannedMinutesFromTask(0, null, 'Working on contact form validation  4 hrs')).toBe(240);
      expect(extractPlannedMinutesFromTask(null, null, 'Making a custom theme for sailor template  8hrs')).toBe(480);
    });

    it('defaults to 240 minutes (4 hours) when duration is completely missing', () => {
      expect(extractPlannedMinutesFromTask(null, null, 'Task with no specified duration')).toBe(240);
      expect(extractPlannedMinutesFromTask(0, null, '')).toBe(240);
    });
  });
  describe('detectPendingScope (Context-Aware Pending vs Roadmap)', () => {
    it('does not flag out-of-scope or roadmap deferral notes as pending', () => {
      const comment1 = 'Confirmed that legacy .doc and .ppt files can be stored but are not yet searchable; audio and video support remain deferred.';
      expect(detectPendingScope(comment1).hasPendingScope).toBe(false);

      const comment2 = 'Implemented core auth flow. Social logins are deferred to phase 2.';
      expect(detectPendingScope(comment2).hasPendingScope).toBe(false);

      const comment3 = 'Full search is working. Video indexing is out of scope for this milestone.';
      expect(detectPendingScope(comment3).hasPendingScope).toBe(false);
    });

    it('does not flag completed resolutions of past pending items', () => {
      const comment = 'Resolved all pending code review comments and verified responsive layouts across mobile devices.';
      expect(detectPendingScope(comment).hasPendingScope).toBe(false);

      const comment2 = 'Fixed pending auth bug reported by QA yesterday and completed testing.';
      expect(detectPendingScope(comment2).hasPendingScope).toBe(false);
    });

    it('strictly detects actual unfinished deliverables and checklist pending stamps', () => {
      const comment1 = '- Feature implementation: Done\n- Unit tests: Pending';
      expect(detectPendingScope(comment1).hasPendingScope).toBe(true);

      const comment2 = 'Testing is pending as there is some issue in cart cant go till payment.';
      expect(detectPendingScope(comment2).hasPendingScope).toBe(true);

      const comment3 = 'Could not complete the API integration due to missing staging credentials; will finish tomorrow.';
      expect(detectPendingScope(comment3).hasPendingScope).toBe(true);
    });
  });

  describe('Task Category, Testing Recognition & AI Subscription Improvements', () => {
    it('properly evaluates server OS and infrastructure upgrade tasks without demanding APIs or unit tests', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: 'Reviewed the Ubuntu OS upgrade requirements for GANP, as an OS upgrade is required before moving to the newer PHP version. Planned PHP upgrade from 8.3 to 8.5.12.',
        comments: [
          'Reviewed and completed the required OS and PHP upgrade activities for GANP and Animal Kingdom. Upgraded the server OS from Ubuntu 23.10 to Ubuntu 24.04.5 LTS, installed PHP 8.5.12 with required extensions, and restored Apache using the PHP 8.5 module. Also updated WordPress core to 7.1.4.'
        ],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 8.8,
        seniorityLevel: 'Senior',
        userExperienceYears: 5,
        aiSubscriptions: ['Antigravity Free'],
        isQAReview: true,
        complexityScore: 8.0,
      });

      expect(summary.performanceSummary).toContain('Work was done well with clear setup and system updates');
      expect(summary.performanceSummary).toContain('comments explain the work steps and testing done clearly');
      expect(summary.performanceSummary).not.toContain('code changes, APIs, or test coverage');
      expect(summary.improvementItems).not.toContain('Leverage AI Subscriptions (Antigravity Free): Accelerate implementation, debugging, and verification to stay within planned sprint timelines.');
      expect(summary.improvementItems).not.toContain('Task Complexity & Velocity Calibration: Complete routine tasks faster or add deeper implementation details.');
    });

    it('positively recognizes explicit testing and validation notes in comments', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: 'Implement user password reset flow with secure token validation',
        comments: ['Developed the reset token verification endpoint. Verified and smoke tested password update flow on staging server.'],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 8.5,
        seniorityLevel: 'Mid',
        userExperienceYears: 3,
        isQAReview: true,
      });

      expect(summary.performanceSummary).toContain('Testing was checked and verified.');
    });

    it('does not penalize or demand testing if testing is not mentioned', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: 'Configure webhook receiver endpoint and verify signature headers',
        comments: ['Implemented HMAC signature validation and payload logging in webhook service handler.'],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 7.5,
        seniorityLevel: 'Senior',
        userExperienceYears: 5,
        isQAReview: true,
      });

      // Retains experience-based guidance without demanding unit tests or APIs
      expect(summary.performanceSummary).toContain('Given 5+ years of experience, please add a few more details on what was changed and tested before closing.');
      expect(summary.performanceSummary).not.toContain('APIs, or test coverage');

      // Improvement items do not demand testing or unit test coverage
      const testingDemand = summary.improvementItems.find(i => /unit test|test coverage/i.test(i));
      expect(testingDemand).toBeUndefined();
    });

    it('omits AI subscription from improvement items when task is on time, but includes it when genuinely overdue', () => {
      const onTimeSummary = generateDynamicPerformanceSummary({
        taskDescription: 'Optimize SQL queries on dashboard analytics',
        comments: ['Added composite indexes on user_id and task_date. Query time reduced from 450ms to 28ms.'],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 9.0,
        seniorityLevel: 'Senior',
        userExperienceYears: 6,
        aiSubscriptions: ['GitHub Copilot'],
        isQAReview: true,
      });

      const onTimeAiImprovement = onTimeSummary.improvementItems.find(i => i.includes('Leverage AI Subscriptions'));
      expect(onTimeAiImprovement).toBeUndefined();

      const overdueSummary = generateDynamicPerformanceSummary({
        taskDescription: 'Optimize SQL queries on dashboard analytics',
        comments: ['Struggled with index locks and deadlocks during live migration.'],
        timeAssessmentLabel: 'OVERDUE',
        workMatchScore: 6.5,
        seniorityLevel: 'Senior',
        userExperienceYears: 6,
        aiSubscriptions: ['GitHub Copilot'],
        isQAReview: true,
      });

      const overdueAiImprovement = overdueSummary.improvementItems.find(i => i.includes('Leverage AI Subscriptions (GitHub Copilot)'));
      expect(overdueAiImprovement).toBeDefined();
    });

    it('does not mention or demand pull requests when no PR is provided', () => {
      const summary = generateDynamicPerformanceSummary({
        taskDescription: 'Investigate memory leak in WebSocket connection pool',
        comments: ['Profiled heap snapshots and identified unclosed event listeners in worker pool.'],
        timeAssessmentLabel: 'ON_TIME',
        workMatchScore: 8.0,
        seniorityLevel: 'Senior',
        userExperienceYears: 5,
        isQAReview: true,
      });

      expect(summary.performanceSummary).not.toContain('pull request');
      expect(summary.whereLacked).not.toContain('PR references');
      expect(summary.whereToImprove).not.toContain('link pull requests');
      const prImprovement = summary.improvementItems.find(i => /pull request|\bPR\b/i.test(i));
      expect(prImprovement).toBeUndefined();
    });
  });

  describe('calculateItemizedDeductions', () => {
    it('returns empty deductions when work is on time and fully substantiated', () => {
      const result = calculateItemizedDeductions({
        timeScore: 10,
        timeAssessmentLabel: 'ON_TIME',
        timeVarianceMinutes: 0,
        workMatchScore: 10.0,
        isMissingDescription: false,
        isBriefDescription: false,
        isVerbatimMirror: false,
        isChecklistComment: false,
        hasPendingScope: false,
        isPartialDelivery: false,
        isRepetitive: false,
      });

      expect(result.deductions).toHaveLength(0);
      expect(result.pointDeductions).toHaveLength(0);
    });

    it('itemizes deductions for overdue time variance', () => {
      const result = calculateItemizedDeductions({
        timeScore: 7.0,
        timeAssessmentLabel: 'OVERDUE',
        timeVarianceMinutes: 35,
        workMatchScore: 10.0,
      });

      expect(result.deductions.some(d => d.includes('-3.0 pts (Time)'))).toBe(true);
      expect(result.deductions.some(d => d.includes('+35m'))).toBe(true);
    });

    it('itemizes deductions for verbatim copy-pasting of description', () => {
      const result = calculateItemizedDeductions({
        timeScore: 10,
        timeAssessmentLabel: 'ON_TIME',
        timeVarianceMinutes: 0,
        workMatchScore: 3.0,
        isVerbatimMirror: true,
      });

      expect(result.deductions.some(d => d.includes('-7.0 pts (Comments)'))).toBe(true);
      expect(result.deductions.some(d => d.includes('copy-pastes task description'))).toBe(true);
    });

    it('itemizes deductions for missing task description', () => {
      const result = calculateItemizedDeductions({
        timeScore: 10,
        timeAssessmentLabel: 'ON_TIME',
        timeVarianceMinutes: 0,
        workMatchScore: 0.0,
        isMissingDescription: true,
      });

      expect(result.deductions.some(d => d.includes('-10.0 pts (Scope)'))).toBe(true);
      expect(result.deductions.some(d => d.includes('Task description is completely missing'))).toBe(true);
    });

    it('itemizes deductions for repetitive tasks', () => {
      const result = calculateItemizedDeductions({
        timeScore: 10,
        timeAssessmentLabel: 'ON_TIME',
        timeVarianceMinutes: 0,
        workMatchScore: 10.0,
        isRepetitive: true,
        repetitionSimilarityPct: 88,
      });

      expect(result.deductions.some(d => d.includes('-3.0 pts (Repetition)'))).toBe(true);
      expect(result.deductions.some(d => d.includes('88% similarity match'))).toBe(true);
    });
  });
});
