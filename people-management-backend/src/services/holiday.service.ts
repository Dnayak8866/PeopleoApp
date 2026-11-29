import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, QueryFailedError } from 'typeorm';
import { Holiday } from '../entities/holiday.entity';
import { HolidayDto } from '../dto/holiday.dto';

/** Every method takes the caller's company id (from the token's user), never one supplied by the client. */
@Injectable()
export class HolidayService {
  constructor(
    @InjectRepository(Holiday)
    private holidayRepository: Repository<Holiday>,
  ) {}

  async create(companyId: number, dto: HolidayDto): Promise<Holiday> {
    const holiday = this.holidayRepository.create({ ...dto, company_id: companyId });
    return this.saveUnique(() => this.holidayRepository.save(holiday));
  }

  async findAll(companyId: number): Promise<Holiday[]> {
    return await this.holidayRepository.find({
      where: { company_id: companyId },
      order: { holiday_date: 'ASC' },
    });
  }

  async findByYear(companyId: number, year: number): Promise<Holiday[]> {
    // plain date strings: no Date objects, so the server's time zone cannot shift the range
    const startDate = `${year}-01-01` as any;
    const endDate = `${year}-12-31` as any;

    return await this.holidayRepository.find({
      where: {
        company_id: companyId,
        holiday_date: Between(startDate, endDate),
      },
      order: { holiday_date: 'ASC' },
    });
  }

  /** Throws 404 if the holiday does not exist *or belongs to another company*. */
  async findOne(id: number, companyId: number): Promise<Holiday> {
    const holiday = await this.holidayRepository.findOne({
      where: { holiday_id: id, company_id: companyId },
    });
    if (!holiday) {
      throw new NotFoundException('Holiday not found');
    }
    return holiday;
  }

  async update(id: number, companyId: number, dto: HolidayDto): Promise<Holiday> {
    await this.findOne(id, companyId);
    await this.saveUnique(() =>
      this.holidayRepository.update({ holiday_id: id, company_id: companyId }, { ...dto, company_id: companyId }),
    );
    return this.findOne(id, companyId);
  }

  async remove(id: number, companyId: number): Promise<void> {
    const holiday = await this.findOne(id, companyId);
    await this.holidayRepository.remove(holiday);
  }

  /** A company has at most one holiday per date; report a duplicate as 409 instead of a server error. */
  private async saveUnique<T>(op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (err) {
      if (err instanceof QueryFailedError && (err as any).driverError?.code === '23505') {
        throw new ConflictException('A holiday already exists for this date');
      }
      throw err;
    }
  }
}
