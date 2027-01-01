import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { MessageResponseDto } from '../../common/dto/response/message.response.dto.js';
import {
  GetNotificationsResponseDto,
  UnreadNotificationCountDto,
} from '../dto/response/notification.response.dto.js';

export function ApiGetNotifications() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: '내 알림 목록',
      description:
        '로그인한 사용자의 인앱 알림을 최신순으로 조회. 클릭 이동용으로 referenceType, referenceId, categoryId, labId를 함께 반환.',
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      type: Number,
      description: '마지막으로 받은 알림 id (첫 페이지는 생략)',
    }),
    ApiResponse({ status: 200, description: '조회 성공', type: GetNotificationsResponseDto }),
    ApiResponse({ status: 401, description: '인증 실패' }),
  );
}

export function ApiGetUnreadNotificationCount() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: '읽지 않은 알림 개수',
      description: '헤더 뱃지에 표시할 미읽음 개수.',
    }),
    ApiResponse({ status: 200, description: '조회 성공', type: UnreadNotificationCountDto }),
    ApiResponse({ status: 401, description: '인증 실패' }),
  );
}

export function ApiReadNotification() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({ summary: '알림 읽음 처리' }),
    ApiParam({ name: 'notificationId', description: '알림 ID', type: Number }),
    ApiResponse({ status: 200, description: '처리 성공', type: MessageResponseDto }),
    ApiResponse({ status: 401, description: '인증 실패' }),
    ApiResponse({ status: 404, description: '알림 없음' }),
  );
}

export function ApiReadAllNotifications() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({ summary: '알림 모두 읽음 처리' }),
    ApiResponse({ status: 200, description: '처리 성공', type: MessageResponseDto }),
    ApiResponse({ status: 401, description: '인증 실패' }),
  );
}
