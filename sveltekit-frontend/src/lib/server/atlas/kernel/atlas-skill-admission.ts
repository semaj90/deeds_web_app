import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AtlasKernelHostRequestKindSchema } from './atlas-kernel-session.js';

export const SkillNetworkAccessSchema = z.enum(['NONE', 'HOST_BRIDGE_ONLY', 'APPROVED_EXTERNAL']);
export const SkillFilesystemAccessSchema = z.enum(['NONE', 'READ_ONLY']);

export const AtlasSkillPermissionV1Schema = z.object({
  networkAccess: SkillNetworkAccessSchema,
  filesystemAccess: SkillFilesystemAccessSchema,
  subprocessExecution: z.boolean(),
  nativeExtensionAccess: z.boolean(),
  environmentSecretsAccess: z.boolean(),
  requiredGpuLibraries: z.array(z.string().min(1)).max(32),
  approvedExternalServices: z.array(z.string().min(1)).max(32),
}).strict();
export type AtlasSkillPermissionV1 = z.infer<typeof AtlasSkillPermissionV1Schema>;

export const AtlasSkillDependencyEntryV1Schema = z.object({
  name: z.string().regex(/^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/),
  version: z.string().min(1).max(128),
  artifactSha256: z.string().regex(/^[a-f0-9]{64}$/),
  packageType: z.enum(['PURE_PYTHON', 'NATIVE_EXTENSION']),
}).strict();
export type AtlasSkillDependencyEntryV1 = z.infer<typeof AtlasSkillDependencyEntryV1Schema>;

export const AtlasSkillDependencyManifestV1Schema = z.object({
  schema: z.literal('atlas.skill-dependency-manifest.v1'),
  pythonVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  platform: z.enum(['win32', 'linux', 'darwin']),
  packageManager: z.enum(['pip', 'uv', 'conda']),
  dependencyLockSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  dependencies: z.array(AtlasSkillDependencyEntryV1Schema).max(2048),
  manifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  producerRevision: z.string().min(1),
}).strict();
export type AtlasSkillDependencyManifestV1 = z.infer<typeof AtlasSkillDependencyManifestV1Schema>;

export const AtlasSkillStaticWriteFindingV1Schema = z.object({
  ruleId: z.string().min(1),
  path: z.string().min(1),
  line: z.number().int().positive(),
  excerpt: z.string().max(120),
}).strict();
export type AtlasSkillStaticWriteFindingV1 = z.infer<typeof AtlasSkillStaticWriteFindingV1Schema>;

