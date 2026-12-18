import { IsIn, IsString, Length, Matches } from 'class-validator';
import { randomUUID } from 'node:crypto';
export const users = [{ id: 'user-1', name: 'Alice' }, { id: 'user-2', name: 'Bob' }];
export const origins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173').split(',').map(s => s.trim()).filter(Boolean);
export class MessageDto {
  @IsIn(['user-1', 'user-2']) userId!: string;
  @IsString() @Length(1, 500) @Matches(/\S/) text!: string;
}
export class RoomDto {
  @IsString() @Length(1, 64) @Matches(/^[a-zA-Z0-9_-]+$/) room!: string;
}
export class RoomMessageDto extends MessageDto {
  @IsString() @Length(1, 64) @Matches(/^[a-zA-Z0-9_-]+$/) room!: string;
}
export interface Message { id: string; userId: string; text: string; createdAt: string; room?: string }
export class MockMessages {
  private items: Message[] = [{ id: 'mock-1', userId: 'user-1', text: 'Hello from mock data', createdAt: '2026-01-01T00:00:00.000Z' }];
  list(): Message[] { return this.items.map(m => ({ ...m })); }
  add(input: MessageDto, room?: string): Message {
    const message: Message = { id: randomUUID(), userId: input.userId, text: input.text, createdAt: new Date().toISOString(), ...(room ? { room } : {}) };
    this.items.push(message);
    if (this.items.length > 1000) this.items.shift();
    return message;
  }
}
export function port(defaultPort: number): number {
  const value = Number(process.env.PORT ?? defaultPort);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid PORT');
  return value;
}
