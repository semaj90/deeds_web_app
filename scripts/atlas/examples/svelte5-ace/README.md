# Svelte 5 documentation → ontology proposals → ACE preview

The example uses the repository's direct SvelteKit llms.txt capture and the
ATLASDOM ontology. The capture SHA-256 was checked against the accompanying
raw_checksum. Two exact UTF-8 byte spans nominate ATLASDOM:frontend.sveltekit.
These are lexical proposals, including the $state mention. They do not prove
a code symbol, a reviewed domain assignment, or an admitted ontology relation.

## Included

- example/svelte5-ace-proposal.json: two GATED ontology-linked tuple proposals,
  one RULES classification hint and an ACE v3 preview with a checksum.
- build-svelte5-ace-example.mjs: reproducible local generator using repository files.
- validate-svelte5-ace-example.mts: calls the actual repository Zod schemas and
  ACE verifier. Run in the repository environment.
- grammar-notes.patch: proposed documentation corrections against the fetched
  repository files. Review with git apply --check before applying.
- build-svelte5-ace-example.test.mjs: offline checksum and boundary tests.

## Run

From the repository root, with the archive extracted outside the repository,
replace EXAMPLE_DIR with its absolute path. Use a new output directory.

```bash
node --test "$EXAMPLE_DIR/build-svelte5-ace-example.test.mjs"
node "$EXAMPLE_DIR/build-svelte5-ace-example.mjs" . .tmp/atlas/svelte5-ace-preview-new
cd sveltekit-frontend
npx --no-install tsx "$EXAMPLE_DIR/validate-svelte5-ace-example.mts" .. ../.tmp/atlas/svelte5-ace-preview-new/svelte5-ace-proposal.json
```

The generator stops if the capture hash disagrees with its metadata. The
workspace_revision is a checksum of a two-file demo manifest, not an admitted
Parent Atlas workspace revision. The packet key is synthetic. The RULES score
is an indicator of a matched keyword, not a calibrated probability. No PageRank,
AST symbol IDs, vectors, or graph revisions are invented.

The offline tests passed. Full Zod verification was not run here because the
repository dependency environment is unavailable. Run it before using the
example in repository workflows. A schema pass does not establish source
authority or human review.

No database writes, queue operations, production admission, or training are
performed. The source capture is not bundled. The generator reads the existing
capture and metadata from the repository. For admission, separately bind the
actual workspace and source, review the ontology links and domain label, and
produce qualified graph evidence before calculating PageRank.
