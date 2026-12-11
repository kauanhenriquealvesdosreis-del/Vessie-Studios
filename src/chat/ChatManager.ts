import type { Conversation, ChatMessage, GenerationOptions } from '../types';
import { getAllConversations, putConversation, deleteConversation, getConversation } from '../storage/db';
import { uid, now } from '../utils/id';

/** Compactação do histórico ENVIADO ao modelo (não altera o salvo): system + 1ª do usuário + cauda recente. */
export function compactHistory(messages: ChatMessage[], maxChars = 12000): ChatMessage[] {
  const total = messages.reduce((s, m) => s + m.content.length, 0);
  if (total <= maxChars) return messages;
  const system = messages.filter(m => m.role === 'system');
  const firstUser = messages.find(m => m.role === 'user');
  const tail: ChatMessage[] = [];
  let budget = maxChars;
  for (let i = messages.length - 1; i >= 0 && budget > 0; i--) {
    const m = messages[i];
    if (m.role === 'system' || m === firstUser) continue;
    budget -= m.content.length;
    if (budget < 0) break;
    tail.unshift(m);
  }
  const kept = [...system, ...(firstUser ? [firstUser] : [])];
  const merged: ChatMessage[] = [];
  for (const m of [...kept, ...tail]) if (!merged.some(x => x.id === m.id)) merged.push(m);
  merged.sort((a, b) => a.createdAt - b.createdAt);
  const note: ChatMessage = { id: 'compacted-note', role: 'system', content: '[Histórico anterior compactado para caber no contexto.]', createdAt: (firstUser?.createdAt || 0) + 1 };
  return [...system, note, ...merged.filter(m => m.role !== 'system')];
}

/** Uma conversa só "existe" para o usuário depois da primeira mensagem. */
export function isStartedConversation(c: Conversation): boolean {
  return (c.messages?.length || 0) > 0;
}

class ChatManagerImpl {
  private listeners = new Set<() => void>();
  subscribe(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private notify() { for (const fn of this.listeners) fn(); }

  async list(): Promise<Conversation[]> { return getAllConversations(); }
  async get(id: string) { return getConversation(id); }

  /** Remove conversas vazias (nunca iniciadas) herdadas de criações automáticas. */
  async cleanupEmptyConversations(): Promise<number> {
    const all = await getAllConversations();
    const empty = all.filter(c => !isStartedConversation(c));
    for (const c of empty) await deleteConversation(c.id);
    if (empty.length) this.notify();
    return empty.length;
  }

  async create(opts?: { modelId?: string; engineId?: string; systemPrompt?: string; settings?: GenerationOptions; folder?: string }): Promise<Conversation> {
    const c: Conversation = {
      id: uid('conv'),
      title: 'Conversa Sem Título',
      folder: opts?.folder,
      modelId: opts?.modelId,
      engineId: opts?.engineId,
      messages: [],
      createdAt: now(),
      updatedAt: now(),
      systemPrompt: opts?.systemPrompt || 'Você é um assistente útil, claro e objetivo.',
      settings: opts?.settings || { temperature: 0.7, topP: 0.95, maxTokens: 1024, stream: true },
    };
    await putConversation(c);
    this.notify();
    return c;
  }

  async save(c: Conversation) { c.updatedAt = now(); await putConversation(c); this.notify(); }

  async addMessage(convId: string, msg: Omit<ChatMessage, 'id' | 'createdAt'>): Promise<ChatMessage | null> {
    const c = await getConversation(convId);
    if (!c) return null;
    const message: ChatMessage = { ...msg, id: uid('msg'), createdAt: now() };
    c.messages.push(message);
    // auto title
    if (c.messages.filter(m => m.role === 'user').length === 1 && msg.role === 'user') {
      c.title = msg.content.slice(0, 48) + (msg.content.length > 48 ? '…' : '');
    }
    c.updatedAt = now();
    await putConversation(c);
    this.notify();
    return message;
  }

  async updateMessage(convId: string, messageId: string, patch: Partial<ChatMessage>) {
    const c = await getConversation(convId);
    if (!c) return;
    const m = c.messages.find(x => x.id === messageId);
    if (!m) return;
    Object.assign(m, patch);
    c.updatedAt = now();
    await putConversation(c);
    this.notify();
  }

  async deleteMessage(convId: string, messageId: string) {
    const c = await getConversation(convId);
    if (!c) return;
    c.messages = c.messages.filter(m => m.id !== messageId);
    c.updatedAt = now();
    await putConversation(c);
    this.notify();
  }

  async delete(id: string) { await deleteConversation(id); this.notify(); }

  async clearMessages(id: string) {
    const c = await getConversation(id);
    if (!c) return;
    c.messages = [];
    c.updatedAt = now();
    await putConversation(c);
    this.notify();
  }
}

export const chatManager = new ChatManagerImpl();
