import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CommonException } from '../common/exceptions/common.exception.js';
import { CHANGE_ROLE_ERROR, LAB_ERRORS } from './constants/lab.error.js';
import { CreateLabRequestDto } from './dto/request/create-lab.request.dto.js';
import { CreateInviteCodeRequestDto } from './dto/request/create-invite-code.request.dto.js';
import { CreateLabResponseDto } from './dto/response/create-lab.response.dto.js';
import { InviteCodeResponseDto } from './dto/response/invite-code.response.dto.js';
import { ValidateInviteCodeResponseDto } from './dto/response/validate-invite-code.response.dto.js';
import { randomUUID } from 'node:crypto';
import { invite_codes, lab_links, Prisma, Role, Degree } from '@prisma/client';
import { JoinLabRequestDto } from './dto/request/join-lab.request.dto.js';
import { JoinLabResponseDto } from './dto/response/join-lab.response.dto.js';
import { GetMembersResponseDto } from './dto/response/get-members.dto.js';
import { ChangeRoleRequestDto } from './dto/request/change-role.request.dto.js';
import { USER_ERROR } from '../user/constants/user.error.js';
import {
  DEFAULT_LAB_BOARD_CATEGORY,
  DEFAULT_LAB_NOTICE_CATEGORY,
} from './constants/lab-board.constant.js';
import { GetLabResponseDto } from './dto/response/get-lab.response.dto.js';
import { UpdateLabRequestDto } from './dto/request/update-lab.request.dto.js';
import { LabLinkResponseDto } from './dto/response/lab-link.response.dto.js';
import { CreateLabLinkRequestDto } from './dto/request/create-lab-link.request.dto.js';
import { UpdateLabLinkRequestDto } from './dto/request/update-lab-link.request.dto.js';
import { NotificationService } from '../notification/notification.service.js';
import {
  NOTIFICATION_REFERENCE,
  NOTIFICATION_TYPE,
} from '../notification/constants/notification.constant.js';

type PrismaClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class LabService {
  constructor(
    private prisma: PrismaService,
    private notificationService: NotificationService,
  ) {}

  // 신규 연구실 생성 요청
  async createLab(professorId: number, dto: CreateLabRequestDto): Promise<CreateLabResponseDto> {
    await this.chkVerifiedProfessor(professorId);
    await this.chkUserNotExistInLab(professorId);

    const lab = await this.prisma.$transaction(async (tx) => {
      const lab = await tx.labs.create({
        data: {
          name: dto.labName,
          university_name: dto.universityName,
          department_name: dto.departmentName,
          professor_id: professorId,
        },
      });

      await tx.lab_members.create({
        data: {
          user_id: professorId,
          lab_id: lab.id,
          role: Role.PROFESSOR,
        },
      });

      await tx.board_categories.create({
        data: {
          name: DEFAULT_LAB_BOARD_CATEGORY.name,
          description: DEFAULT_LAB_BOARD_CATEGORY.description,
          lab_id: lab.id,
        },
      });

      await tx.board_categories.create({
        data: {
          name: DEFAULT_LAB_NOTICE_CATEGORY.name,
          description: DEFAULT_LAB_NOTICE_CATEGORY.description,
          lab_id: lab.id,
        },
      });

      return lab;
    });

    return {
      labId: Number(lab.id),
      labName: lab.name,
      universityName: lab.university_name,
      departmentName: lab.department_name,
      createdAt: lab.created_at,
    };
  }

  // 연구실 초대 코드 생성 요청
  async createInviteCode(
    createUserId: number,
    labId: number,
    dto: CreateInviteCodeRequestDto,
  ): Promise<InviteCodeResponseDto> {
    await this.chkLabExist(labId);
    await this.chkUserPermission(createUserId, labId);

    return this.prisma.$transaction<InviteCodeResponseDto>(async (tx) => {
      // 초대 코드 랜덤 생성
      let code: string;
      let attempts = 0;
      const maxAttempts = 10;

      do {
        code = randomUUID().slice(0, 8).toUpperCase();
        const chkCodeExist = await tx.invite_codes.findUnique({
          where: { code: code },
        });
        if (!chkCodeExist) {
          break;
        }
        attempts++;
      } while (attempts < maxAttempts);

      if (attempts >= maxAttempts) {
        throw new CommonException(LAB_ERRORS.FAILED_TO_CREATE_INVITE_CODE);
      }

      // 기존 활성화 되어있었던 코드 삭제
      await tx.invite_codes.updateMany({
        where: {
          lab_id: BigInt(labId),
          is_active: true,
        },
        data: { is_active: false },
      });

      // 초대 코드 신규 생성
      const expiresAt = dto.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000); // DEFAULT: 24시간

      const inviteCode = await tx.invite_codes.create({
        data: {
          lab_id: BigInt(labId),
          code: code,
          expires_at: expiresAt,
          is_active: true,
          created_by: BigInt(createUserId),
        },
      });

      return this.toInviteCodeResponse(inviteCode);
    });
  }

  // 초대 코드 비활성화 요청
  async revokeInviteCode(
    labId: number,
    code: string,
    userId: number,
  ): Promise<{ message: string }> {
    await this.chkLabExist(labId);
    await this.chkUserPermission(userId, labId);

    const result = await this.prisma.invite_codes.updateMany({
      where: {
        lab_id: BigInt(labId),
        code: code,
      },
      data: { is_active: false },
    });

    if (result.count === 0) {
      throw new CommonException(LAB_ERRORS.CODE_NOT_FOUND);
    }

    return { message: '초대 코드 삭제가 완료되었습니다' };
  }

  // 초대 코드 검증 요청
  async validateInviteCode(code: string): Promise<ValidateInviteCodeResponseDto> {
    const inviteCode = await this.prisma.invite_codes.findUnique({
      where: { code: code },
      include: {
        labs: {
          include: {
            users: {
              select: { name: true },
            },
          },
        },
      },
    });
    if (!inviteCode) {
      throw new CommonException(LAB_ERRORS.CODE_NOT_FOUND);
    }

    // 초대 코드 상태 검증
    this.chkInviteCodeStatus(inviteCode);

    return {
      isValid: true,
      labName: inviteCode.labs.name,
      universityName: inviteCode.labs.university_name,
      departmentName: inviteCode.labs.department_name,
      professorName: inviteCode.labs.users.name,
    };
  }

  // 초대 코드로 연구실 참여 요청
  async joinLab(userId: number, dto: JoinLabRequestDto): Promise<JoinLabResponseDto> {
    const result = await this.prisma.$transaction(async (tx) => {
      // 유저가 소속된 연구실 있는지 체크
      await this.chkUserNotExistInLab(userId, tx);

      // 초대 코드 조회
      const inviteCode = await tx.invite_codes.findUnique({
        where: { code: dto.code },
        include: {
          labs: true,
        },
      });

      // 초대 코드가 존재하지 않음
      if (!inviteCode) {
        throw new CommonException(LAB_ERRORS.CODE_NOT_FOUND);
      }

      // 초대 코드 상태 검증
      this.chkInviteCodeStatus(inviteCode);

      // lab_members 추가
      const membership = await tx.lab_members.upsert({
        where: {
          user_id_lab_id: { user_id: BigInt(userId), lab_id: inviteCode.lab_id },
        },
        update: { left_at: null, role: Role.MEMBER, joined_at: new Date() },
        create: {
          user_id: BigInt(userId),
          lab_id: inviteCode.lab_id,
        },
      });

      return {
        labId: Number(inviteCode.lab_id),
        labName: inviteCode.labs.name,
        role: membership.role,
      };
    });

    await this.notifyLabJoin(userId, result.labId, result.labName);
    return result;
  }

  private async notifyLabJoin(userId: number, labId: number, labName: string): Promise<void> {
    const [joiner, admins] = await Promise.all([
      this.prisma.users.findUnique({
        where: { id: BigInt(userId) },
        select: { name: true },
      }),
      this.prisma.lab_members.findMany({
        where: {
          lab_id: BigInt(labId),
          left_at: null,
          role: { in: [Role.PROFESSOR, Role.LAB_LEADER] },
          user_id: { not: BigInt(userId) },
        },
        select: { user_id: true },
      }),
    ]);

    await this.notificationService.createMany({
      userIds: admins.map((admin) => Number(admin.user_id)),
      type: NOTIFICATION_TYPE.LAB,
      title: '새 멤버가 연구실에 가입했습니다.',
      body: joiner?.name ? `${joiner.name} · ${labName}` : labName,
      referenceId: labId,
      referenceType: NOTIFICATION_REFERENCE.LAB,
    });
  }

  // 연구실 멤버 조회
  async getMembers(userId: number, labId: number): Promise<GetMembersResponseDto[]> {
    await this.chkUserInLab(userId, labId);

    const members = await this.prisma.lab_members.findMany({
      where: { lab_id: BigInt(labId), left_at: null },
      include: {
        users: {
          select: {
            name: true,
            degree: true,
          },
        },
      },
    });

    return members.map((member) => ({
      userId: Number(member.user_id),
      name: member.users.name,
      degree: member.users.degree,
      role: member.role,
    }));
  }

  async changeRole(
    labId: number,
    targetUserId: number,
    userId: number,
    dto: ChangeRoleRequestDto,
  ): Promise<void> {
    const user = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(userId), lab_id: BigInt(labId), left_at: null },
    });
    if (!user) throw new CommonException(USER_ERROR.NOT_FOUND);
    if (user.role !== Role.PROFESSOR && user.role !== Role.LAB_LEADER)
      throw new CommonException(CHANGE_ROLE_ERROR.NO_PERMISSION);

    const targetUser = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(targetUserId), lab_id: user.lab_id, left_at: null },
    });
    if (!targetUser) throw new CommonException(USER_ERROR.NOT_FOUND);
    if (targetUser.role === dto.role) return;
    if (targetUser.role === Role.PROFESSOR)
      throw new CommonException(CHANGE_ROLE_ERROR.NO_PERMISSION);

    const labLeaderCount = await this.prisma.lab_members.count({
      where: { lab_id: BigInt(labId), role: Role.LAB_LEADER, left_at: null },
    });

    const subLeaderCount = await this.prisma.lab_members.count({
      where: { lab_id: BigInt(labId), role: Role.SUB_LEADER, left_at: null },
    });

    switch (user.role) {
      case Role.PROFESSOR:
        if (dto.role === Role.LAB_LEADER) {
          if (labLeaderCount > 0)
            throw new CommonException(CHANGE_ROLE_ERROR.MAX_LAB_LEADER_EXCEEDED);
        } else if (dto.role === Role.SUB_LEADER) {
          if (subLeaderCount > 1)
            throw new CommonException(CHANGE_ROLE_ERROR.MAX_SUB_LEADER_EXCEEDED);
        }

        break;
      case Role.LAB_LEADER:
        if (targetUser.role === Role.LAB_LEADER)
          throw new CommonException(CHANGE_ROLE_ERROR.NO_PERMISSION);

        if (dto.role === Role.LAB_LEADER)
          throw new CommonException(CHANGE_ROLE_ERROR.NO_PERMISSION);
        else if (dto.role === Role.SUB_LEADER)
          if (subLeaderCount > 1)
            throw new CommonException(CHANGE_ROLE_ERROR.MAX_SUB_LEADER_EXCEEDED);

        break;
    }

    await this.prisma.lab_members.update({
      where: {
        user_id_lab_id: { user_id: BigInt(targetUserId), lab_id: BigInt(labId) },
      },
      data: { role: dto.role },
    });
  }

  async leaveLab(userId: number, labId: number): Promise<{ message: string }> {
    const member = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(userId), lab_id: BigInt(labId), left_at: null },
    });
    if (!member) throw new CommonException(LAB_ERRORS.USER_NOT_FOUND_IN_LAB);
    if (member.role === Role.PROFESSOR)
      throw new CommonException(LAB_ERRORS.PROFESSOR_CANNOT_LEAVE);

    await this.prisma.lab_members.update({
      where: { id: member.id },
      data: { left_at: new Date() },
    });

    return { message: '연구실에서 나갔습니다.' };
  }

  async removeMember(
    labId: number,
    targetUserId: number,
    userId: number,
  ): Promise<{ message: string }> {
    if (targetUserId === userId) throw new CommonException(LAB_ERRORS.CANNOT_REMOVE_SELF);

    const requester = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(userId), lab_id: BigInt(labId), left_at: null },
    });
    if (!requester) throw new CommonException(LAB_ERRORS.USER_NOT_FOUND_IN_LAB);

    const target = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(targetUserId), lab_id: BigInt(labId), left_at: null },
    });
    if (!target) throw new CommonException(LAB_ERRORS.USER_NOT_FOUND_IN_LAB);

    const canRemove =
      requester.role === Role.PROFESSOR
        ? target.role !== Role.PROFESSOR
        : requester.role === Role.LAB_LEADER &&
          (target.role === Role.SUB_LEADER || target.role === Role.MEMBER);

    if (!canRemove) throw new CommonException(LAB_ERRORS.NO_PERMISSION_TO_REMOVE_MEMBER);

    await this.prisma.lab_members.update({
      where: { id: target.id },
      data: { left_at: new Date() },
    });

    return { message: '멤버를 내보냈습니다.' };
  }

  // 연구실 정보 조회
  async getLab(userId: number, labId: number): Promise<GetLabResponseDto> {
    await this.chkUserInLab(userId, labId);

    return this.findLabResponse(labId);
  }

  // 연구실 정보 수정
  async updateLab(
    userId: number,
    labId: number,
    dto: UpdateLabRequestDto,
  ): Promise<GetLabResponseDto> {
    await this.chkUserPermission(userId, labId);

    await this.prisma.labs.update({
      where: { id: BigInt(labId) },
      data: {
        name: dto.labName,
        description: dto.description,
        research_fields: dto.researchFields,
      },
    });

    return this.findLabResponse(labId);
  }

  // 연구실 링크 목록 조회
  async getLinks(userId: number, labId: number): Promise<LabLinkResponseDto[]> {
    await this.chkUserInLab(userId, labId);

    const links = await this.prisma.lab_links.findMany({
      where: { lab_id: BigInt(labId) },
      orderBy: { created_at: 'asc' },
    });

    return links.map((link) => this.toLabLinkResponse(link));
  }

  // 연구실 링크 추가
  async createLink(
    userId: number,
    labId: number,
    dto: CreateLabLinkRequestDto,
  ): Promise<LabLinkResponseDto> {
    await this.chkUserPermission(userId, labId);

    const link = await this.prisma.lab_links.create({
      data: {
        lab_id: BigInt(labId),
        name: dto.name,
        url: dto.url,
      },
    });

    return this.toLabLinkResponse(link);
  }

  // 연구실 링크 수정
  async updateLink(
    userId: number,
    labId: number,
    linkId: number,
    dto: UpdateLabLinkRequestDto,
  ): Promise<LabLinkResponseDto> {
    await this.chkUserPermission(userId, labId);

    const link = await this.prisma.lab_links.findFirst({
      where: { id: BigInt(linkId), lab_id: BigInt(labId) },
    });

    if (!link) {
      throw new CommonException(LAB_ERRORS.LINK_NOT_FOUND);
    }

    const updatedLink = await this.prisma.lab_links.update({
      where: { id: link.id },
      data: {
        name: dto.name,
        url: dto.url,
      },
    });

    return this.toLabLinkResponse(updatedLink);
  }

  // 연구실 링크 삭제
  async deleteLink(userId: number, labId: number, linkId: number): Promise<{ message: string }> {
    await this.chkUserPermission(userId, labId);

    const result = await this.prisma.lab_links.deleteMany({
      where: { id: BigInt(linkId), lab_id: BigInt(labId) },
    });

    if (result.count === 0) {
      throw new CommonException(LAB_ERRORS.LINK_NOT_FOUND);
    }

    return { message: '링크가 삭제되었습니다.' };
  }

  /* ##### 내장 함수 ##### */

  // 교수 인증 확인
  private async chkVerifiedProfessor(userId: number): Promise<void> {
    const user = await this.prisma.users.findUnique({
      where: { id: BigInt(userId) },
    });

    if (!user) {
      throw new CommonException(LAB_ERRORS.USER_NOT_FOUND);
    }

    if (!user.is_email_verified) {
      throw new CommonException(LAB_ERRORS.NOT_VERIFIED_PROFESSOR);
    }

    if (user.degree !== Degree.PROFESSOR) {
      throw new CommonException(LAB_ERRORS.PERMISSION_DENIED);
    }
  }

  // 유저가 소속된 연구실이 있는지 확인
  private async chkUserNotExistInLab(
    userId: number,
    client: PrismaClient = this.prisma,
  ): Promise<void> {
    const existMemberInLab = await client.lab_members.findFirst({
      where: { user_id: BigInt(userId), left_at: null },
    });

    if (existMemberInLab) {
      throw new CommonException(LAB_ERRORS.ALREADY_IN_LAB);
    }
  }

  private async chkUserInLab(userId: number, labId: number): Promise<void> {
    const member = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(userId), lab_id: BigInt(labId), left_at: null },
    });

    if (!member) {
      throw new CommonException(LAB_ERRORS.USER_NOT_FOUND_IN_LAB);
    }
  }

  // 유저 권한 체크
  private async chkUserPermission(userId: number, labId: number): Promise<void> {
    const chkMember = await this.prisma.lab_members.findFirst({
      where: { lab_id: BigInt(labId), user_id: BigInt(userId), left_at: null },
    });

    // 연구실에 소속되지 않은 유저
    if (!chkMember) {
      throw new CommonException(LAB_ERRORS.USER_NOT_FOUND_IN_LAB);
    }

    if (chkMember.role !== Role.PROFESSOR && chkMember.role !== Role.LAB_LEADER) {
      throw new CommonException(LAB_ERRORS.PERMISSION_DENIED);
    }
  }

  // 연구실 존재 확인
  private async chkLabExist(labId: number): Promise<void> {
    const lab = await this.prisma.labs.findUnique({
      where: { id: BigInt(labId) },
    });

    if (!lab) {
      throw new CommonException(LAB_ERRORS.LAB_NOT_FOUND);
    }
  }

  // 초대 코드 상태 검증
  private chkInviteCodeStatus(inviteCode: { is_active: boolean; expires_at: Date | null }) {
    if (!inviteCode.is_active) {
      throw new CommonException(LAB_ERRORS.CODE_DEACTIVATED);
    }
    if (inviteCode.expires_at && inviteCode.expires_at < new Date()) {
      throw new CommonException(LAB_ERRORS.CODE_EXPIRED);
    }
  }

  // 초대 코드 dto 형식 변환
  private toInviteCodeResponse(inviteCode: invite_codes): InviteCodeResponseDto {
    return {
      id: Number(inviteCode.id),
      labId: Number(inviteCode.lab_id),
      code: inviteCode.code,
      expiresAt: inviteCode.expires_at,
      isActive: inviteCode.is_active,
      createdAt: inviteCode.created_at,
      createdBy: Number(inviteCode.created_by),
    };
  }

  // 연구실 정보 dto 형식 변환
  private async findLabResponse(labId: number): Promise<GetLabResponseDto> {
    const lab = await this.prisma.labs.findUnique({
      where: { id: BigInt(labId) },
      include: { users: { select: { name: true } } },
    });

    if (!lab) {
      throw new CommonException(LAB_ERRORS.LAB_NOT_FOUND);
    }

    return {
      labId: Number(lab.id),
      labName: lab.name,
      universityName: lab.university_name,
      departmentName: lab.department_name,
      professorName: lab.users.name,
      description: lab.description,
      researchFields: lab.research_fields,
    };
  }

  // 링크 dto 형식 변환
  private toLabLinkResponse(link: lab_links): LabLinkResponseDto {
    return {
      linkId: Number(link.id),
      name: link.name,
      url: link.url,
      createdAt: link.created_at,
    };
  }
}
