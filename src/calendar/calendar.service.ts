import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma, RecurrenceType, ScheduleType } from '@prisma/client';
import { CreateScheduleRequestDto } from './dto/request/create-schedule.request.dto.js';
import { GetMonthlyScheduleRequestDto } from './dto/request/get-monthly-schedule.request.dto.js';
import { CALENDAR_ERRORS } from './constants/calendar.error.js';
import { CommonException } from '../common/exceptions/common.exception.js';
import { CreateScheduleResponseDto } from './dto/response/create-schedule.response.dto.js';
import { GetMonthlyScheduleResponseDto } from './dto/response/get-monthly-schedule.response.dto.js';
import { UpdateScheduleRequestDto } from './dto/request/update-schedule.request.dto.js';
import { GetRangeScheduleRequestDto } from './dto/request/get-range-schedule.request.dto.js';
import { NotificationService } from '../notification/notification.service.js';
import {
  NOTIFICATION_REFERENCE,
  NOTIFICATION_TYPE,
} from '../notification/constants/notification.constant.js';

const MAX_RANGE_DAYS = 42;

@Injectable()
export class CalendarService {
  constructor(
    private prisma: PrismaService,
    private notificationService: NotificationService,
  ) {}

  async createSchedule(
    userId: number,
    labId: number,
    dto: CreateScheduleRequestDto,
  ): Promise<CreateScheduleResponseDto> {
    await this.chkUserAccessLab(userId, labId);
    const startAt = new Date(dto.startAt);
    const endAt = dto.endAt ? new Date(dto.endAt) : null;
    const recurrenceType = dto.recurrenceType ?? RecurrenceType.NONE;
    this.validateSchedulePeriod(startAt, endAt);
    this.validateRecurrenceAllowed(dto.scheduleType, recurrenceType);

    const schedule = await this.prisma.$transaction(async (tx) => {
      const memberIds = await this.findParticipantMemberIds(labId, dto.participantIds, tx);
      const created = await tx.schedules.create({
        data: {
          lab_id: BigInt(labId),
          schedule_type: dto.scheduleType,
          recurrence_type: recurrenceType,
          title: dto.title,
          start_at: startAt,
          end_at: endAt,
          location: dto.location,
          submission_deadline: dto.submissionDeadline ? new Date(dto.submissionDeadline) : null,
          created_by: BigInt(userId),
        },
        select: {
          id: true,
          schedule_type: true,
          recurrence_type: true,
          title: true,
          start_at: true,
          end_at: true,
          location: true,
        },
      });
      await tx.schedule_participants.createMany({
        data: memberIds.map((memberId) => ({
          schedule_id: created.id,
          lab_id: BigInt(labId),
          lab_member_id: memberId,
        })),
      });
      return created;
    });
    return this.toScheduleResponse(
      schedule,
      {
        start_at: schedule.start_at,
        end_at: schedule.end_at,
      },
      dto.participantIds,
    );
  }

  async getMonthlySchedule(
    userId: number,
    labId: number,
    query: GetMonthlyScheduleRequestDto,
  ): Promise<GetMonthlyScheduleResponseDto[]> {
    await this.chkUserAccessLab(userId, labId);

    const year = Number(query.year);
    const month = Number(query.month);

    const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
    const nextMonthStart = new Date(Date.UTC(year, month, 1, 0, 0, 0));

    return this.findOccurrencesInRange(labId, monthStart, nextMonthStart);
  }

  async getRangeSchedule(
    userId: number,
    labId: number,
    query: GetRangeScheduleRequestDto,
  ): Promise<GetMonthlyScheduleResponseDto[]> {
    await this.chkUserAccessLab(userId, labId);

    const from = new Date(query.from);
    const to = new Date(query.to);
    if (to <= from || to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) {
      throw new CommonException(CALENDAR_ERRORS.INVALID_DATE_RANGE);
    }

    return this.findOccurrencesInRange(labId, from, to);
  }