export const AtlasSkillStaticWriteScanV1Schema = z.object({
  schema: z.literal('atlas.skill-static-write-scan.v1'),
  scannerRevision: z.literal('atlas-skill-write-patterns.v1'),
  sourceTreeSha256: z.string().regex(/^[a-f0-9]{64}$/),
  findings: z.array(AtlasSkillStaticWriteFindingV1Schema).max(10000),
  scanSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type AtlasSkillStaticWriteScanV1 = z.infer<typeof AtlasSkillStaticWriteScanV1Schema>;

export const AtlasSkillInstructionReviewV1Schema = z.object({
  schema: z.literal('atlas.skill-instruction-review.v1'),
  reviewerId: z.string().min(1).max(128),
  policyRevision: z.string().min(1).max(128),
  decision: z.enum(['APPROVED', 'REJECTED']),
  skillMdSha256: z.string().regex(/^[a-f0-9]{64}$/),
  sourceTreeSha256: z.string().regex(/^[a-f0-9]{64}$/),
  reviewSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type AtlasSkillInstructionReviewV1 = z.infer<typeof AtlasSkillInstructionReviewV1Schema>;

export const AtlasSkillAdmissionReceiptV1Schema = z.object({
  schema: z.literal('atlas.skill-admission-receipt.v1'),
  skillName: z.string().regex(/^[a-z][a-z0-9-]*$/),
  importName: z.string().regex(/^[a-z][a-z0-9_]*$/),
  skillRevision: z.string().min(1),
  packageRevision: z.string().min(1),
  skillMdSha256: z.string().regex(/^[a-f0-9]{64}$/),
  pyprojectSha256: z.string().regex(/^[a-f0-9]{64}$/),
  sourceTreeSha256: z.string().regex(/^[a-f0-9]{64}$/),
  dependencyLockSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  dependencyManifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  staticWriteScan: AtlasSkillStaticWriteScanV1Schema,
  instructionReview: AtlasSkillInstructionReviewV1Schema,
  declaredHostRequests: z.array(AtlasKernelHostRequestKindSchema).min(1),
  permissions: AtlasSkillPermissionV1Schema,
  lintPassed: z.boolean(),
  metadataPassed: z.boolean(),
  importPassed: z.boolean(),
  fixturePassed: z.boolean(),
  dependenciesResolved: z.boolean(),
  instructionReviewPassed: z.boolean(),
  approvedByHostPolicy: z.boolean(),
  admitted: z.boolean(),
  producerRevision: z.string().min(1),
}).strict().superRefine((value, ctx) => {
  const required = [
    value.lintPassed,
    value.metadataPassed,
    value.importPassed,
    value.fixturePassed,
    value.dependenciesResolved,
    value.instructionReviewPassed,
    value.approvedByHostPolicy,
  ];
  const shouldAdmit = required.every(Boolean);
  if (value.admitted !== shouldAdmit) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['admitted'],
      message: `admitted must equal all mandatory admission gates (${shouldAdmit})`,
    });
  }
  if (value.instructionReviewPassed !== (value.instructionReview.decision === 'APPROVED')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['instructionReviewPassed'],
      message: 'instructionReviewPassed must match the reviewed decision',
    });
  }
  if (value.permissions.networkAccess === 'APPROVED_EXTERNAL' && value.permissions.approvedExternalServices.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['permissions', 'approvedExternalServices'],
      message: 'APPROVED_EXTERNAL requires at least one approved external service',
    });
  }
});
export type AtlasSkillAdmissionReceiptV1 = z.infer<typeof AtlasSkillAdmissionReceiptV1Schema>;

export type SkillSourceFileV1 = { path: string; content: string | Uint8Array };

