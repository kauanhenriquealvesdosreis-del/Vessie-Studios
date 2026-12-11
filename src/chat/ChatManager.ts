import type { Conversation, ChatMessage, GenerationOptions } from '../types';
import { getAllConversations, putConversation, deleteConversation, getConversation } from '../storage/db';
import { uid, now } from '../utils/id';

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