  async updateSchedule(
    userId: number,
    labId: number,
    scheduleId: number,
    dto: UpdateScheduleRequestDto,
  ): Promise<CreateScheduleResponseDto> {
    await this.chkUserAccessLab(userId, labId);
    const existing = await this.findScheduleOrThrow(labId, scheduleId);
    // this.chkUserCanUpdateSchedule(userId, existing); // 추후 일정 수정 권한 검증을 위한 로직

    const scheduleType = dto.scheduleType ?? existing.schedule_type;
    const recurrenceType = dto.recurrenceType ?? existing.recurrence_type;
    const title = dto.title ?? existing.title;
    const location = dto.location ?? existing.location;
    const startAt = dto.startAt ? new Date(dto.startAt) : existing.start_at;
    const endAt = dto.endAt !== undefined ? new Date(dto.endAt) : existing.end_at;

    this.validateSchedulePeriod(startAt, endAt);
    this.validateRecurrenceAllowed(scheduleType, recurrenceType);

    const updated = await this.prisma.$transaction(async (tx) => {
      const memberIds =
        dto.participantIds !== undefined
          ? await this.findParticipantMemberIds(labId, dto.participantIds, tx)
          : undefined;
      const result = await tx.schedules.update({
        where: { id_lab_id: { id: BigInt(scheduleId), lab_id: BigInt(labId) } },
        data: {
          schedule_type: scheduleType,
          recurrence_type: recurrenceType,
          title,
          start_at: startAt,
          end_at: endAt,
          location,
          submission_deadline:
            dto.submissionDeadline !== undefined ? new Date(dto.submissionDeadline) : undefined,
          updated_by: BigInt(userId),
        },
        select: {
          id: true,
          schedule_type: true,
          recurrence_type: true,
          title: true,
          start_at: true,
          end_at: true,
          location: true,
        },
      });
      if (memberIds !== undefined) {
        await tx.schedule_participants.deleteMany({ where: { schedule_id: result.id } });
        await tx.schedule_participants.createMany({
          data: memberIds.map((memberId) => ({
            schedule_id: result.id,
            lab_id: BigInt(labId),
            lab_member_id: memberId,
          })),
        });
      }
      return result;
    });
    const participantIds =
      dto.participantIds !== undefined
        ? dto.participantIds
        : (
            await this.prisma.schedule_participants.findMany({
              where: { schedule_id: updated.id },
              select: { lab_members: { select: { user_id: true } } },
            })
          ).map((p) => Number(p.lab_members.user_id));
    return this.toScheduleResponse(
      updated,
      { start_at: updated.start_at, end_at: updated.end_at },
      participantIds,
    );
  }

  async deleteSchedule(userId: number, labId: number, scheduleId: number): Promise<void> {
    await this.chkUserAccessLab(userId, labId);
    const schedule = await this.findScheduleOrThrow(labId, scheduleId);
    const participantUserIds = await this.findScheduleParticipantUserIds(scheduleId);
    await this.prisma.schedules.delete({
      where: { id_lab_id: { id: BigInt(scheduleId), lab_id: BigInt(labId) } },
    });
    await this.notifyScheduleCancelled(
      userId,
      participantUserIds,
      schedule,
      `'${schedule.title}' 일정이 취소되었습니다.`,
    );
  }

