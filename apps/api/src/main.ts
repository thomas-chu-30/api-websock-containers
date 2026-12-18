import 'reflect-metadata';
import { Body, Controller, Get, Module, Post, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MessageDto, MockMessages, origins, port, users } from '../../../libs/shared/src';
@Controller()
class ApiController {
  private readonly messages = new MockMessages();
  @Get('health') health() { return { status: 'ok', service: 'api' }; }
  @Get('users') users() { return users; }
  @Get('messages') list() { return this.messages.list(); }
  @Post('messages') create(@Body() body: MessageDto) { return this.messages.add(body); }
}
@Module({ controllers: [ApiController] })
class ApiModule {}
async function bootstrap() {
  const app = await NestFactory.create(ApiModule);
  app.enableCors({ origin: origins });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  await app.listen(port(3000), '0.0.0.0');
}
bootstrap().catch(error => { console.error(error); process.exit(1); });
