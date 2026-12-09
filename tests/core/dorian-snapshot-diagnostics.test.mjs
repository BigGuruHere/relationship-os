import test from 'node:test';
import assert from 'node:assert/strict';
import { describeDorianSnapshotFailure } from '../../src/lib/server/integrations/elevenlabs/dorianSnapshotFailure.mjs';

test('reports actionable publication, authentication and database failures', () => {
  assert.equal(describeDorianSnapshotFailure(new Error('[Relish control plane] Agent configuration is not published.')), 'Agent configuration is not published.');
  assert.equal(describeDorianSnapshotFailure(new Error('[Relish control plane] Configuration authentication failed (HTTP 401).')), 'Configuration authentication failed (HTTP 401).');
  assert.equal(describeDorianSnapshotFailure(new Error('[Relish config] Missing required environment variable: RELISH_CONTROL_PLANE_READ_TOKEN')), 'INVALID_CONTROL_PLANE_SETTING');
  assert.equal(describeDorianSnapshotFailure(Object.assign(new Error('private connection details'), { code: 'P2021' })), 'DATABASE_P2021');
});

test('redacts unrecognised messages and error codes', () => {
  assert.equal(describeDorianSnapshotFailure(new Error('[Relish control plane] private details')), 'UNEXPECTED_SYNC_ERROR');
  assert.equal(describeDorianSnapshotFailure(Object.assign(new Error('private details'), { code: 'private-value' })), 'UNEXPECTED_SYNC_ERROR');
});
