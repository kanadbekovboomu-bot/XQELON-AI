import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isValidEntityId,
  sanitizeSingleLine,
  validateCreateMessage,
  validateRenameConversation,
  validateUpdateSettings,
} from '../shared/validation.ts';

describe('shared validation helpers', () => {
  it('validates entity IDs strictly', () => {
    assert.equal(isValidEntityId('conv_1234abcd'), true);
    assert.equal(isValidEntityId('msg-9999'), true);
    assert.equal(isValidEntityId('../etc/passwd'), false);
    assert.equal(isValidEntityId('a'), false);
    assert.equal(isValidEntityId(''), false);
  });

  it('sanitizes multiline strings cleanly', () => {
    assert.equal(sanitizeSingleLine('  Привет\n\tмир  ', 40), 'Привет мир');
  });

  it('rejects empty or oversized messages', () => {
    assert.equal(validateCreateMessage({ content: '   ' }).ok, false);
    assert.equal(validateCreateMessage({ content: 123 }).ok, false);
    const valid = validateCreateMessage({ content: 'Привет, XQELON AI' });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.value.content, 'Привет, XQELON AI');
    }
  });

  it('validates conversation rename payloads', () => {
    assert.equal(validateRenameConversation({ title: '' }).ok, false);
    const ok = validateRenameConversation({ title: '  Архитектура\nЭтап 1  ' });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.value.title, 'Архитектура Этап 1');
    }
  });

  it('validates user settings updates', () => {
    assert.equal(validateUpdateSettings({ theme: 'purple' }).ok, false);
    assert.equal(validateUpdateSettings({ defaultRoutingStrategy: 'random' }).ok, false);
    const ok = validateUpdateSettings({
      displayName: 'Аналитик',
      theme: 'dark',
      compactMode: true,
      defaultRoutingStrategy: 'failover',
    });
    assert.equal(ok.ok, true);
  });
});
