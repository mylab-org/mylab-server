import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CategoryItemDto,
  GetCategoryResponseDto,
} from './dto/response/get-category.response.dto.js';
import { CreateUpdateBoardRequest } from './dto/request/create-update-board.request.dto.js';
import { BOARD_ERROR } from './constants/board.error.js';
import {
  NOTICE_CATEGORY_NAMES,
  SERVICE_NOTICE_CATEGORY_NAME,
} from '../lab/constants/lab-board.constant.js';
import { NotificationService } from '../notification/notification.service.js';
import {
  NOTIFICATION_REFERENCE,
  NOTIFICATION_TYPE,
} from '../notification/constants/notification.constant.js';

@Injectable()
export class BoardService {
  constructor(
    private prisma: PrismaService,
    private notificationService: NotificationService,
  ) {}

  async getCategory(userId: number, labId: number): Promise<GetCategoryResponseDto> {
    const labWithMember = await this.prisma.labs.findUnique({
      where: { id: BigInt(labId) },
      include: {
        lab_members: {
          where: {
            user_id: BigInt(userId),
            left_at: null,
          },
        },
      },
    });

    // [구분 1] 연구실 자체가 존재하지 않는 경우
    if (!labWithMember) {
      throw new NotFoundException(BOARD_ERROR.LAB_NOT_FOUND);
    }

    // [구분 2] 연구실은 존재하지만, 내가 활성화된 멤버가 아닌 경우
    if (labWithMember.lab_members.length === 0) {
      throw new ForbiddenException(BOARD_ERROR.USER_NOT_FOUND);
    }

    const memberRole = labWithMember.lab_members[0].role;
    const canWriteLabNotice =
      memberRole === Role.PROFESSOR ||
      memberRole === Role.LAB_LEADER ||
      memberRole === Role.SUB_LEADER;

    const category = await this.prisma.board_categories.findMany({
      where: {
        OR: [{ lab_id: null }, { lab_id: BigInt(labId) }],
      },
      orderBy: {
        id: 'asc',
      },
    });

    return category.reduce(
      (acc, cur) => {
        const item: CategoryItemDto = {
          category_id: cur.id.toString(),
          category_name: cur.name,
          canWrite: this.resolveCategoryCanWrite(cur.name, cur.lab_id, canWriteLabNotice),
        };

        if (cur.lab_id === null) acc.service.push(item);
        else acc.lab.push(item);

        return acc;
      },
      { service: [], lab: [] } as GetCategoryResponseDto,
    );
  }

  private resolveCategoryCanWrite(
    categoryName: string,
    labId: bigint | null,
    canWriteLabNotice: boolean,
  ): boolean {
    const isNotice = (NOTICE_CATEGORY_NAMES as readonly string[]).includes(categoryName);
    if (!isNotice) return true; // 일반 게시판: 멤버면 작성 가능

    // 마이랩 공지(서비스): 어드민 전용
    if (labId === null || categoryName === SERVICE_NOTICE_CATEGORY_NAME) return false;

    // 연구실 공지: 교수/랩장/부랩장
    return canWriteLabNotice;
  }

  async getPost(userId: number, pid: number) {
    const post = await this.prisma.posts.findUnique({
      where: { id: BigInt(pid) },
      include: {
        author: {
          select: {
            id: true,
            name: true,
            degree: true,
            lab_members: {
              where: { left_at: null },
              take: 1,
              select: {
                labs: { select: { id: true, name: true } },
              },
            },
          },
        },
        _count: {
          select: { comments: true },
        },
        post_likes: {
          where: { user_id: BigInt(userId) },
          take: 1,
          select: { id: true },
        },
      },
    });

    if (!post) throw new NotFoundException(BOARD_ERROR.BOARD_NOT_FOUND);

    await this.chkUserAccessBoard(userId, Number(post.category_id));

    return {
      ...post,
      is_mine: post.author_id === BigInt(userId),
      author: post.is_anonymous
        ? { id: null, name: '익명', degree: null, lab_members: [] }
        : post.author,
    };
  }

