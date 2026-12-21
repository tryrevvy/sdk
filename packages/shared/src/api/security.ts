import { z } from 'zod';
import { isoDateTimeSchema, tokenParamsSchema } from './common.js';

/** `https://github.com/{owner}/{repo}`: public GitHub only; `..` and encoded characters never match. */
export const SECURITY_REPO_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

export const securityRepoUrlSchema = z
  .string()
  .max(200)
  .regex(SECURITY_REPO_URL_RE, { message: 'Must be https://github.com/{owner}/{repo}.' })
  .refine((v) => !/\/\.{1,2}$/.test(v), { message: 'Must be a repository URL.' });

/** What a visitor sees. `rejected` never carries the reason; `stopped` means the Security program no longer pays. */
export const SECURITY_STATUSES = ['pending', 'approved', 'scanned', 'rejected', 'stopped'] as const;
export type SecurityStatus = (typeof SECURITY_STATUSES)[number];

/** The reviewed state stored per token. */
export const SECURITY_REVIEW_STATES = ['pending', 'approved', 'rejected'] as const;
export type SecurityReviewState = (typeof SECURITY_REVIEW_STATES)[number];

export const SECURITY_REPORT_KINDS = ['md', 'pdf'] as const;
export type SecurityReportKind = (typeof SECURITY_REPORT_KINDS)[number];

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** A visible report. The hashes are integrity values for the stored files, not links. */
export const securityReportSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  scannedAt: isoDateTimeSchema,
  uploadedAt: isoDateTimeSchema,
  mdSha256: sha256Schema,
  pdfSha256: sha256Schema.nullable(),
  hasPdf: z.boolean(),
});
export type SecurityReport = z.infer<typeof securityReportSchema>;

export const securityResponseSchema = z.object({
  status: z.enum(SECURITY_STATUSES),
  /**
   * The repo to link: set only while the review is approved and the repo is still the one that was reviewed. Null while it is
   * pending or rejected (the creator sees it in Manage), and when the repo moved to another owner.
   */
  repoUrl: z.string().nullable(),
  lastScanAt: isoDateTimeSchema.nullable(),
  reports: z.array(securityReportSchema),
});
export type SecurityResponse = z.infer<typeof securityResponseSchema>;

export const securityReportParamsSchema = z.object({ id: z.uuid() });
export const securityReportMetaParamsSchema = tokenParamsSchema.extend({ id: z.uuid() });
export const securityReportFileQuerySchema = z.object({ kind: z.enum(SECURITY_REPORT_KINDS).default('md') });

/** `GET /tokens/:token/security/manage`: the creator sees the reason; visitors never do. */
export const securityManageResponseSchema = z.object({
  state: z.enum(SECURITY_REVIEW_STATES),
  repoUrl: z.string(),
  reason: z.string().nullable(),
  /** True only after a reject: the creator may then change the repo. */
  canEditRepo: z.boolean(),
});
export type SecurityManageResponse = z.infer<typeof securityManageResponseSchema>;

export const securityRepoBodySchema = z.strictObject({ repoUrl: securityRepoUrlSchema });
export type SecurityRepoBody = z.infer<typeof securityRepoBodySchema>;

/** The repo as GitHub knows it: the ids guard against a repo that was renamed or re-created under the same name. */
export const securityRepoCheckResponseSchema = z.object({
  repoUrl: z.string(),
  owner: z.string(),
  repo: z.string(),
  repoId: z.number().int().positive(),
  ownerId: z.number().int().positive(),
});
export type SecurityRepoCheckResponse = z.infer<typeof securityRepoCheckResponseSchema>;

export const securityRepoSetResponseSchema = z.object({
  state: z.enum(SECURITY_REVIEW_STATES),
  repoUrl: z.string(),
});
export type SecurityRepoSetResponse = z.infer<typeof securityRepoSetResponseSchema>;
