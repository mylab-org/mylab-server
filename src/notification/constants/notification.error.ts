import { HttpStatus } from '@nestjs/common';
import { ErrorInfo } from '../../common/exceptions/common.exception.js';

export const NOTIFICATION_ERROR_CODES = {
  NOT_FOUND: 'N001',
} as const;

export const NOTIFICATION_ERROR: Record<string, ErrorInfo> = {
  NOT_FOUND: {
    code: NOTIFICATION_ERROR_CODES.NOT_FOUND,
    message: '존재하지 않는 알림입니다.',
    status: HttpStatus.NOT_FOUND,
  },
};