  async getBoard(userId: number, categoryId: number, cursor?: number, pageSize: number = 20) {
    // 1. 게시판 접근 권한 확인
    await this.chkUserAccessBoard(userId, categoryId);

    // 2. 커서(마지막으로 받은 게시글 id)보다 오래된 게시글 조회
    //    앞에서 글이 추가/삭제되어도 다음 페이지가 밀리지 않도록 순번(offset) 대신 id 기준으로 자름
    const rows = await this.prisma.posts.findMany({
      where: {
        category_id: BigInt(categoryId),
        ...(cursor !== undefined && { id: { lt: BigInt(cursor) } }),
      },
      take: pageSize + 1, // 다음 페이지 존재 여부 확인용으로 1개 더 조회
      orderBy: { id: 'desc' },
      include: {
        author: {
          select: {
            id: true,
            name: true,
            degree: true,
            lab_members: {
              // <--- 이 부분이 DTO의 Transform에서 사용됨
              where: { left_at: null },
              take: 1,
              select: {
                labs: { select: { id: true, name: true } },
              },
            },
          },
        },
        _count: {
          select: { comments: true }, // 전체 댓글 개수만 따로 확인하고 싶을 때
        },
        post_likes: {
          where: { user_id: BigInt(userId) },
          take: 1,
          select: { id: true },
        },
      },
    });

    const hasNext = rows.length > pageSize;
    const posts = hasNext ? rows.slice(0, pageSize) : rows;

    return {
      posts: posts.map((post) => ({
        ...post,
        is_mine: post.author_id === BigInt(userId),
        author: post.is_anonymous
          ? { id: null, name: '익명', degree: null, lab_members: [] }
          : post.author,
      })),
      page: {
        nextCursor: hasNext ? Number(posts[posts.length - 1].id) : null,
        hasNext,
      },
    };
  }

  async createBoard(userId: number, categoryId: number, boardDto: CreateUpdateBoardRequest) {
    const category = await this.chkUserAccessBoard(userId, categoryId);
    const isNotice = (NOTICE_CATEGORY_NAMES as readonly string[]).includes(category.name);
    if (isNotice) {
      await this.chkNoticeWritePermission(userId, category.lab_id);
    }

    // 클라이언트가 목록 캐시에 바로 추가할 수 있도록 목록 조회(getBoard)와 같은 형태로 조회
    const post = await this.prisma.posts.create({
      data: {
        title: boardDto.title,
        content: boardDto.content,
        category_id: BigInt(categoryId),
        author_id: BigInt(userId),
        is_anonymous: isNotice ? false : (boardDto.isAnonymous ?? false),
      },
      include: {
        author: {
          select: {
            id: true,
            name: true,
            degree: true,
            lab_members: {
              where: { left_at: null },
              take: 1,
              select: {
                labs: { select: { id: true, name: true } },
              },
            },
          },
        },
        _count: {
          select: { comments: true },
        },
        post_likes: {
          where: { user_id: BigInt(userId) },
          take: 1,
          select: { id: true },
        },
      },
    });

    if (isNotice && category.lab_id !== null) {
      await this.notifyLabNotice(userId, category.lab_id, Number(post.id), post.title);
    }

    return {
      ...post,
      is_mine: true, // 방금 작성한 게시글이므로 항상 작성자 본인
      author: post.is_anonymous
        ? { id: null, name: '익명', degree: null, lab_members: [] }
        : post.author,
    };
  }

  private async notifyLabNotice(
    authorId: number,
    labId: bigint,
    postId: number,
    title: string,
  ): Promise<void> {
    const members = await this.prisma.lab_members.findMany({
      where: {
        lab_id: labId,
        left_at: null,
        user_id: { not: BigInt(authorId) },
      },
      select: { user_id: true },
    });

    await this.notificationService.createMany({
      userIds: members.map((member) => Number(member.user_id)),
      type: NOTIFICATION_TYPE.NOTICE,
      title: '새 공지가 등록되었습니다.',
      body: title,
      referenceId: postId,
      referenceType: NOTIFICATION_REFERENCE.POST,
    });
  }

  async updateBoard(userId: number, pid: number, boardDto: CreateUpdateBoardRequest) {
    const noticeCategory = await this.getNoticeCategoryByPostId(pid);
    if (noticeCategory) {
      await this.chkNoticeWritePermission(userId, noticeCategory.lab_id);
    } else {
      await this.chkUserPostAuthor(userId, pid);
    }

    // 2. 트랜잭션을 사용하여 게시글 수정 및 이미지 업데이트를 동시에 처리
    return this.prisma.$transaction(async (tx) => {
      // 2-1. 게시글 본문 수정 — 클라이언트가 목록 캐시를 교체할 수 있도록 목록 조회(getBoard)와 같은 형태로 조회
      const post = await tx.posts.update({
        where: { id: BigInt(pid) },
        data: {
          title: boardDto.title,
          content: boardDto.content,
          is_anonymous: noticeCategory ? false : boardDto.isAnonymous,
          updated_at: new Date(), // 수동 업데이트 (스키마 설정에 따라 생략 가능)
        },
        include: {
          author: {
            select: {
              id: true,
              name: true,
              degree: true,
              lab_members: {
                where: { left_at: null },
                take: 1,
                select: {
                  labs: { select: { id: true, name: true } },
                },
              },
            },
          },
          _count: {
            select: { comments: true },
          },
          post_likes: {
            where: { user_id: BigInt(userId) },
            take: 1,
            select: { id: true },
          },
        },
      });

      // 2-2. 이미지 업데이트 로직 (Img 배열이 존재할 경우)
      if (boardDto.Img) {
        // 기존 이미지 삭제 (전체 교체 방식)
        await tx.post_images.deleteMany({
          where: { post_id: BigInt(pid) },
        });

        // 새로운 이미지 등록
        if (boardDto.Img.length > 0) {
          await tx.post_images.createMany({
            data: boardDto.Img.map((url, index) => ({
              post_id: BigInt(pid),
              image_url: url,
              order: index,
            })),
          });
        }
      }

      return {
        ...post,
        is_mine: post.author_id === BigInt(userId),
        author: post.is_anonymous
          ? { id: null, name: '익명', degree: null, lab_members: [] }
          : post.author,
      };
    });
  }

