import { ApiProperty } from '@nestjs/swagger';

export class NotificationItemDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: '미팅 알림', description: '알림 분류 (화면 표시용)' })
  type: string;

  @ApiProperty({ example: '이번주 미팅이 취소되었습니다.' })
  title: string;

  @ApiProperty({ example: '주간 미팅', nullable: true })
  body: string | null;

  @ApiProperty({ example: false })
  isRead: boolean;

  @ApiProperty({ example: '2026-12-04T03:31:00.000Z' })
  createdAt: Date;

  @ApiProperty({
    example: 'POST',
    nullable: true,
    description:
      '이동 대상 종류. POST: 게시글, SCHEDULE: 일정, EQUIPMENT_REQUEST: 비품 신청, LAB: 연구실, PAPER: 논문',
  })
  referenceType: string | null;

  @ApiProperty({
    example: 12,
    nullable: true,
    description: '이동 대상 ID (게시글/일정/비품 신청/연구실/논문 ID)',
  })
  referenceId: number | null;

  @ApiProperty({
    example: 3,
    nullable: true,
    description: '게시글 알림 클릭 시 이동할 카테고리 ID',
  })
  categoryId: number | null;

  @ApiProperty({
    example: 1,
    nullable: true,
    description: '관련 연구실 ID',
  })
  labId: number | null;
}

export class NotificationPageDto {
  @ApiProperty({
    type: Number,
    example: 82,
    nullable: true,
    description: '다음 페이지 요청 시 cursor로 보낼 값 (마지막 알림 id)',
  })
  nextCursor: number | null;

  @ApiProperty({ example: true })
  hasNext: boolean;
}

export class GetNotificationsResponseDto {
  @ApiProperty({ type: [NotificationItemDto] })
  notifications: NotificationItemDto[];

  @ApiProperty({ type: NotificationPageDto })
  page: NotificationPageDto;
}

export class UnreadNotificationCountDto {
  @ApiProperty({ example: 3, description: '읽지 않은 알림 개수' })
  unreadCount: number;
}
