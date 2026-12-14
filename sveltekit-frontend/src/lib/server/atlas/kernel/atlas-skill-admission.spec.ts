import { describe, expect, it } from 'vitest';
import {
  AtlasSkillAdmissionReceiptV1Schema,
  buildAtlasSkillInstructionReviewV1,
  buildAtlasSkillStaticWriteScanV1,
  buildAtlasSkillDependencyManifestV1,
  buildAtlasSkillAdmissionReceipt,
  hashSkillSourceTree,
  inspectSkillDirectWritePatternsV1,
  sha256Bytes,
  skillDependencyManifestStillValid,
  skillAdmissionStillValid,
  validateAtlasSkillAdmissionSetV1,
} from './atlas-skill-admission.js';

const permissions = {
  networkAccess: 'HOST_BRIDGE_ONLY' as const,
  filesystemAccess: 'NONE' as const,
  subprocessExecution: false,
  nativeExtensionAccess: false,
  environmentSecretsAccess: false,
  requiredGpuLibraries: [],
  approvedExternalServices: [],
};

function admittedFixture() {
  const skillMd = '# semantic-search\n';
  const pyproject = '[project]\nname="parent-atlas-skill-semantic-search"\n';
  const dependencyLock = 'ipython==9.1.0\n';
  const dependencyManifest = buildAtlasSkillDependencyManifestV1({
    pythonVersion: '3.13.5', platform: 'win32', packageManager: 'uv',
    dependencyLockSha256: sha256Bytes(dependencyLock),
    dependencies: [{ name: 'ipython', version: '9.1.0', artifactSha256: 'a'.repeat(64), packageType: 'PURE_PYTHON' }],
    producerRevision: 'test-sbom-v1',
  });
  const sourceFiles = [{ path: 'src/semantic_search/__init__.py', content: 'async def run(): pass\n' }];
  const staticWriteScan = buildAtlasSkillStaticWriteScanV1(sourceFiles);
  const instructionReview = buildAtlasSkillInstructionReviewV1({
    reviewerId: 'fixture-reviewer', policyRevision: 'skill-review-v1', decision: 'APPROVED',
    skillMd, sourceFiles,
  });
  return {
    skillMd,
    pyproject,
    dependencyLock,
    dependencyManifest,
    sourceFiles,
    staticWriteScan,
    receipt: buildAtlasSkillAdmissionReceipt({
      skillName: 'semantic-search',
      importName: 'semantic_search',
      packageRevision: '0.1.0',
      skillMdSha256: sha256Bytes(skillMd),
      pyprojectSha256: sha256Bytes(pyproject),
      sourceTreeSha256: hashSkillSourceTree(sourceFiles),
      dependencyLockSha256: sha256Bytes(dependencyLock),
      dependencyManifestSha256: dependencyManifest.manifestSha256,
      staticWriteScan,
      instructionReview,
      declaredHostRequests: ['RETRIEVE'],
      permissions,
      lintPassed: true,
      metadataPassed: true,
      importPassed: true,
      fixturePassed: true,
      dependenciesResolved: true,
      instructionReviewPassed: true,
      approvedByHostPolicy: true,
      producerRevision: 'test',
    }),
  };
}