  async deleteBoard(userId: number, pid: number) {
    const noticeCategory = await this.getNoticeCategoryByPostId(pid);
    if (noticeCategory) {
      await this.chkNoticeWritePermission(userId, noticeCategory.lab_id);
    } else {
      await this.chkUserPostAuthor(userId, pid);
    }

    // 2. 게시글 삭제 실행
    // 스키마에 onDelete: Cascade가 설정되어 있다면 posts만 지워도
    // 관련 post_images, comments가 자동으로 삭제됩니다.
    await this.prisma.posts.delete({
      where: {
        id: BigInt(pid),
      },
    });

    return '게시글이 삭제되었습니다.';
  }

  async setBoardLike(userId: number, pid: number, isLike: boolean) {
    const post = await this.prisma.posts.findUnique({
      where: { id: BigInt(pid) },
      select: { category_id: true },
    });
    if (!post) throw new NotFoundException(BOARD_ERROR.BOARD_NOT_FOUND);

    await this.chkUserAccessBoard(userId, Number(post.category_id));

    return this.prisma.$transaction(async (tx) => {
      const where = {
        post_id_user_id: { post_id: BigInt(pid), user_id: BigInt(userId) },
      };
      const like = await tx.post_likes.findUnique({ where });

      if (isLike) {
        if (like) throw new ConflictException(BOARD_ERROR.ALREADY_LIKED);

        await tx.post_likes.create({
          data: { post_id: BigInt(pid), user_id: BigInt(userId) },
        });
        await tx.posts.update({
          where: { id: BigInt(pid) },
          data: { like_count: { increment: 1 } },
        });

        return '좋아요가 설정되었습니다.';
      }

      if (!like) throw new NotFoundException(BOARD_ERROR.LIKE_NOT_FOUND);

      await tx.post_likes.delete({ where });
      await tx.posts.update({
        where: { id: BigInt(pid) },
        data: { like_count: { decrement: 1 } },
      });

      return '좋아요가 해제되었습니다.';
    });
  }

  private async chkUserAccessBoard(userId: number, categoryId: number) {
    const category = await this.prisma.board_categories.findFirst({
      where: {
        id: BigInt(categoryId),
      },
    });

    if (!category) throw new NotFoundException(BOARD_ERROR.CATEGORIES_NOT_FOUND);

    if (category.lab_id !== null) {
      const member = await this.prisma.lab_members.findFirst({
        where: {
          user_id: BigInt(userId),
          lab_id: category.lab_id,
          left_at: null, //탈퇴 멤버는 제외
        },
      });

      if (!member) throw new ForbiddenException(BOARD_ERROR.CATEGORIES_PERMISSION_DENIED);
    }

    return category;
  }

  private async getNoticeCategoryByPostId(pid: number) {
    const post = await this.prisma.posts.findUnique({
      where: { id: BigInt(pid) },
      select: { categories: { select: { name: true, lab_id: true } } },
    });
    if (!post) throw new NotFoundException(BOARD_ERROR.BOARD_NOT_FOUND);
    if (!(NOTICE_CATEGORY_NAMES as readonly string[]).includes(post.categories.name)) return null;
    return post.categories;
  }

  private async chkNoticeWritePermission(userId: number, labId: bigint | null) {
    if (labId === null) {
      throw new ForbiddenException(BOARD_ERROR.SERVICE_NOTICE_WRITE_FORBIDDEN);
    }

    const member = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(userId), lab_id: labId, left_at: null },
    });
    if (!member) throw new ForbiddenException(BOARD_ERROR.CATEGORIES_PERMISSION_DENIED);

    if (
      member.role !== Role.PROFESSOR &&
      member.role !== Role.LAB_LEADER &&
      member.role !== Role.SUB_LEADER
    ) {
      throw new ForbiddenException(BOARD_ERROR.NOTICE_PERMISSION_DENIED);
    }
  }

  private async chkUserPostAuthor(userId: number, pid: number) {
    const post = await this.prisma.posts.findFirst({
      where: {
        id: BigInt(pid),
      },
    });
    if (!post) throw new NotFoundException(BOARD_ERROR.BOARD_NOT_FOUND);
    if (post.author_id !== BigInt(userId))
      throw new ForbiddenException(BOARD_ERROR.BOARD_PERMISSION_DENIED);
  }
}
