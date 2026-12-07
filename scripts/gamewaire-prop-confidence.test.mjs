import assert from 'node:assert/strict';
import test from 'node:test';
import { propConfidence } from '../src/services/propConfidence.ts';

test('strong TD evidence can lift the strength score without a minimum floor', () => {
  const base = .33;
  const strong = propConfidence(base, [[.9, .35], [1, .20], [1, .15]]);
  const weak = propConfidence(base, [[.4, .35], [1, .20], [.1, .15]]);
  assert.ok(strong >= .70 && strong <= .90);
  assert.ok(weak < .50);
});

test('stronger exact-line results raise confidence and missing evidence is neutral', () => {
  assert.equal(propConfidence(.33, [[undefined, .35]]), .33);
  assert.ok(propConfidence(.50, [[.75, .15]]) > propConfidence(.50, [[.25, .15]]));
});
