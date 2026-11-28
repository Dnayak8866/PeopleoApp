import { Controller, Post, Body, Get, Param, Patch, ParseIntPipe, Query } from '@nestjs/common';
import { LeaveApplicationService } from '../services/leaves.service';
import { LeaveApplicationDto } from '../dto/leaves.dto';
import { ApiBody, ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ADMIN_ROLE, AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { TenantAccessService } from '../auth/tenant-access.service';

@ApiTags('leaves')
@ApiBearerAuth('access-token')
@Controller('leaves')
export class LeaveApplicationController {
    constructor(
        private readonly leaveService: LeaveApplicationService,
        private readonly tenant: TenantAccessService,
    ) { }

    @Post('apply')
    @ApiOperation({ summary: 'Apply for a leave. The applicant is always the caller' })
    @ApiBody({ type: LeaveApplicationDto })
    @ApiResponse({ status: 201, description: 'Leave applied successfully.' })
    async applyLeave(@CurrentUser() user: AuthUser, @Body() dto: LeaveApplicationDto) {
        const employeeId = this.tenant.self(user, dto?.employee_id);
        return this.leaveService.applyLeave(employeeId, dto);
    }

    @Get('employee/:id')
    @ApiOperation({ summary: 'Leave applications of yourself, or (admin) of an employee of your company' })
    @ApiParam({ name: 'id', type: Number, description: 'Employee ID' })
    @ApiResponse({ status: 200, description: 'Employee leave list returned.' })
    async getEmployeeLeaves(@CurrentUser() user: AuthUser, @Param('id') id: string) {
        const employeeId = await this.tenant.employee(user, id);
        return this.leaveService.getEmployeeLeaves(employeeId);
    }

    @Get('balances/:employeeId/:companyId')
    @ApiOperation({ summary: 'Leave balances of yourself, or (admin) of an employee of your company' })
    @ApiParam({ name: 'employeeId', type: Number })
    @ApiParam({ name: 'companyId', type: Number, description: 'Must equal your own company' })
    @ApiResponse({ status: 200, description: 'Leave balances returned.' })
    async getLeaveBalances(
        @CurrentUser() user: AuthUser,
        @Param('employeeId') employeeId: string,
        @Param('companyId') companyId: string,
    ) {
        const id = await this.tenant.employee(user, employeeId);
        return this.leaveService.getLeaveBalances(id, this.tenant.company(user, companyId));
    }

    @Roles(ADMIN_ROLE)
    @Get('pending/:companyId')
    @ApiOperation({ summary: 'Pending leave applications of your company (admin only)' })
    @ApiParam({ name: 'companyId', type: Number, description: 'Must equal your own company' })
    @ApiResponse({ status: 200, description: 'Pending leave list returned.' })
    async getPendingLeaves(@CurrentUser() user: AuthUser, @Param('companyId') companyId: string) {
        return this.leaveService.getPendingLeaves(this.tenant.company(user, companyId));
    }

    @Roles(ADMIN_ROLE)
    @Patch(':id/approve')
    @ApiOperation({ summary: 'Approve a leave application of your company (admin only). The approver is always the caller' })
    @ApiParam({ name: 'id', type: Number, description: 'Leave Application ID' })
    @ApiBody({ schema: { properties: { approved_by: { type: 'number' } } } })
    @ApiResponse({ status: 200, description: 'Leave approved.' })
    @ApiResponse({ status: 404, description: 'Leave not found (or in another company).' })
    async approveLeave(
        @CurrentUser() user: AuthUser,
        @Param('id', ParseIntPipe) id: number,
        @Body('approved_by') approvedBy?: number,
    ) {
        const approver = this.tenant.self(user, approvedBy);
        return this.leaveService.approveLeave(id, approver, user.companyId);
    }

    @Roles(ADMIN_ROLE)
    @Patch(':id/reject')
    @ApiOperation({ summary: 'Reject a leave application of your company (admin only)' })
    @ApiParam({ name: 'id', type: Number, description: 'Leave Application ID' })
    @ApiResponse({ status: 200, description: 'Leave rejected.' })
    @ApiResponse({ status: 404, description: 'Leave not found (or in another company).' })
    async rejectLeave(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
        return this.leaveService.rejectLeave(id, user.companyId, user.id);
    }

    @Get('count/:employeeId')
    @ApiOperation({ summary: 'Approved leave days this year: yourself, or (admin) an employee of your company' })
    @ApiParam({ name: 'employeeId', type: Number })
    @ApiQuery({ name: 'year', required: false, description: 'Calendar year; defaults to the current year in your company\'s time zone' })
    @ApiResponse({ status: 200, description: 'Total leaves count returned.' })
    async getEmployeeLeaveCount(@CurrentUser() user: AuthUser, @Param('employeeId') employeeId: string, @Query('year', new ParseIntPipe({ optional: true })) year?: number) {
        const id = await this.tenant.employee(user, employeeId);
        return this.leaveService.getEmployeeLeaveCount(id, year);
    }

    @Roles(ADMIN_ROLE)
    @Get('pending-count/:companyId')
    @ApiOperation({ summary: 'Number of pending leave applications of your company (admin only)' })
    @ApiParam({ name: 'companyId', type: Number, description: 'Must equal your own company' })
    @ApiResponse({ status: 200, description: 'Pending leave count returned.' })
    async getPendingCount(@CurrentUser() user: AuthUser, @Param('companyId') companyId: string) {
        return this.leaveService.getPendingLeavesCount(this.tenant.company(user, companyId));
    }
}
