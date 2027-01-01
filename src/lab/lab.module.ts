import { Module } from '@nestjs/common';
import { LabService } from './lab.service.js';
import { LabController } from './lab.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { NotificationModule } from '../notification/notification.module.js';

@Module({
  imports: [PrismaModule, NotificationModule],
  providers: [LabService],
  controllers: [LabController],
})
export class LabModule {}
