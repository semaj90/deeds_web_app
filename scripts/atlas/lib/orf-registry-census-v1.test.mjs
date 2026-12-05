import test from 'node:test';
import assert from 'node:assert/strict';
import {censusOrfRegistrySources} from './orf-registry-census-v1.mjs';
const inputs={
 projectionSource:"export const ORF_AST_OBSERVATION_KINDS = ['FUNCTION_DECL','TYPE_ALIAS'] as const;",
 aggregationSource:"const astKinds = new Map([['function', 'FUNCTION_DECL'], ['enum', 'TYPE_ALIAS']]);",
 compilerSource:"function buildObservationFeatureRegistry() {} function observationFeatureChecksum() {}",
};
test('deterministic, unapproved candidate registry census',()=>{
 const a=censusOrfRegistrySources(inputs),b=censusOrfRegistrySources(inputs);
 assert.deepEqual(a,b);assert.equal(a.approved,false);assert.equal(a.registryArtifactPromoted,false);
 assert.equal(a.candidates.length,2);
});
test('unknown AST kind fails closed',()=>{
 const x={...inputs,aggregationSource:"const astKinds = new Map([['x','UNKNOWN_KIND']]);"};
 assert.throws(()=>censusOrfRegistrySources(x),/OUTSIDE_VOCABULARY/);
});
test('missing registry builder fails closed',()=>{
 assert.throws(()=>censusOrfRegistrySources({...inputs,compilerSource:''}),/BUILDER_NOT_VERIFIED/);
});
test('reads the shared AST kind crosswalk owner when aggregation delegates to it',()=>{
 const source=`export const ORF_AST_KIND_CROSSWALK_V1 = Object.freeze({\n function_declaration: 'FUNCTION_DECL',\n method_definition: 'FUNCTION_DECL',\n type_alias_declaration: 'TYPE_ALIAS',\n});`;
 const result=censusOrfRegistrySources({...inputs,aggregationSource:'import { mapAstGrepDeclarationToOrfKindV1 } from "./orf-ast-kind-crosswalk-v1.mjs";',crosswalkSource:source});
 assert.equal(result.mappingCount,3);
 assert.deepEqual(result.candidates.map(x=>x.astKind),['FUNCTION_DECL','TYPE_ALIAS']);
 assert.deepEqual(result.candidates[0].producerKinds,['function_declaration','method_definition']);
});
test('unknown shared-crosswalk AST kind fails closed',()=>{
 const crosswalkSource="export const ORF_AST_KIND_CROSSWALK_V1 = Object.freeze({ unknown_kind: 'NOT_IN_VOCABULARY' });";
 assert.throws(()=>censusOrfRegistrySources({...inputs,crosswalkSource}),/OUTSIDE_VOCABULARY/);
});