  async cancelOccurrence(
    userId: number,
    labId: number,
    scheduleId: number,
    occurrenceAt: string,
  ): Promise<void> {
    await this.chkUserAccessLab(userId, labId);
    const schedule = await this.findScheduleOrThrow(labId, scheduleId);
    if (schedule.recurrence_type === RecurrenceType.NONE) {
      throw new CommonException(CALENDAR_ERRORS.OCCURRENCE_CANCEL_NOT_ALLOWED);
    }
    const occurrenceDate = new Date(occurrenceAt);
    this.validateOccurrenceExists(schedule, occurrenceDate);
    try {
      await this.prisma.schedule_exceptions.create({
        data: {
          schedule_id: schedule.id,
          lab_id: BigInt(labId),
          occurrence_at: occurrenceDate,
          cancelled_by: BigInt(userId),
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new CommonException(CALENDAR_ERRORS.OCCURRENCE_ALREADY_CANCELLED);
      }
      throw e;
    }

    const participantUserIds = await this.findScheduleParticipantUserIds(scheduleId);
    await this.notifyScheduleCancelled(
      userId,
      participantUserIds,
      schedule,
      `'${schedule.title}' 일정이 취소되었습니다.`,
    );
  }

  private async findScheduleParticipantUserIds(scheduleId: number): Promise<number[]> {
    const participants = await this.prisma.schedule_participants.findMany({
      where: { schedule_id: BigInt(scheduleId) },
      select: { lab_members: { select: { user_id: true } } },
    });
    return participants.map((participant) => Number(participant.lab_members.user_id));
  }

  private async notifyScheduleCancelled(
    actorId: number,
    participantUserIds: number[],
    schedule: { id: bigint; schedule_type: ScheduleType; title: string },
    title: string,
  ): Promise<void> {
    await this.notificationService.createMany({
      userIds: participantUserIds.filter((id) => id !== actorId),
      type:
        schedule.schedule_type === ScheduleType.MEETING
          ? NOTIFICATION_TYPE.MEETING
          : NOTIFICATION_TYPE.SCHEDULE,
      title,
      body: schedule.title,
      referenceId: Number(schedule.id),
      referenceType: NOTIFICATION_REFERENCE.SCHEDULE,
    });
  }

  private async findOccurrencesInRange(
    labId: number,
    from: Date,
    to: Date,
  ): Promise<GetMonthlyScheduleResponseDto[]> {
    const schedules = await this.prisma.schedules.findMany({
      where: {
        lab_id: BigInt(labId),
        OR: [
          {
            recurrence_type: RecurrenceType.NONE,
            start_at: { lt: to },
            OR: [{ start_at: { gte: from } }, { end_at: { gt: from } }],
          },
          { recurrence_type: { not: RecurrenceType.NONE }, start_at: { lt: to } },
        ],
      },
      select: {
        id: true,
        schedule_type: true,
        recurrence_type: true,
        title: true,
        start_at: true,
        end_at: true,
        location: true,
        schedule_participants: { select: { lab_members: { select: { user_id: true } } } },
        scheduleExceptions: {
          where: { occurrence_at: { gte: from, lt: to } },
          select: { occurrence_at: true },
        },
      },
    });

    return schedules
      .flatMap((schedule) => {
        const cancelledAt = new Set(
          schedule.scheduleExceptions.map((e) => e.occurrence_at.getTime()),
        );
        const occurrences =
          schedule.recurrence_type === RecurrenceType.NONE
            ? [{ start_at: schedule.start_at, end_at: schedule.end_at }]
            : this.expandOccurrences(schedule, from, to);
        return occurrences.map((occurrence) => ({
          ...this.toScheduleResponse(
            schedule,
            occurrence,
            schedule.schedule_participants.map((p) => Number(p.lab_members.user_id)),
          ),
          isCancelled: cancelledAt.has(occurrence.start_at.getTime()),
        }));
      })
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  }

  private validateOccurrenceExists(
    schedule: { start_at: Date; end_at: Date | null; recurrence_type: RecurrenceType },
    occurrenceAt: Date,
  ) {
    const found = this.expandOccurrences(
      schedule,
      occurrenceAt,
      new Date(occurrenceAt.getTime() + 1),
    );
    if (found.length === 0) {
      throw new CommonException(CALENDAR_ERRORS.OCCURRENCE_NOT_FOUND);
    }
  }

  private validateSchedulePeriod(startAt: Date, endAt: Date | null) {
    if (endAt && endAt < startAt) {
      throw new CommonException(CALENDAR_ERRORS.INVALID_SCHEDULE_PERIOD);
    }
  }

  private validateRecurrenceAllowed(scheduleType: ScheduleType, recurrenceType: RecurrenceType) {
    if (recurrenceType !== RecurrenceType.NONE && scheduleType !== ScheduleType.MEETING) {
      throw new CommonException(CALENDAR_ERRORS.RECURRENCE_NOT_ALLOWED);
    }
  }

  private async findScheduleOrThrow(labId: number, scheduleId: number) {
    const schedule = await this.prisma.schedules.findUnique({
      where: { id_lab_id: { id: BigInt(scheduleId), lab_id: BigInt(labId) } },
      select: {
        id: true,
        created_by: true,
        schedule_type: true,
        recurrence_type: true,
        title: true,
        start_at: true,
        end_at: true,
        location: true,
      },
    });
    if (!schedule) {
      throw new CommonException(CALENDAR_ERRORS.SCHEDULE_NOT_FOUND);
    }
    return schedule;
  }

  // private chkUserCanUpdateSchedule(userId: number, schedule: { create_by: bigint }) {
  //   // 현재는 연구실 소속 멤버 전체 허용. 추후 작성자 본인 또는 교수나 랩장 등으로 제한 가능
  //   return;
  // }

  private async findParticipantMemberIds(
    labId: number,
    participantUserIds: number[],
    client: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<bigint[]> {
    const members = await client.lab_members.findMany({
      where: {
        user_id: { in: participantUserIds.map((id) => BigInt(id)) },
        lab_id: BigInt(labId),
        left_at: null,
      },
      select: { id: true },
    });
    if (members.length !== participantUserIds.length) {
      throw new CommonException(CALENDAR_ERRORS.PARTICIPANT_NOT_FOUND);
    }
    return members.map((member) => member.id);
  }

  private async chkUserAccessLab(userId: number, labId: number) {
    const member = await this.prisma.lab_members.findFirst({
      where: { user_id: BigInt(userId), lab_id: BigInt(labId), left_at: null },
      select: { id: true },
    });
    if (member) return;
    const lab = await this.prisma.labs.findUnique({
      where: { id: BigInt(labId) },
      select: { id: true },
    });
    throw new CommonException(
      lab ? CALENDAR_ERRORS.USER_NOT_FOUND_IN_LAB : CALENDAR_ERRORS.LAB_NOT_FOUND,
    );
  }

  private expandOccurrences(
    schedule: {
      start_at: Date;
      end_at: Date | null;
      recurrence_type: RecurrenceType;
    },
    rangeStart: Date,
    rangeEnd: Date,
  ): { start_at: Date; end_at: Date | null }[] {
    if (schedule.recurrence_type === RecurrenceType.NONE) {
      return schedule.start_at >= rangeStart && schedule.start_at < rangeEnd
        ? [{ start_at: schedule.start_at, end_at: schedule.end_at }]
        : [];
    }
    const durationMs = schedule.end_at
      ? schedule.end_at.getTime() - schedule.start_at.getTime()
      : null;

    let step = 0;
    if (
      schedule.recurrence_type === RecurrenceType.DAILY ||
      schedule.recurrence_type === RecurrenceType.WEEKLY
    ) {
      const unitMs =
        schedule.recurrence_type === RecurrenceType.DAILY ? 86_400_000 : 86_400_000 * 7;
      const elapsed = rangeStart.getTime() - schedule.start_at.getTime();
      step = elapsed > 0 ? Math.floor(elapsed / unitMs) : 0;
    } else if (schedule.recurrence_type === RecurrenceType.MONTHLY) {
      const monthsDiff =
        (rangeStart.getUTCFullYear() - schedule.start_at.getUTCFullYear()) * 12 +
        (rangeStart.getUTCMonth() - schedule.start_at.getUTCMonth());
      step = Math.max(0, monthsDiff - 1);
    }

    const occurrences: { start_at: Date; end_at: Date | null }[] = [];
    let cursor = this.advance(schedule.start_at, schedule.recurrence_type, step);
    while (cursor < rangeEnd) {
      if (cursor >= rangeStart) {
        occurrences.push({
          start_at: new Date(cursor),
          end_at: durationMs !== null ? new Date(cursor.getTime() + durationMs) : null,
        });
      }
      step += 1;
      cursor = this.advance(schedule.start_at, schedule.recurrence_type, step);
    }
    return occurrences;
  }

  private advance(origin: Date, type: RecurrenceType, step: number): Date {
    const next = new Date(origin);
    switch (type) {
      case RecurrenceType.NONE:
        return next;
      case RecurrenceType.DAILY:
        next.setUTCDate(origin.getUTCDate() + step);
        return next;
      case RecurrenceType.WEEKLY:
        next.setUTCDate(origin.getUTCDate() + step * 7);
        return next;
      case RecurrenceType.MONTHLY:
        next.setUTCMonth(origin.getUTCMonth() + step);
        if (next.getUTCDate() !== origin.getUTCDate()) {
          next.setUTCDate(0);
        }
        return next;
      default:
        throw new Error(`Unhandled RecurrenceType: ${String(type)}`);
    }
  }

  private toScheduleResponse(
    schedule: {
      id: bigint;
      schedule_type: ScheduleType;
      recurrence_type: RecurrenceType;
      title: string;
      location: string | null;
    },
    occurrence: { start_at: Date; end_at: Date | null },
    participantIds: number[],
  ) {
    return {
      id: Number(schedule.id),
      scheduleType: schedule.schedule_type,
      recurrenceType: schedule.recurrence_type,
      title: schedule.title,
      startAt: occurrence.start_at,
      endAt: occurrence.end_at,
      location: schedule.location,
      participantIds,
    };
  }
}
