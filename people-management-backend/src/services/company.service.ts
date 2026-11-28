import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Company } from '../entities/company.entity';
import { Holiday } from '../entities/holiday.entity';
import { CompanySettingsDto } from '../dto/company-settings.dto';
import { CompanyCalendar, DateKey, isValidTimezone, timeToMinutes, toKey } from '../calendar/company-calendar';

export interface CompanySettings {
    id: number;
    name: string;
    timezone: string;
    weeklyOff: number[];
    workStartTime: string;
    lateGraceMinutes: number;
    officeLatitude: number | null;
    officeLongitude: number | null;
    officeRadiusMeters: number;
    geofenceMode: 'off' | 'flag' | 'block';
    salaryDay: number;
}

const toSettings = (c: Company): CompanySettings => ({
    id: c.id,
    name: c.name,
    timezone: c.timezone,
    weeklyOff: c.weeklyOff,
    workStartTime: String(c.workStartTime).slice(0, 5),
    lateGraceMinutes: c.lateGraceMinutes,
    officeLatitude: c.officeLatitude,
    officeLongitude: c.officeLongitude,
    officeRadiusMeters: c.officeRadiusMeters,
    geofenceMode: c.geofenceMode,
    salaryDay: c.salaryDay,
});

const isInt = (v: unknown, min: number, max: number): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

@Injectable()
export class CompanyService {
    constructor(
        @InjectRepository(Company)
        private readonly companyRepository: Repository<Company>,
        @InjectRepository(Holiday)
        private readonly holidayRepository: Repository<Holiday>,
    ) { }

    async findOne(id: number): Promise<Company> {
        const company = await this.companyRepository.findOneBy({ id });
        if (!company) {
            throw new NotFoundException(`Company #${id} not found`);
        }
        return company;
    }

    async findAll(): Promise<Company[]> {
        return this.companyRepository.find();
    }

    async getSettings(companyId: number): Promise<CompanySettings> {
        return toSettings(await this.findOne(companyId));
    }

    /** Validates every supplied field; nothing is saved unless all of them are valid. */
    async updateSettings(companyId: number, dto: CompanySettingsDto): Promise<CompanySettings> {
        const company = await this.findOne(companyId);
        const body = (dto ?? {}) as Record<string, unknown>;
        const bad = (msg: string) => { throw new BadRequestException(msg); };

        if (body.timezone !== undefined) {
            if (!isValidTimezone(body.timezone)) bad('timezone must be a valid IANA time zone, e.g. Asia/Kolkata');
            company.timezone = body.timezone as string;
        }
        if (body.weeklyOff !== undefined) {
            const w = body.weeklyOff;
            if (!Array.isArray(w) || !w.every((d) => isInt(d, 0, 6))) bad('weeklyOff must be a list of weekdays 0 (Sunday) to 6 (Saturday)');
            const unique = [...new Set(w as number[])].sort();
            if (unique.length > 6) bad('weeklyOff must leave at least one working day');
            company.weeklyOff = unique;
        }
        if (body.workStartTime !== undefined) {
            const mins = typeof body.workStartTime === 'string' && /^\d{1,2}:\d{2}$/.test(body.workStartTime)
                ? timeToMinutes(body.workStartTime) : null;
            if (mins === null || mins >= 24 * 60 || (mins % 60) > 59) bad('workStartTime must be a time like 09:00');
            company.workStartTime = `${String(Math.floor(mins! / 60)).padStart(2, '0')}:${String(mins! % 60).padStart(2, '0')}`;
        }
        if (body.lateGraceMinutes !== undefined) {
            if (!isInt(body.lateGraceMinutes, 0, 480)) bad('lateGraceMinutes must be a whole number from 0 to 480');
            company.lateGraceMinutes = body.lateGraceMinutes as number;
        }
        if (body.officeLatitude !== undefined || body.officeLongitude !== undefined) {
            const lat = body.officeLatitude === undefined ? company.officeLatitude : body.officeLatitude;
            const lng = body.officeLongitude === undefined ? company.officeLongitude : body.officeLongitude;
            if (lat === null && lng === null) {
                company.officeLatitude = null;
                company.officeLongitude = null;
            } else {
                if (typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90) bad('officeLatitude must be a number from -90 to 90');
                if (typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 180) bad('officeLongitude must be a number from -180 to 180');
                company.officeLatitude = lat as number;
                company.officeLongitude = lng as number;
            }
        }
        if (body.officeRadiusMeters !== undefined) {
            if (!isInt(body.officeRadiusMeters, 10, 10000)) bad('officeRadiusMeters must be a whole number from 10 to 10000');
            company.officeRadiusMeters = body.officeRadiusMeters as number;
        }
        if (body.geofenceMode !== undefined) {
            if (body.geofenceMode !== 'off' && body.geofenceMode !== 'flag' && body.geofenceMode !== 'block') bad("geofenceMode must be 'off', 'flag' or 'block'");
            company.geofenceMode = body.geofenceMode as 'off' | 'flag' | 'block';
        }
        if (body.salaryDay !== undefined) {
            if (!isInt(body.salaryDay, 1, 31)) bad('salaryDay must be a whole number from 1 to 31');
            company.salaryDay = body.salaryDay as number;
        }
        // Blocking punches needs somewhere to measure from.
        if (company.geofenceMode === 'block' && (company.officeLatitude == null || company.officeLongitude == null)) {
            bad("geofenceMode 'block' needs the office location (officeLatitude and officeLongitude)");
        }
        return toSettings(await this.companyRepository.save(company));
    }

    /**
     * The company's calendar for a date range: its time zone, weekly offs and (non-optional) holidays. Optional
     * holidays are working days for everyone, so they are not part of it.
     */
    async calendar(companyId: number, from?: DateKey, to?: DateKey): Promise<{ company: Company; calendar: CompanyCalendar }> {
        const company = await this.findOne(companyId);
        const qb = this.holidayRepository
            .createQueryBuilder('h')
            .select('h.holiday_date', 'holiday_date')
            .where('h.company_id = :companyId', { companyId })
            .andWhere('h.is_optional = false');
        if (from) qb.andWhere('h.holiday_date >= :from', { from });
        if (to) qb.andWhere('h.holiday_date <= :to', { to });
        const rows: Array<{ holiday_date: string | Date }> = await qb.getRawMany();
        return {
            company,
            calendar: new CompanyCalendar({
                timezone: company.timezone,
                weeklyOff: company.weeklyOff ?? [0, 6],
                holidays: rows.map((r) => toKey(r.holiday_date)),
            }),
        };
    }
}