describe('Atlas skill admission', () => {
  it('admits only when every mandatory gate is true', () => {
    const fixture = admittedFixture();
    expect(fixture.receipt.admitted).toBe(true);
  });

  it('keeps an unreviewed skill unadmitted even when it imports', () => {
    const skillMd = '# unsafe\n';
    const pyproject = '[project]\nname="x"\n';
    const sourceFiles = [{ path: 'src/x/__init__.py', content: 'def run(): return 1\n' }];
    const staticWriteScan = buildAtlasSkillStaticWriteScanV1(sourceFiles);
    const instructionReview = buildAtlasSkillInstructionReviewV1({
      reviewerId: 'fixture-reviewer', policyRevision: 'skill-review-v1', decision: 'REJECTED',
      skillMd, sourceFiles,
    });
    const dependencyManifest = buildAtlasSkillDependencyManifestV1({
      pythonVersion: '3.13.5', platform: 'win32', packageManager: 'uv',
      dependencyLockSha256: null, dependencies: [], producerRevision: 'test-sbom-v1',
    });
    const receipt = buildAtlasSkillAdmissionReceipt({
      skillName: 'unsafe-skill',
      importName: 'unsafe_skill',
      packageRevision: '0.1.0',
      skillMdSha256: sha256Bytes(skillMd),
      pyprojectSha256: sha256Bytes(pyproject),
      sourceTreeSha256: hashSkillSourceTree(sourceFiles),
      dependencyLockSha256: null,
      dependencyManifestSha256: dependencyManifest.manifestSha256,
      staticWriteScan,
      instructionReview,
      declaredHostRequests: ['RETRIEVE'],
      permissions,
      lintPassed: true,
      metadataPassed: true,
      importPassed: true,
      fixturePassed: true,
      dependenciesResolved: true,
      instructionReviewPassed: false,
      approvedByHostPolicy: true,
      producerRevision: 'test',
    });
    expect(receipt.admitted).toBe(false);
  });

  it('blocks session admission when any required lint, metadata, import, fixture, dependency, instruction, or host-policy gate fails', () => {
    const fixture = admittedFixture();
    const {
      schema: _schema,
      skillRevision: _skillRevision,
      admitted: _admitted,
      ...baseInput
    } = fixture.receipt;
    const gates = [
      'lintPassed',
      'metadataPassed',
      'importPassed',
      'fixturePassed',
      'dependenciesResolved',
      'instructionReviewPassed',
      'approvedByHostPolicy',
    ] as const;

    for (const gate of gates) {
      const gateInput = {
        ...baseInput,
        [gate]: false,
        ...(gate === 'instructionReviewPassed' ? {
          instructionReview: buildAtlasSkillInstructionReviewV1({
            reviewerId: 'fixture-reviewer',
            policyRevision: 'skill-review-v1',
            decision: 'REJECTED' as const,
            skillMd: fixture.skillMd,
            sourceFiles: fixture.sourceFiles,
          }),
        } : {}),
      };
      const failedReceipt = buildAtlasSkillAdmissionReceipt({
        ...gateInput,
      } as Omit<typeof fixture.receipt, 'schema' | 'skillRevision' | 'admitted'>);
      expect(failedReceipt.admitted, gate).toBe(false);
      expect(() => validateAtlasSkillAdmissionSetV1({
        expectedSkillNames: ['semantic-search'],
        allowedHostRequests: ['RETRIEVE'],
        skills: [{ ...fixture, receipt: failedReceipt }],
        verifyHostApproval: () => true,
      }), gate).toThrow('ATLAS_SKILL_NOT_ADMITTED');
    }
  });

  it('revokes admission when SKILL.md, pyproject, source tree, or lock changes', () => {
    const fixture = admittedFixture();
    expect(skillAdmissionStillValid({
      receipt: fixture.receipt,
      skillMd: fixture.skillMd,
      pyproject: fixture.pyproject,
      sourceFiles: fixture.sourceFiles,
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: fixture.dependencyLock,
    })).toBe(true);

    expect(skillAdmissionStillValid({
      receipt: fixture.receipt,
      skillMd: `${fixture.skillMd}\nchanged`,
      pyproject: fixture.pyproject,
      sourceFiles: fixture.sourceFiles,
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: fixture.dependencyLock,
    })).toBe(false);

    expect(skillAdmissionStillValid({
      receipt: fixture.receipt,
      skillMd: fixture.skillMd,
      pyproject: fixture.pyproject,
      sourceFiles: [{ path: 'src/semantic_search/__init__.py', content: 'async def run(): return 2\n' }],
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: fixture.dependencyLock,
    })).toBe(false);

    expect(skillAdmissionStillValid({
      receipt: fixture.receipt,
      skillMd: fixture.skillMd,
      pyproject: fixture.pyproject,
      sourceFiles: fixture.sourceFiles,
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: `${fixture.dependencyLock}#changed`,
    })).toBe(false);

    expect(skillAdmissionStillValid({
      receipt: { ...fixture.receipt, permissions: { ...permissions, filesystemAccess: 'READ_ONLY' } },
      skillMd: fixture.skillMd,
      pyproject: fixture.pyproject,
      sourceFiles: fixture.sourceFiles,
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: fixture.dependencyLock,
    })).toBe(false);

    expect(skillAdmissionStillValid({
      receipt: { ...fixture.receipt, declaredHostRequests: ['READ_ARTIFACT'] },
      skillMd: fixture.skillMd,
      pyproject: fixture.pyproject,
      sourceFiles: fixture.sourceFiles,
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: fixture.dependencyLock,
    })).toBe(false);

    expect(skillAdmissionStillValid({
      receipt: { ...fixture.receipt, instructionReview: { ...fixture.receipt.instructionReview, reviewerId: 'untrusted' } },
      skillMd: fixture.skillMd,
      pyproject: fixture.pyproject,
      sourceFiles: fixture.sourceFiles,
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: fixture.dependencyLock,
    })).toBe(false);

    expect(skillAdmissionStillValid({
      receipt: {
        ...fixture.receipt,
        staticWriteScan: {
          ...fixture.receipt.staticWriteScan,
          findings: [{ ruleId: 'FABRICATED', path: 'src/fake.py', line: 1, excerpt: 'write()' }],
        },
      },
      skillMd: fixture.skillMd,
      pyproject: fixture.pyproject,
      sourceFiles: fixture.sourceFiles,
      dependencyManifest: fixture.dependencyManifest,
      dependencyLock: fixture.dependencyLock,
    })).toBe(false);
  });

  it('requires explicit access declarations and rejects undeclared permission fields', () => {
    const fixture = admittedFixture();
    const { permissions: _permissions, ...withoutPermissions } = fixture.receipt;
    expect(() => AtlasSkillAdmissionReceiptV1Schema.parse(withoutPermissions)).toThrow();
    expect(() => AtlasSkillAdmissionReceiptV1Schema.parse({
      ...fixture.receipt,
      permissions: { ...permissions, cloudMetadataAccess: true },
    })).toThrow();
  });

  it('binds the session loaded-skill set to current admitted receipts and declared host requests', () => {
    const fixture = admittedFixture();
    const material = fixture;
    const receipts = validateAtlasSkillAdmissionSetV1({
      expectedSkillNames: ['semantic-search'],
      allowedHostRequests: ['RETRIEVE'],
      skills: [material],
      verifyHostApproval: (receipt) => receipt.approvedByHostPolicy && receipt.instructionReview.reviewerId === 'fixture-reviewer',
    });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.skillRevision).toBe(fixture.receipt.skillRevision);

    expect(() => validateAtlasSkillAdmissionSetV1({
      expectedSkillNames: [],
      allowedHostRequests: ['RETRIEVE'],
      skills: [material],
      verifyHostApproval: (receipt) => receipt.approvedByHostPolicy && receipt.instructionReview.reviewerId === 'fixture-reviewer',
    })).toThrow('ATLAS_SKILL_SESSION_SET_MISMATCH');

    expect(() => validateAtlasSkillAdmissionSetV1({
      expectedSkillNames: ['semantic-search'],
      allowedHostRequests: [],
      skills: [material],
      verifyHostApproval: (receipt) => receipt.approvedByHostPolicy && receipt.instructionReview.reviewerId === 'fixture-reviewer',
    })).toThrow('ATLAS_SKILL_HOST_REQUEST_NOT_IN_SESSION_CAPABILITIES');

    expect(() => validateAtlasSkillAdmissionSetV1({
      expectedSkillNames: ['semantic-search'],
      allowedHostRequests: ['RETRIEVE'],
      skills: [{ ...material, sourceFiles: [{ path: 'src/semantic_search/__init__.py', content: 'changed' }] }],
      verifyHostApproval: (receipt) => receipt.approvedByHostPolicy && receipt.instructionReview.reviewerId === 'fixture-reviewer',
    })).toThrow('ATLAS_SKILL_ADMISSION_STALE');

    expect(() => validateAtlasSkillAdmissionSetV1({
      expectedSkillNames: ['semantic-search'],
      allowedHostRequests: ['RETRIEVE'],
      skills: [material],
    })).toThrow('ATLAS_SKILL_HOST_APPROVAL_UNVERIFIED');
  });

  it('hashes source trees independently of input enumeration order', () => {
    const a = [
      { path: 'src/x/b.py', content: 'b' },
      { path: 'src/x/a.py', content: 'a' },
    ];
    const b = [...a].reverse();
    expect(hashSkillSourceTree(a)).toBe(hashSkillSourceTree(b));
  });

  it('creates an order-independent dependency manifest and rejects duplicate or altered content', () => {
    const common = {
      pythonVersion: '3.13.5',
      platform: 'linux' as const,
      packageManager: 'uv' as const,
      dependencyLockSha256: 'f'.repeat(64),
      producerRevision: 'test-sbom-v1',
    };
    const entries = [
      { name: 'numpy', version: '2.2.6', artifactSha256: '1'.repeat(64), packageType: 'NATIVE_EXTENSION' as const },
      { name: 'typing-extensions', version: '4.12.2', artifactSha256: '2'.repeat(64), packageType: 'PURE_PYTHON' as const },
    ];
    const manifest = buildAtlasSkillDependencyManifestV1({ ...common, dependencies: entries });
    const reordered = buildAtlasSkillDependencyManifestV1({ ...common, dependencies: [...entries].reverse() });
    expect(reordered.manifestSha256).toBe(manifest.manifestSha256);
    expect(skillDependencyManifestStillValid(manifest)).toBe(true);
    expect(skillDependencyManifestStillValid({ ...manifest, producerRevision: 'tampered' })).toBe(false);
    expect(() => buildAtlasSkillDependencyManifestV1({
      ...common,
      dependencies: [entries[0]!, entries[0]!],
    })).toThrow('ATLAS_SKILL_DEPENDENCY_DUPLICATE');
  });

  it('reports obvious direct-write patterns as advisory findings without changing admission', () => {
    const findings = inspectSkillDirectWritePatternsV1([{
      path: 'src\\skill.py',
      content: [
        'from pathlib import Path',
        'open("out.txt", "w")',
        'Path("out.json").write_text("x")',
        'cursor.execute("DELETE FROM records")',
        'subprocess.run("git push origin main")',
      ].join('\n'),
    }]);
    expect(findings.map((finding) => [finding.ruleId, finding.path, finding.line])).toEqual([
      ['PY_OPEN_WRITE_MODE', 'src/skill.py', 2],
      ['PY_PATH_MUTATION', 'src/skill.py', 3],
      ['PY_MUTATING_SQL_LITERAL', 'src/skill.py', 4],
      ['PY_SUBPROCESS_MUTATION', 'src/skill.py', 5],
    ]);
    expect(admittedFixture().receipt.admitted).toBe(true);
    expect(admittedFixture().receipt.staticWriteScan.findings).toEqual([]);
  });

  it('rejects duplicate and parent-traversal source paths', () => {
    expect(() => hashSkillSourceTree([
      { path: 'src/x/a.py', content: 'a' },
      { path: 'src/x/a.py', content: 'b' },
    ])).toThrow(/duplicate skill source path/);
    expect(() => hashSkillSourceTree([{ path: '../escape.py', content: 'x' }])).toThrow(/invalid skill source path/);
  });

  it('requires explicit external-service allowlisting for external network access', () => {
    const sourceFiles = [{ path: 'src/external_skill.py', content: 'def run(): return None\n' }];
    const skillMd = '# external skill\n';
    expect(() => buildAtlasSkillAdmissionReceipt({
      skillName: 'external-skill',
      importName: 'external_skill',
      packageRevision: '0.1.0',
      skillMdSha256: sha256Bytes(skillMd),
      pyprojectSha256: 'b'.repeat(64),
      sourceTreeSha256: hashSkillSourceTree(sourceFiles),
      dependencyLockSha256: null,
      dependencyManifestSha256: 'd'.repeat(64),
      staticWriteScan: buildAtlasSkillStaticWriteScanV1(sourceFiles),
      instructionReview: buildAtlasSkillInstructionReviewV1({
        reviewerId: 'fixture-reviewer', policyRevision: 'skill-review-v1', decision: 'APPROVED',
        skillMd, sourceFiles,
      }),
      declaredHostRequests: ['RETRIEVE'],
      permissions: {
        ...permissions,
        networkAccess: 'APPROVED_EXTERNAL',
        approvedExternalServices: [],
      },
      lintPassed: true,
      metadataPassed: true,
      importPassed: true,
      fixturePassed: true,
      dependenciesResolved: true,
      instructionReviewPassed: true,
      approvedByHostPolicy: true,
      producerRevision: 'test',
    })).toThrow(/requires at least one approved external service/);
  });
});
