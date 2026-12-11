import { describe, it, expect } from 'vitest';
import { isStartedConversation } from '../chat/ChatManager';
import type { Conversation } from '../types';

const base: Conversation = {
  id: 'c1', title: 'Conversa Sem Título', messages: [], createdAt: 0, updatedAt: 0,
  systemPrompt: '', settings: {},
};

describe('isStartedConversation', () => {
  it('chat vazio (não iniciado) não é exibido na lista', () => {
    expect(isStartedConversation(base)).toBe(false);
  });
  it('chat com mensagens é exibido', () => {
    expect(isStartedConversation({
      ...base,
      messages: [{ id: 'm1', role: 'user', content: 'oi', createdAt: 0 }],
    })).toBe(true);
  });
});
