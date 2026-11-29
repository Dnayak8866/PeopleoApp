import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification } from '../entities/notification.entity';

@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
  ) {}

  async create(employeeId: number, title: string, message: string, type: string = 'info'): Promise<Notification> {
    const notification = this.notificationRepo.create({
      employeeId,
      title,
      message,
      type,
    });
    return this.notificationRepo.save(notification);
  }

  /** Newest first. Capped (default 100) so a long-lived account cannot return thousands of rows in one response. */
  async findAllForUser(employeeId: number, limit = 100): Promise<Notification[]> {
    return this.notificationRepo.find({
      where: { employeeId },
      order: { createdAt: 'DESC' },
      take: Math.min(Math.max(1, limit), 500),
    });
  }

  async markAllRead(employeeId: number): Promise<void> {
    await this.notificationRepo.update({ employeeId, isRead: false }, { isRead: true });
  }

  /** Only the recipient can mark their own notification as read; anything else is a 404. */
  async markRead(id: number, employeeId: number): Promise<Notification> {
    const notification = await this.notificationRepo.findOneBy({ id, employeeId });
    if (!notification) {
      throw new NotFoundException(`Notification with ID ${id} not found`);
    }
    notification.isRead = true;
    return this.notificationRepo.save(notification);
  }
}
