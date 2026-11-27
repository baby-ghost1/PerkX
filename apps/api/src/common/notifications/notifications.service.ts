import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { NotificationDto, NotificationType } from '@perkx/contracts';
import { PrismaService } from '../prisma/prisma.module';
import { decodeCursor, toPage } from '../utils/pagination';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      type: NotificationType;
      title: string;
      body: string;
      data?: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        data: input.data as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async list(
    userId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<{ data: NotificationDto[]; meta: { nextCursor: string | null; hasMore: boolean } }> {
    const offset = decodeCursor(cursor);
    const rows = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: limit + 1,
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        data: true,
        readAt: true,
        createdAt: true,
      },
    });
    const page = toPage(rows, limit, offset);
    return {
      data: page.data.map((row) => ({
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        data: (row.data as Record<string, unknown> | null) ?? null,
        readAt: row.readAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      meta: page.meta,
    };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  }
}
