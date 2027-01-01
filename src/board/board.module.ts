import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { NotificationModule } from '../notification/notification.module.js';
import { BoardController } from './board.controller.js';
import { BoardService } from './board.service.js';

@Module({
  imports: [PrismaModule, NotificationModule],
  controllers: [BoardController],
  providers: [BoardService],
})
export class BoardModule {}
