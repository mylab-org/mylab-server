export const NOTIFICATION_TYPE = {
  MEETING: '미팅 알림',
  SCHEDULE: '일정 알림',
  NOTICE: '공지 알림',
  COMMENT: '댓글 알림',
} as const;

export const NOTIFICATION_REFERENCE = {
  POST: 'POST',
  SCHEDULE: 'SCHEDULE',
} as const;

export const NOTIFICATION_PAGE_SIZE = 20;
