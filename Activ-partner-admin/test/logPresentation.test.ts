import { expect, it } from 'vitest';
import { targetLabel } from '../src/pages/logs/logPresentation';

it.each([
  ['DELETE /api/v1/team/:id', 'success', 'Deleted team member'],
  ['DELETE /api/v1/team/:id', 'failed', 'Team member'],
  ['DELETE /api/v1/team/profile/avatar', 'success', 'Team member'],
  ['POST /api/v1/team', 'success', 'Team member'],
] as const)('labels %s (%s) without exposing an ID', (action, outcome, expected) => {
  expect(targetLabel({
    id: 'event', actor: null, createdAt: '', resource: 'team', action,
    targetId: '12345678-1234-1234-1234-123456789abc',
    details: { outcome, statusCode: null, decision: null },
  })).toBe(expected);
});
