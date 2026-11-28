import { Controller, Get, Param, ParseIntPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { NotificationService } from '../services/notification.service';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

/** Notifications are private to their recipient: even administrators can only read their own. */
@ApiTags('notifications')
@ApiBearerAuth('access-token')
@Controller('notifications')
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Get(':employeeId')
  @ApiOperation({ summary: 'Get your newest notifications (the id must be your own)' })
  @ApiParam({ name: 'employeeId', type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'How many to return (default 100, max 500)' })
  async getNotifications(
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    return this.notificationService.findAllForUser(this.tenant.self(user, employeeId), limit);
  }

  @Patch(':employeeId/read-all')
  @ApiOperation({ summary: 'Mark all your notifications as read (the id must be your own)' })
  @ApiParam({ name: 'employeeId', type: Number })
  async readAll(@CurrentUser() user: AuthUser, @Param('employeeId', ParseIntPipe) employeeId: number) {
    await this.notificationService.markAllRead(this.tenant.self(user, employeeId));
    return { success: true };
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark one of your notifications as read' })
  @ApiParam({ name: 'id', type: Number })
  async readNotification(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.notificationService.markRead(id, user.id);
  }
}
