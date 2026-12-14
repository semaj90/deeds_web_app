import {
  AgenticFileMutationPlanV1Schema,
  type AgenticFileMutationPlanV1,
} from './atlas-kernel-session.js';
import {
  AtlasSkillAdmissionReceiptV1Schema,
  type AtlasSkillAdmissionReceiptV1,
} from './atlas-skill-admission.js';

export const PERSISTENT_PYTHON_IS_SANDBOX = false as const;

export function assertSkillNetworkRequestAllowed(input: {
  receipt: AtlasSkillAdmissionReceiptV1;
  targetService: string;
}): void {
  const receipt = AtlasSkillAdmissionReceiptV1Schema.parse(input.receipt);
  if (receipt.permissions.networkAccess !== 'APPROVED_EXTERNAL') {
    throw new Error(`SKILL_NETWORK_DENIED_BY_DEFAULT:${receipt.skillName}:${receipt.permissions.networkAccess}`);
  }
  if (!receipt.permissions.approvedExternalServices.includes(input.targetService)) {
    throw new Error(`SKILL_EXTERNAL_SERVICE_NOT_ALLOWLISTED:${input.targetService}`);
  }
}

export function assertHostCasPreventsCompromisedMutation(input: {
  plan: AgenticFileMutationPlanV1;
  liveFileChecksumSha256: string;
  validatorPassed: boolean;
}): AgenticFileMutationPlanV1 {
  const plan = AgenticFileMutationPlanV1Schema.parse(input.plan);
  if (plan.baseChecksumSha256 !== input.liveFileChecksumSha256) {
    throw new Error(`HOST_CAS_CHECKSUM_MISMATCH:${plan.targetPath}`);
  }
  if (!input.validatorPassed) {
    throw new Error(`HOST_VALIDATOR_GATE_FAILED:${plan.targetPath}`);
  }
  return plan;
}

export interface KernelOsIsolationProfileV1 {
  schema: 'atlas.kernel-os-isolation-profile.v1';
  platform: NodeJS.Platform;
  securitySandbox: false;
  pythonIsolatedModeFlag: '-I';
  windowsJobObjectKillOnClose: boolean;
  leastPrivilegeUserRequired: true;
  strippedCredentialKeys: readonly string[];
  unprovenSandboxClaims: false;
}

export function buildKernelOsIsolationProfileV1(
  platform: NodeJS.Platform = process.platform,
): KernelOsIsolationProfileV1 {
  return {
    schema: 'atlas.kernel-os-isolation-profile.v1',
    platform,
    securitySandbox: PERSISTENT_PYTHON_IS_SANDBOX,
    pythonIsolatedModeFlag: '-I',
    windowsJobObjectKillOnClose: platform === 'win32',
    leastPrivilegeUserRequired: true,
    strippedCredentialKeys: [
      'DATABASE_URL',
      'REDIS_PASSWORD',
      'GOOGLE_API_KEY',
      'TRACE_MCP_OPERATOR_TOKEN',
      'PYTHONPATH',
    ],
    unprovenSandboxClaims: false,
  };
}
