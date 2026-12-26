import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CURRENT_STAGE_NUMBER,
  ROADMAP_STAGES,
  getRoadmapSummary,
} from '../shared/roadmap.ts';

describe('12-stage development roadmap', () => {
  it('defines exactly 12 sequential stages with honest Stage 6 statuses', () => {
    assert.equal(ROADMAP_STAGES.length, 12);
    assert.equal(CURRENT_STAGE_NUMBER, 6);

    ROADMAP_STAGES.forEach((stage, idx) => {
      assert.equal(stage.number, idx + 1);
      assert.ok(stage.title.length > 0);
      assert.ok(stage.summary.length > 0);
      assert.ok(stage.deliverables.length > 0);
    });

    assert.equal(ROADMAP_STAGES[0].status, 'completed');
    assert.equal(ROADMAP_STAGES[1].status, 'completed');
    assert.equal(ROADMAP_STAGES[2].status, 'completed');
    assert.equal(ROADMAP_STAGES[3].status, 'completed');
    assert.equal(ROADMAP_STAGES[4].status, 'completed');
    assert.equal(ROADMAP_STAGES[5].status, 'in_progress');
    for (const stage of ROADMAP_STAGES.slice(6)) {
      assert.equal(stage.status, 'planned');
    }
  });

  it('computes accurate summary counts', () => {
    const summary = getRoadmapSummary(ROADMAP_STAGES);
    assert.deepEqual(summary, {
      total: 12,
      completed: 5,
      inProgress: 1,
      planned: 6,
    });
  });
});
