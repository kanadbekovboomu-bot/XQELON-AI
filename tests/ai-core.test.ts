import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AIModelRouter, CoreNotConnectedError, listProviderSummaries } from '../ai-core/index.ts';

describe('ai-core foundation', () => {
  it('throws CoreNotConnectedError instead of simulating AI responses', async () => {
    const router = new AIModelRouter();
    await assert.rejects(
      async () => {
        await router.dispatch(
          { strategy: 'single', targetModelId: 'placeholder', timeoutMs: 5000 },
          { conversationId: 'conv_test1', modelId: 'placeholder', messages: [{ role: 'user', content: 'Hi' }] },
        );
      },
      (error: unknown) => {
        assert.ok(error instanceof CoreNotConnectedError);
        assert.equal(error.code, 'AI_CORE_NOT_CONNECTED');
        assert.equal(error.statusCode, 501);
        return true;
      },
    );
  });

  it('ignores template placeholder API keys in provider summaries', () => {
    const summaries = listProviderSummaries({
      GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
      OPENAI_API_KEY: '',
    });
    const gemini = summaries.find((p) => p.id === 'google-gemini');
    assert.ok(gemini);
    assert.equal(gemini.configured, false);
    assert.equal(gemini.enabled, false);
  });

  it('reports configured boolean without exposing secret value', () => {
    const secret = 'test-secret-value-12345';
    const summaries = listProviderSummaries({ GEMINI_API_KEY: secret });
    const serialized = JSON.stringify(summaries);
    assert.equal(serialized.includes(secret), false);
    const gemini = summaries.find((p) => p.id === 'google-gemini');
    assert.equal(gemini?.configured, true);
  });
});
