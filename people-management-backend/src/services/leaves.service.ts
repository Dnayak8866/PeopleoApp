import { Injectable, ConflictException, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { LeaveApplication } from '../entities/leave-application.entity';
import { LeaveApplicationDto } from '../dto/leaves.dto';
import { User } from '../entities/user.entity';
import { LeaveType } from '../entities/leave-type.entity';
import { LeaveBalance } from '../entities/leave-balance.entity';
import { NotificationService } from './notification.service';
import { CompanyService } from './company.service';
import { CompanyCalendar, DateKey, isDateKey, toKey } from '../calendar/company-calendar';
import { isAdminRole } from '../auth/auth-user';

const DURATIONS = ['Full Day', 'Half Day'];

/** `2026-08-05` -> `Aug 5`, without any time-zone conversion. */
const shortDay = (key: DateKey) =>
    new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export interface LeaveBalanceRow {
    leave_type_id: number;
    type_name: string;
    /** Days granted for the year. 0 with `unlimited: true` for types that have no cap (e.g. unpaid leave). */
    total_allowed: number;
    unlimited: boolean;
    /** Working days of approved leave in the year. */
    used: number;
    /** Working days of leave still waiting for approval. */
    pending: number;
    /** total_allowed - used (pending leave is not subtracted here; it is checked when applying). */
    remaining: number;
}

@Injectable()
export class LeaveApplicationService {
    constructor(
        @InjectRepository(LeaveApplication)
        private readonly leaveRepo: Repository<LeaveApplication>,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(LeaveType)
        private readonly leaveTypeRepo: Repository<LeaveType>,
        @InjectRepository(LeaveBalance)
        private readonly balanceRepo: Repository<LeaveBalance>,
        private readonly notificationService: NotificationService,
        private readonly companies: CompanyService,
    ) { }

    /**
     * Balance per leave type for one calendar year, on the company's calendar.
     *  - Every leave type of the company is listed; a per-employee balance row (if any) overrides the type's default.
     *  - Leave days are WORKING days (weekly offs and holidays are free); a half day is 0.5.
     *  - A leave that spans two years counts in each year only for the days inside it.
     *  - A type with no allowance (null) has no cap.
     */
    private async balances(employee: User, year: number): Promise<{ rows: LeaveBalanceRow[]; calendar: CompanyCalendar }> {
        const yearFrom = `${year}-01-01`;
        const yearTo = `${year}-12-31`;
        const { calendar } = await this.companies.calendar(employee.companyId, yearFrom, yearTo);
        const [types, balanceRows, leaves] = await Promise.all([
            this.leaveTypeRepo.find({ where: { company_id: employee.companyId }, order: { leave_type_id: 'ASC' } }),
            this.balanceRepo.find({ where: { employee_id: employee.id, year } }),
            this.leaveRepo
                .createQueryBuilder('l')
                .select(["l.leave_type_id AS leave_type_id", "to_char(l.from_date, 'YYYY-MM-DD') AS from_date", "to_char(l.to_date, 'YYYY-MM-DD') AS to_date", 'l.duration AS duration', 'l.status AS status'])
                .where('l.employee_id = :id', { id: employee.id })
                .andWhere('l.status IN (:...st)', { st: ['Approved', 'Pending'] })
                .andWhere('l.from_date <= :yearTo AND l.to_date >= :yearFrom', { yearFrom, yearTo })
                .getRawMany() as Promise<Array<{ leave_type_id: number; from_date: string; to_date: string; duration: string; status: string }>>,
        ]);
        const own = new Map(balanceRows.map((b) => [b.leave_type_id, b]));
        const clip = { from: yearFrom, to: yearTo };
        const rows = types.map((t) => {
            let used = 0;
            let pending = 0;
            for (const l of leaves) {
                if (l.leave_type_id !== t.leave_type_id) continue;
                const days = calendar.leaveDays(l.from_date, l.to_date, l.duration, clip);
                if (l.status === 'Approved') used += days; else pending += days;
            }
            const b = own.get(t.leave_type_id);
            const allowance = b ? Number(b.balance) + Number(b.carried_forward) : t.leave_balance;
            const unlimited = allowance === null || allowance === undefined;
            const total = unlimited ? 0 : Number(allowance);
            return {
                leave_type_id: t.leave_type_id,
                type_name: t.type_name,
                total_allowed: total,
                unlimited,
                used,
                pending,
                remaining: unlimited ? 0 : total - used,
            } as LeaveBalanceRow;
        });
        return { rows, calendar };
    }

    /**
     * Throws if the request would use more days than the employee has left in any year it touches.
     * `excludeLeaveId` is the application being approved (it is already counted as pending).
     */
    private async assertEnoughBalance(
        employee: User, leaveTypeId: number, from: DateKey, to: DateKey, duration: string, mode: 'apply' | 'approve',
    ) {
        for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
            const { rows, calendar } = await this.balances(employee, year);
            const row = rows.find((r) => r.leave_type_id === leaveTypeId);
            if (!row || row.unlimited) continue;
            const requested = calendar.leaveDays(from, to, duration, { from: `${year}-01-01`, to: `${year}-12-31` });
            // Applying: approved + other waiting requests + this one must fit. Approving: approved + this one must fit
            // (this one is in `pending` already, other waiting requests do not matter yet).
            const committed = mode === 'apply' ? row.used + row.pending : row.used;
            if (committed + requested > row.total_allowed) {
                const left = Math.max(0, row.total_allowed - committed);
                throw new BadRequestException(
                    `Not enough ${row.type_name} balance for ${year}: ${left} day(s) left, ${requested} requested.`,
                );
            }
        }
    }


    /**
     * `employeeId` is the authenticated caller (never taken from the request body). Only the whitelisted fields of
     * the DTO are copied, so a client cannot set `status`, `approved_by`, `applied_at` and similar.
     */
    async applyLeave(employeeId: number, dto: LeaveApplicationDto): Promise<LeaveApplication> {
        const employee_id = employeeId;
        const { from_date, to_date } = dto;

        // Validate employee exists
        const employee = await this.userRepo.findOne({ where: { id: employee_id } });
        if (!employee) {
            throw new NotFoundException(`Employee with ID ${employee_id} not found`);
        }

        // The leave type must belong to the employee's own company (ids are client-supplied).
        const leaveTypeId = Number(dto.leave_type_id);
        if (!Number.isInteger(leaveTypeId)) {
            throw new BadRequestException('A leave type is required');
        }
        const leaveType = await this.leaveTypeRepo.findOne({
            where: { leave_type_id: leaveTypeId, company_id: employee.companyId },
        });
        if (!leaveType) {
            throw new NotFoundException('Leave type not found');
        }

        // Validate dates (plain calendar dates: no time-zone conversion anywhere)
        const from = String(from_date ?? '').slice(0, 10);
        const to = String(to_date ?? '').slice(0, 10);
        if (!isDateKey(from) || !isDateKey(to)) {
            throw new BadRequestException('Valid from and to dates are required (YYYY-MM-DD)');
        }
        if (from > to) {
            throw new BadRequestException('From date cannot be after to date');
        }
        const duration = dto.duration || 'Full Day';
        if (!DURATIONS.includes(duration)) {
            throw new BadRequestException("duration must be 'Full Day' or 'Half Day'");
        }
        if (duration === 'Half Day' && from !== to) {
            throw new BadRequestException('A half day leave must be for a single day');
        }

        // It must use at least one working day (a leave that only covers weekly offs / holidays is meaningless).
        const { calendar } = await this.companies.calendar(employee.companyId, from, to);
        if (calendar.leaveDays(from, to, duration) === 0) {
            throw new BadRequestException('The selected dates have no working days (weekly off or holiday)');
        }

        // Check for overlapping leaves
        const overlappingLeave = await this.leaveRepo.createQueryBuilder('leave')
            .where('leave.employee_id = :employee_id', { employee_id })
            .andWhere('leave.status NOT IN (:...statuses)', { statuses: ['Rejected', 'Cancelled'] })
            .andWhere(
                '((leave.from_date <= :to AND leave.to_date >= :from))',
                { from, to }
            )
            .getOne();

        if (overlappingLeave) {
            throw new ConflictException(
                `Leave already applied for the requested dates (Status: ${overlappingLeave.status})`
            );
        }

        await this.assertEnoughBalance(employee, leaveType.leave_type_id, from, to, duration, 'apply');

        const leave = this.leaveRepo.create({
            employee_id,
            leave_type_id: leaveType.leave_type_id,
            reason: dto.reason,
            duration,
            from_date: from as any, // saved as the plain date string
            to_date: to as any,
            status: 'Pending',
            applied_at: new Date(),
        });

        const savedLeave = await this.leaveRepo.save(leave);

        try {
            // 1. Notify employee
            const formattedFrom = shortDay(from);
            const formattedTo = shortDay(to);
            await this.notificationService.create(
                employee_id,
                'Leave Applied',
                `Your leave application from ${formattedFrom} to ${formattedTo} has been submitted successfully.`,
                'success'
            );

            // 2. Notify the active admins of the employee's company (and nobody else)
            const admins = (await this.userRepo.find({
                where: { companyId: employee.companyId, isActive: true, isDeleted: false },
                relations: ['role'],
            })).filter((u) => isAdminRole(u.role?.roleName));
            for (const admin of admins) {
                await this.notificationService.create(
                    admin.id,
                    'New Leave Request',
                    `${employee.fullName} has applied for leave from ${formattedFrom} to ${formattedTo}.`,
                    'info'
                );
            }
        } catch (err) {
            console.error('Failed to generate leave apply notifications:', err);
        }

        return savedLeave;
    }

    async getEmployeeLeaves(employee_id: number): Promise<LeaveApplication[]> {
        return this.leaveRepo.find({
            where: { employee_id },
            relations: ['leave_type'],
            order: { applied_at: 'DESC' },
        });
    }

    async getLeaveBalances(employee_id: number, _company_id: number): Promise<LeaveBalanceRow[]> {
        const employee = await this.userRepo.findOne({ where: { id: employee_id } });
        if (!employee) throw new NotFoundException(`Employee with ID ${employee_id} not found`);
        const { calendar } = await this.companies.calendar(employee.companyId);
        const year = Number(calendar.today().slice(0, 4)); // the company's current year, not the server's
        return (await this.balances(employee, year)).rows;
    }

    async getPendingLeaves(companyId: number) {
        // Fetch all pending leaves, filter by company via subquery on users table
        const leaves: LeaveApplication[] = await this.leaveRepo
            .createQueryBuilder('l')
            .leftJoinAndSelect('l.leave_type', 'lt')
            .innerJoin('l.user', 'u')
            .where('l.status = :status', { status: 'Pending' })
            .andWhere('u.companyId = :companyId', { companyId })
            .orderBy('l.applied_at', 'DESC')
            .getMany();

        // Enrich with employee names by querying users separately
        const employeeIds = [...new Set(leaves.map(l => l.employee_id))];
        let employeeMap: Record<number, User> = {};
        if (employeeIds.length > 0) {
            const employees = await this.userRepo.findBy({ id: In(employeeIds) });
            employeeMap = employees.reduce((acc, emp) => {
                acc[emp.id] = emp;
                return acc;
            }, {} as Record<number, User>);
        }

        return leaves.map(l => ({
            leave_id: l.leave_id,
            employee_id: l.employee_id,
            employee_name: employeeMap[l.employee_id]?.fullName || 'Unknown',
            employee_avatar: null,
            leave_type: l.leave_type?.type_name || 'General',
            from_date: l.from_date,
            to_date: l.to_date,
            reason: l.reason || '',
            applied_at: l.applied_at,
            status: l.status,
        }));
    }

    /** The leave must belong to an employee of the approver's company; otherwise it is reported as not found. */
    private async findLeaveInCompany(leaveId: number, companyId: number): Promise<LeaveApplication> {
        const leave = await this.leaveRepo
            .createQueryBuilder('l')
            .innerJoin('l.user', 'u')
            .where('l.leave_id = :leaveId', { leaveId })
            .andWhere('u.companyId = :companyId', { companyId })
            .getOne();
        if (!leave) throw new NotFoundException(`Leave application ${leaveId} not found`);
        return leave;
    }

    /**
     * The status change is one conditional UPDATE, so two admins deciding at the same moment cannot both succeed:
     * the loser gets "already processed".
     */
    private async decide(leave: LeaveApplication, status: 'Approved' | 'Rejected', decidedBy?: number): Promise<LeaveApplication> {
        const result = await this.leaveRepo
            .createQueryBuilder()
            .update(LeaveApplication)
            .set({ status, approved_by: decidedBy ?? null as any })
            .where('leave_id = :id AND status = :pending', { id: leave.leave_id, pending: 'Pending' })
            .execute();
        if (!result.affected) {
            throw new BadRequestException('Leave application was already processed');
        }
        leave.status = status;
        leave.approved_by = decidedBy as number;
        return leave;
    }

    async approveLeave(leaveId: number, approvedBy: number, companyId: number): Promise<LeaveApplication> {
        const leave = await this.findLeaveInCompany(leaveId, companyId);
        if (leave.status !== 'Pending') {
            throw new BadRequestException(`Leave application is already ${leave.status}`);
        }
        const employee = await this.userRepo.findOneByOrFail({ id: leave.employee_id });
        await this.assertEnoughBalance(
            employee, leave.leave_type_id, toKey(leave.from_date), toKey(leave.to_date), leave.duration, 'approve',
        );
        const savedLeave = await this.decide(leave, 'Approved', approvedBy);
        
        try {
            const formattedFrom = shortDay(toKey(leave.from_date));
            const formattedTo = shortDay(toKey(leave.to_date));
            await this.notificationService.create(
                leave.employee_id,
                'Leave Approved',
                `Your leave application from ${formattedFrom} to ${formattedTo} has been approved.`,
                'success'
            );
        } catch (err) {
            console.error('Failed to notify leave approval:', err);
        }

        return savedLeave;
    }

    async rejectLeave(leaveId: number, companyId: number, decidedBy?: number): Promise<LeaveApplication> {
        const leave = await this.findLeaveInCompany(leaveId, companyId);
        if (leave.status !== 'Pending') {
            throw new BadRequestException(`Leave application is already ${leave.status}`);
        }
        const savedLeave = await this.decide(leave, 'Rejected', decidedBy);

        try {
            const formattedFrom = shortDay(toKey(leave.from_date));
            const formattedTo = shortDay(toKey(leave.to_date));
            await this.notificationService.create(
                leave.employee_id,
                'Leave Rejected',
                `Your leave application from ${formattedFrom} to ${formattedTo} has been rejected.`,
                'warning'
            );
        } catch (err) {
            console.error('Failed to notify leave rejection:', err);
        }

        return savedLeave;
    }

    async getEmployeeLeaveCount(employeeId: number, year?: number): Promise<{ total_leaves_taken: number }> {
        const employee = await this.userRepo.findOne({ where: { id: employeeId } });
        if (!employee) throw new NotFoundException(`Employee with ID ${employeeId} not found`);
        if (year === undefined) {
            const { calendar } = await this.companies.calendar(employee.companyId);
            year = Number(calendar.today().slice(0, 4));
        }
        const { rows } = await this.balances(employee, year);
        return { total_leaves_taken: rows.reduce((total, r) => total + r.used, 0) };
    }

    async getPendingLeavesCount(companyId: number): Promise<{ count: number }> {
        const count = await this.leaveRepo
            .createQueryBuilder('l')
            .innerJoin('l.user', 'u')
            .where('l.status = :status', { status: 'Pending' })
            .andWhere('u.companyId = :companyId', { companyId })
            .getCount();

        return { count };
    }
}
