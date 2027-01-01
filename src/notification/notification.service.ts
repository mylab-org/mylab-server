import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CommonException } from '../common/exceptions/common.exception.js';
import { NOTIFICATION_ERROR } from './constants/notification.error.js';
import {
  NOTIFICATION_PAGE_SIZE,
  NOTIFICATION_REFERENCE,
} from './constants/notification.constant.js';
import {
  GetNotificationsResponseDto,
  NotificationItemDto,
  UnreadNotificationCountDto,
} from './dto/response/notification.response.dto.js';

export type CreateNotificationInput = {
  userIds: number[];
  type: string;
  title: string;
  body?: string | null;
  referenceId?: number | null;
  referenceType?: string | null;
};

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(private prisma: PrismaService) {}

  // 알림 저장 실패가 원래 작업(글 작성, 일정 취소 등)을 막지 않도록 호출측에서 사용
  async createMany(input: CreateNotificationInput): Promise<void> {
    const userIds = [...new Set(input.userIds)].filter((id) => Number.isInteger(id) && id > 0);
    if (userIds.length === 0) return;

    try {
      await this.prisma.notifications.createMany({
        data: userIds.map((userId) => ({
          user_id: BigInt(userId),
          type: input.type,
          title: input.title,
          body: input.body ?? null,
          reference_id: input.referenceId != null ? BigInt(input.referenceId) : null,
          reference_type: input.referenceType ?? null,
        })),
      });
    } catch (error) {
      this.logger.error('알림 저장 실패', error);
    }
  }

  async getNotifications(
    userId: number,
    cursor?: number,
    pageSize: number = NOTIFICATION_PAGE_SIZE,
  ): Promise<GetNotificationsResponseDto> {
    const rows = await this.prisma.notifications.findMany({
      where: {
        user_id: BigInt(userId),
        ...(cursor !== undefined && { id: { lt: BigInt(cursor) } }),
      },
      take: pageSize + 1,
      orderBy: { id: 'desc' },
    });

    const hasNext = rows.length > pageSize;
    const notifications = hasNext ? rows.slice(0, pageSize) : rows;
    const items = await this.attachNavigation(notifications);

    return {
      notifications: items,
      page: {
        nextCursor: hasNext ? Number(notifications[notifications.length - 1].id) : null,
        hasNext,
      },
    };
  }

  async getUnreadCount(userId: number): Promise<UnreadNotificationCountDto> {
    const unreadCount = await this.prisma.notifications.count({
      where: { user_id: BigInt(userId), is_read: false },
    });
    return { unreadCount };
  }

  async markAsRead(userId: number, notificationId: number): Promise<{ message: string }> {
    const notification = await this.prisma.notifications.findFirst({
      where: { id: BigInt(notificationId), user_id: BigInt(userId) },
      select: { id: true, is_read: true },
    });
    if (!notification) throw new CommonException(NOTIFICATION_ERROR.NOT_FOUND);

    if (!notification.is_read) {
      await this.prisma.notifications.update({
        where: { id: notification.id },
        data: { is_read: true },
      });
    }

    return { message: '알림을 읽음 처리했습니다.' };
  }

  async markAllAsRead(userId: number): Promise<{ message: string }> {
    await this.prisma.notifications.updateMany({
      where: { user_id: BigInt(userId), is_read: false },
      data: { is_read: true },
    });
    return { message: '모든 알림을 읽음 처리했습니다.' };
  }

  private async attachNavigation(
    rows: Array<{
      id: bigint;
      type: string;
      title: string;
      body: string | null;
      is_read: boolean;
      created_at: Date;
      reference_id: bigint | null;
      reference_type: string | null;
    }>,
  ): Promise<NotificationItemDto[]> {
    const postIds = rows
      .filter((row) => row.reference_type === NOTIFICATION_REFERENCE.POST && row.reference_id)
      .map((row) => row.reference_id as bigint);
    const scheduleIds = rows
      .filter((row) => row.reference_type === NOTIFICATION_REFERENCE.SCHEDULE && row.reference_id)
      .map((row) => row.reference_id as bigint);
    const requestIds = rows
      .filter(
        (row) => row.reference_type === NOTIFICATION_REFERENCE.EQUIPMENT_REQUEST && row.reference_id,
      )
      .map((row) => row.reference_id as bigint);
    const paperIds = rows
      .filter((row) => row.reference_type === NOTIFICATION_REFERENCE.PAPER && row.reference_id)
      .map((row) => row.reference_id as bigint);

    const posts =
      postIds.length === 0
        ? []
        : await this.prisma.posts.findMany({
            where: { id: { in: postIds } },
            select: {
              id: true,
              category_id: true,
              categories: { select: { lab_id: true } },
            },
          });
    const schedules =
      scheduleIds.length === 0
        ? []
        : await this.prisma.schedules.findMany({
            where: { id: { in: scheduleIds } },
            select: { id: true, lab_id: true },
          });
    const requests =
      requestIds.length === 0
        ? []
        : await this.prisma.equipment_requests.findMany({
            where: { id: { in: requestIds } },
            select: { id: true, lab_id: true },
          });
    const papers =
      paperIds.length === 0
        ? []
        : await this.prisma.papers.findMany({
            where: { id: { in: paperIds } },
            select: { id: true, lab_id: true },
          });

    const postMap = new Map(posts.map((post) => [post.id.toString(), post]));
    const scheduleMap = new Map(schedules.map((schedule) => [schedule.id.toString(), schedule]));
    const requestMap = new Map(requests.map((request) => [request.id.toString(), request]));
    const paperMap = new Map(papers.map((paper) => [paper.id.toString(), paper]));

    return rows.map((row) => {
      const referenceId = row.reference_id != null ? Number(row.reference_id) : null;
      let categoryId: number | null = null;
      let labId: number | null = null;

      if (row.reference_type === NOTIFICATION_REFERENCE.POST && row.reference_id) {
        const post = postMap.get(row.reference_id.toString());
        if (post) {
          categoryId = Number(post.category_id);
          labId = post.categories.lab_id != null ? Number(post.categories.lab_id) : null;
        }
      }

      if (row.reference_type === NOTIFICATION_REFERENCE.SCHEDULE && row.reference_id) {
        const schedule = scheduleMap.get(row.reference_id.toString());
        if (schedule) labId = Number(schedule.lab_id);
      }

      if (row.reference_type === NOTIFICATION_REFERENCE.EQUIPMENT_REQUEST && row.reference_id) {
        const request = requestMap.get(row.reference_id.toString());
        if (request) labId = Number(request.lab_id);
      }

      if (row.reference_type === NOTIFICATION_REFERENCE.PAPER && row.reference_id) {
        const paper = paperMap.get(row.reference_id.toString());
        if (paper) labId = Number(paper.lab_id);
      }

      if (row.reference_type === NOTIFICATION_REFERENCE.LAB && row.reference_id) {
        labId = Number(row.reference_id);
      }

      return {
        id: Number(row.id),
        type: row.type,
        title: row.title,
        body: row.body,
        isRead: row.is_read,
        createdAt: row.created_at,
        referenceType: row.reference_type,
        referenceId,
        categoryId,
        labId,
      };
    });
  }
}
