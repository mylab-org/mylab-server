import { Controller, Get, Param, ParseIntPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { User } from '../common/decoraters/user.decorator.js';
import {
  ApiGetNotifications,
  ApiGetUnreadNotificationCount,
  ApiReadAllNotifications,
  ApiReadNotification,
} from './docs/notification.swagger.js';
import { NotificationService } from './notification.service.js';

@ApiTags('알림')
@UseGuards(AccessTokenGuard)
@Controller('notifications')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @ApiGetNotifications()
  getNotifications(
    @User('userId') userId: number,
    @Query('cursor', new ParseIntPipe({ optional: true })) cursor?: number,
  ) {
    return this.notificationService.getNotifications(userId, cursor);
  }

  @Get('unread-count')
  @ApiGetUnreadNotificationCount()
  getUnreadCount(@User('userId') userId: number) {
    return this.notificationService.getUnreadCount(userId);
  }

  @Patch('read-all')
  @ApiReadAllNotifications()
  markAllAsRead(@User('userId') userId: number) {
    return this.notificationService.markAllAsRead(userId);
  }

  @Patch(':notificationId/read')
  @ApiReadNotification()
  markAsRead(
    @User('userId') userId: number,
    @Param('notificationId', ParseIntPipe) notificationId: number,
  ) {
    return this.notificationService.markAsRead(userId, notificationId);
  }
}
