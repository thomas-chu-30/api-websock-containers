import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Server, Socket } from 'socket.io';
import { MockMessages, origins, port, RoomDto, RoomMessageDto } from '../../../libs/shared/src';
async function parse<T extends object>(type: new () => T, value: unknown): Promise<T | null> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const dto = plainToInstance(type, value);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return errors.length ? null : dto;
}
@WebSocketGateway({ cors: { origin: origins }, maxHttpBufferSize: 16384 })
class ChatGateway {
  @WebSocketServer() server!: Server;
  private readonly messages = new MockMessages();
  @SubscribeMessage('joinRoom')
  async join(@ConnectedSocket() client: Socket, @MessageBody() value: unknown) {
    const dto = await parse(RoomDto, value);
    if (!dto) return { ok: false, error: 'INVALID_PAYLOAD' };
    if (client.rooms.size >= 21 && !client.rooms.has('chat:' + dto.room)) return { ok: false, error: 'ROOM_LIMIT' };
    await client.join('chat:' + dto.room);
    return { ok: true, room: dto.room };
  }
  @SubscribeMessage('sendMessage')
  async send(@ConnectedSocket() client: Socket, @MessageBody() value: unknown) {
    const dto = await parse(RoomMessageDto, value);
    if (!dto) return { ok: false, error: 'INVALID_PAYLOAD' };
    if (!client.rooms.has('chat:' + dto.room)) return { ok: false, error: 'NOT_IN_ROOM' };
    const message = this.messages.add(dto, dto.room);
    this.server.to('chat:' + dto.room).emit('message', message);
    return { ok: true, message };
  }
}
@Controller()
class HealthController { @Get('health') health() { return { status: 'ok', service: 'websocket' }; } }
@Module({ controllers: [HealthController], providers: [ChatGateway] })
class WebsocketModule {}
async function bootstrap() {
  const app = await NestFactory.create(WebsocketModule);
  app.enableShutdownHooks();
  await app.listen(port(3001), '0.0.0.0');
}
bootstrap().catch(error => { console.error(error); process.exit(1); });