const SKILL_STATIC_WRITE_RULES: ReadonlyArray<{ ruleId: string; pattern: RegExp }> = [
  { ruleId: 'PY_OPEN_WRITE_MODE', pattern: /\bopen\s*\([^\n)]{0,240}(?:mode\s*=\s*)?["'][^"']*[wax+][^"']*["']/g },
  { ruleId: 'PY_PATH_MUTATION', pattern: /(?:\.write_text|\.write_bytes|\.unlink|\.rename|\.replace|\.mkdir|\.rmdir)\s*\(/g },
  { ruleId: 'PY_OS_MUTATION', pattern: /\bos\.(?:remove|unlink|rename|replace|mkdir|makedirs|rmdir|removedirs)\s*\(/g },
  { ruleId: 'PY_STORE_WRITE_API', pattern: /\.(?:upsert|insert|update|delete|put_object|upload_file|create_collection|bulk_write|commit|publish|xadd)\s*\(/g },
  { ruleId: 'PY_MUTATING_SQL_LITERAL', pattern: /\b(?:execute|executemany)\s*\(\s*(?:f)?["']\s*(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|MERGE)\b/gi },
  { ruleId: 'PY_SUBPROCESS_MUTATION', pattern: /\bsubprocess\.(?:run|Popen|call|check_call|check_output)\s*\([^\n)]{0,400}\b(?:git\s+(?:push|commit|reset|clean)|(?:rm|del|move|mv|rmdir|Remove-Item|DROP|TRUNCATE)\b)/gi },
];

/**
 * Lexical advisory only. Findings are review evidence, not a sandbox and not an
 * admission decision; dynamic calls, aliases, reflection and native code evade it.
 */
export function inspectSkillDirectWritePatternsV1(
  sourceFiles: readonly SkillSourceFileV1[],
): AtlasSkillStaticWriteFindingV1[] {
  const findings: AtlasSkillStaticWriteFindingV1[] = [];
  for (const file of sourceFiles) {
    const path = file.path.replaceAll('\\', '/');
    const source = typeof file.content === 'string'
      ? file.content
      : Buffer.from(file.content).toString('utf8');
    for (const { ruleId, pattern } of SKILL_STATIC_WRITE_RULES) {
      pattern.lastIndex = 0;
      for (const match of source.matchAll(pattern)) {
        const offset = match.index ?? 0;
        const line = source.slice(0, offset).split('\n').length;
        findings.push({
          ruleId,
          path,
          line,
          excerpt: (match[0] ?? '').replace(/\s+/g, ' ').slice(0, 120),
        });
      }
    }
  }
  return findings.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
}

function skillStaticWriteScanDigest(input: Omit<AtlasSkillStaticWriteScanV1, 'scanSha256'>): string {
  return sha256Bytes(JSON.stringify(input));
}

export function buildAtlasSkillStaticWriteScanV1(
  sourceFiles: readonly SkillSourceFileV1[],
): AtlasSkillStaticWriteScanV1 {
  const payload = {
    schema: 'atlas.skill-static-write-scan.v1' as const,
    scannerRevision: 'atlas-skill-write-patterns.v1' as const,
    sourceTreeSha256: hashSkillSourceTree(sourceFiles),
    findings: inspectSkillDirectWritePatternsV1(sourceFiles),
  };
  return AtlasSkillStaticWriteScanV1Schema.parse({
    ...payload,
    scanSha256: skillStaticWriteScanDigest(payload),
  });
}

function instructionReviewDigest(input: Omit<AtlasSkillInstructionReviewV1, 'reviewSha256'>): string {
  return sha256Bytes(JSON.stringify(input));
}

export function buildAtlasSkillInstructionReviewV1(input: {
  reviewerId: string;
  policyRevision: string;
  decision: AtlasSkillInstructionReviewV1['decision'];
  skillMd: string | Uint8Array;
  sourceFiles: readonly SkillSourceFileV1[];
}): AtlasSkillInstructionReviewV1 {
  const payload = {
    schema: 'atlas.skill-instruction-review.v1' as const,
    reviewerId: input.reviewerId,
    policyRevision: input.policyRevision,
    decision: input.decision,
    skillMdSha256: sha256Bytes(input.skillMd),
    sourceTreeSha256: hashSkillSourceTree(input.sourceFiles),
  };
  return AtlasSkillInstructionReviewV1Schema.parse({
    ...payload,
    reviewSha256: instructionReviewDigest(payload),
  });
}

export function sha256Bytes(content: string | Uint8Array): string {
  const hash = createHash('sha256');
  if (typeof content === 'string') hash.update(content, 'utf8');
  else hash.update(content);
  return hash.digest('hex');
}

function dependencyManifestDigest(input: Omit<AtlasSkillDependencyManifestV1, 'manifestSha256'>): string {
  const canonical = {
    schema: input.schema,
    pythonVersion: input.pythonVersion,
    platform: input.platform,
    packageManager: input.packageManager,
    dependencyLockSha256: input.dependencyLockSha256,
    dependencies: [...input.dependencies].sort((a, b) =>
      a.name.localeCompare(b.name) || a.version.localeCompare(b.version)),
    producerRevision: input.producerRevision,
  };
  return sha256Bytes(JSON.stringify(canonical));
}

export function buildAtlasSkillDependencyManifestV1(
  input: Omit<AtlasSkillDependencyManifestV1, 'schema' | 'manifestSha256'>,
): AtlasSkillDependencyManifestV1 {
  const dependencies = [...input.dependencies].sort((a, b) =>
    a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  if (new Set(dependencies.map((item) => item.name)).size !== dependencies.length) {
    throw new Error('ATLAS_SKILL_DEPENDENCY_DUPLICATE');
  }
  const payload = {
    schema: 'atlas.skill-dependency-manifest.v1' as const,
    ...input,
    dependencies,
  };
  return AtlasSkillDependencyManifestV1Schema.parse({
    ...payload,
    manifestSha256: dependencyManifestDigest(payload),
  });
}

export function skillDependencyManifestStillValid(
  manifest: AtlasSkillDependencyManifestV1,
): boolean {
  const parsed = AtlasSkillDependencyManifestV1Schema.parse(manifest);
  const { manifestSha256, ...payload } = parsed;
  return dependencyManifestDigest(payload) === manifestSha256;
}

/** Deterministic source-tree hash: normalized path order + path/content delimiters. */
export function hashSkillSourceTree(files: readonly SkillSourceFileV1[]): string {
  if (files.length === 0) throw new Error('skill source tree cannot be empty');
  const normalized = files.map((file) => ({
    path: file.path.replaceAll('\\', '/').replace(/^\.\//, ''),
    content: file.content,
  })).sort((a, b) => a.path.localeCompare(b.path));

  const seen = new Set<string>();
  const hash = createHash('sha256');
  for (const file of normalized) {
    if (!file.path || file.path.startsWith('../') || file.path.includes('/../')) {
      throw new Error(`invalid skill source path ${file.path}`);
    }
    if (seen.has(file.path)) throw new Error(`duplicate skill source path ${file.path}`);
    seen.add(file.path);
    const bytes = typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content);
    const pathBytes = Buffer.from(file.path, 'utf8');
    const length = Buffer.allocUnsafe(8);
    length.writeBigUInt64BE(BigInt(bytes.byteLength));
    hash.update(pathBytes);
    hash.update(Buffer.from([0]));
    hash.update(length);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

export function deriveSkillRevision(input: {
  skillMdSha256: string;
  pyprojectSha256: string;
  sourceTreeSha256: string;
  dependencyLockSha256?: string | null;
  dependencyManifestSha256: string;
  staticWriteScanSha256: string;
  instructionReviewSha256: string;
  permissions: AtlasSkillPermissionV1;
  declaredHostRequests: readonly z.infer<typeof AtlasKernelHostRequestKindSchema>[];
}): string {
  const canonical = JSON.stringify({
    declaredHostRequests: [...input.declaredHostRequests].sort(),
    dependencyLockSha256: input.dependencyLockSha256 ?? null,
    dependencyManifestSha256: input.dependencyManifestSha256,
    staticWriteScanSha256: input.staticWriteScanSha256,
    instructionReviewSha256: input.instructionReviewSha256,
    permissions: input.permissions,
    pyprojectSha256: input.pyprojectSha256,
    skillMdSha256: input.skillMdSha256,
    sourceTreeSha256: input.sourceTreeSha256,
  });
  return sha256Bytes(canonical);
}

export function buildAtlasSkillAdmissionReceipt(input: Omit<AtlasSkillAdmissionReceiptV1,
  'schema' | 'skillRevision' | 'admitted'> & { skillRevision?: string }): AtlasSkillAdmissionReceiptV1 {
  const skillRevision = input.skillRevision ?? deriveSkillRevision({
    skillMdSha256: input.skillMdSha256,
    pyprojectSha256: input.pyprojectSha256,
    sourceTreeSha256: input.sourceTreeSha256,
    dependencyLockSha256: input.dependencyLockSha256,
    dependencyManifestSha256: input.dependencyManifestSha256,
    staticWriteScanSha256: input.staticWriteScan.scanSha256,
    instructionReviewSha256: input.instructionReview.reviewSha256,
    permissions: input.permissions,
    declaredHostRequests: input.declaredHostRequests,
  });
  const admitted = [
    input.lintPassed,
    input.metadataPassed,
    input.importPassed,
    input.fixturePassed,
    input.dependenciesResolved,
    input.instructionReviewPassed,
    input.approvedByHostPolicy,
  ].every(Boolean);
  return AtlasSkillAdmissionReceiptV1Schema.parse({
    schema: 'atlas.skill-admission-receipt.v1',
    ...input,
    skillRevision,
    admitted,
  });
}

export function skillAdmissionStillValid(input: {
  receipt: AtlasSkillAdmissionReceiptV1;
  skillMd: string | Uint8Array;
  pyproject: string | Uint8Array;
  sourceFiles: readonly SkillSourceFileV1[];
  dependencyManifest: AtlasSkillDependencyManifestV1;
  dependencyLock?: string | Uint8Array | null;
}): boolean {
  const receipt = AtlasSkillAdmissionReceiptV1Schema.parse(input.receipt);
  if (!receipt.admitted) return false;
  if (deriveSkillRevision({
    skillMdSha256: receipt.skillMdSha256,
    pyprojectSha256: receipt.pyprojectSha256,
    sourceTreeSha256: receipt.sourceTreeSha256,
    dependencyLockSha256: receipt.dependencyLockSha256,
    dependencyManifestSha256: receipt.dependencyManifestSha256,
    staticWriteScanSha256: receipt.staticWriteScan.scanSha256,
    instructionReviewSha256: receipt.instructionReview.reviewSha256,
    permissions: receipt.permissions,
    declaredHostRequests: receipt.declaredHostRequests,
  }) !== receipt.skillRevision) return false;
  if (sha256Bytes(input.skillMd) !== receipt.skillMdSha256) return false;
  if (sha256Bytes(input.pyproject) !== receipt.pyprojectSha256) return false;
  if (hashSkillSourceTree(input.sourceFiles) !== receipt.sourceTreeSha256) return false;
  const currentInstructionReview = buildAtlasSkillInstructionReviewV1({
    reviewerId: receipt.instructionReview.reviewerId,
    policyRevision: receipt.instructionReview.policyRevision,
    decision: receipt.instructionReview.decision,
    skillMd: input.skillMd,
    sourceFiles: input.sourceFiles,
  });
  if (JSON.stringify(currentInstructionReview) !== JSON.stringify(receipt.instructionReview)) return false;
  const currentStaticWriteScan = buildAtlasSkillStaticWriteScanV1(input.sourceFiles);
  if (JSON.stringify(currentStaticWriteScan) !== JSON.stringify(receipt.staticWriteScan)) return false;
  if (!skillDependencyManifestStillValid(input.dependencyManifest)) return false;
  if (input.dependencyManifest.manifestSha256 !== receipt.dependencyManifestSha256) return false;
  const lockHash = input.dependencyLock == null ? null : sha256Bytes(input.dependencyLock);
  return lockHash === receipt.dependencyLockSha256 &&
    input.dependencyManifest.dependencyLockSha256 === receipt.dependencyLockSha256;
}

export type AtlasSkillAdmissionMaterialV1 = {
  receipt: AtlasSkillAdmissionReceiptV1;
  skillMd: string | Uint8Array;
  pyproject: string | Uint8Array;
  sourceFiles: readonly SkillSourceFileV1[];
  dependencyManifest: AtlasSkillDependencyManifestV1;
  dependencyLock?: string | Uint8Array | null;
};

/**
 * Verify the exact session skill set before a kernel process starts. This is
 * admission/revocation validation; it does not install packages or sandbox Python.
 */
export function validateAtlasSkillAdmissionSetV1(input: {
  expectedSkillNames: readonly string[];
  allowedHostRequests: readonly z.infer<typeof AtlasKernelHostRequestKindSchema>[];
  skills: readonly AtlasSkillAdmissionMaterialV1[];
  verifyHostApproval?: (receipt: AtlasSkillAdmissionReceiptV1) => boolean;
}): AtlasSkillAdmissionReceiptV1[] {
  const receipts: AtlasSkillAdmissionReceiptV1[] = [];
  const names = new Set<string>();
  const allowedRequests = new Set(input.allowedHostRequests);

  for (const material of input.skills) {
    const receipt = AtlasSkillAdmissionReceiptV1Schema.parse(material.receipt);
    if (names.has(receipt.skillName)) throw new Error('ATLAS_SKILL_ADMISSION_DUPLICATE');
    names.add(receipt.skillName);
    if (!receipt.admitted) throw new Error('ATLAS_SKILL_NOT_ADMITTED');
    if (!input.verifyHostApproval?.(receipt)) {
      throw new Error('ATLAS_SKILL_HOST_APPROVAL_UNVERIFIED');
    }
    if (!skillAdmissionStillValid({ ...material, receipt })) {
      throw new Error('ATLAS_SKILL_ADMISSION_STALE');
    }
    if (!receipt.declaredHostRequests.every((request) => allowedRequests.has(request))) {
      throw new Error('ATLAS_SKILL_HOST_REQUEST_NOT_IN_SESSION_CAPABILITIES');
    }
    receipts.push(receipt);
  }

  const expected = [...input.expectedSkillNames].sort();
  const admitted = [...names].sort();
  if (expected.length !== admitted.length || expected.some((name, index) => name !== admitted[index])) {
    throw new Error('ATLAS_SKILL_SESSION_SET_MISMATCH');
  }
  return receipts;
}
