import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { digestEg2PacketRegistryV1 } from '../../sveltekit-frontend/src/lib/server/embedding/eg2-packet-representation-binding-v1.js';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const raw=readFileSync('.tmp/review/wave35-representation-bridge-audit-v1.json');
const {registry,registryDigest}=JSON.parse(raw.toString('utf8'));
const actual=digestEg2PacketRegistryV1(registry);
assert.equal(actual,registryDigest);
assert.equal(actual,proposeEg2RegistryRepresentationRevisionV1(registry));
assert.throws(()=>digestEg2PacketRegistryV1({...registry,output_dimensions:512}));
const receipt={schema:'atlas.wave35.eg2-packet-registry-parity.v1',
  inputSha256:createHash('sha256').update(raw).digest('hex'),registryRevision:actual,
  matchesExistingProjectionOwner:true,invalidDimensionRejected:true,writesPerformed:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-eg2-packet-registry-parity-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
