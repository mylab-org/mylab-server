/** 연구실 공지사항 카테고리 이름 */
export const NOTICE_CATEGORY_NAME = '공지사항';

/** 서비스(마이랩) 공지사항 카테고리 이름 */
export const SERVICE_NOTICE_CATEGORY_NAME = '마이랩 공지사항';

/** 공지 카테고리 여부 판별용 */
export const NOTICE_CATEGORY_NAMES = [NOTICE_CATEGORY_NAME, SERVICE_NOTICE_CATEGORY_NAME] as const;

/** 연구실 생성 시 기본으로 만들어지는 전용 게시판 */
export const DEFAULT_LAB_BOARD_CATEGORY = {
  name: '자유게시판',
  description: '연구실 구성원만 사용하는 게시판',
} as const;

/** 연구실 생성 시 기본으로 만들어지는 공지사항 게시판 */
export const DEFAULT_LAB_NOTICE_CATEGORY = {
  name: NOTICE_CATEGORY_NAME,
  description: '연구실 공지사항',
} as const;
