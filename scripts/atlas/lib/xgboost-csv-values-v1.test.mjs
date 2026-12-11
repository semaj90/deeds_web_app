import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseNullableBooleanFeatureV1,
  parseNullableFiniteFeatureV1,
  xgboostCsvCellV1,
} from './xgboost-csv-values-v1.mjs';

test('missing and non-finite numeric features remain null', () => {
  for (const value of [null, undefined, '', '  ', 'NaN', 'Infinity', Number.NaN, Number.POSITIVE_INFINITY, true]) {
    assert.equal(parseNullableFiniteFeatureV1(value), null);
  }
  assert.equal(parseNullableFiniteFeatureV1('0'), 0);
  assert.equal(parseNullableFiniteFeatureV1(0.25), 0.25);
});

test('boolean feature decoding preserves false and refuses unknown spellings', () => {
  assert.equal(parseNullableBooleanFeatureV1(false), 0);
  assert.equal(parseNullableBooleanFeatureV1('false'), 0);
  assert.equal(parseNullableBooleanFeatureV1(true), 1);
  assert.equal(parseNullableBooleanFeatureV1('true'), 1);
  assert.equal(parseNullableBooleanFeatureV1('unknown'), null);
  assert.equal(parseNullableBooleanFeatureV1(null), null);
});

test('CSV renders unavailable values as empty cells and retains explicit zero', () => {
  assert.equal(xgboostCsvCellV1(null), '');
  assert.equal(xgboostCsvCellV1(undefined), '');
  assert.equal(xgboostCsvCellV1(0), '0.000000');
  assert.equal(xgboostCsvCellV1('0'), '"0"');
  assert.equal(xgboostCsvCellV1('a,"b"'), '"a,""b"""');
});
