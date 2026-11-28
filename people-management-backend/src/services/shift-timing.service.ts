import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ShiftTiming } from '../entities/shift-timing.entity';
import { ShiftTimingDto } from '../dto/shift-timing.dto';

/** Every method takes the caller's company id (from the token's user), never one supplied by the client. */
@Injectable()
export class ShiftTimingService {
  constructor(
    @InjectRepository(ShiftTiming)
    private shiftTimingRepository: Repository<ShiftTiming>,
  ) {}

  async create(companyId: number, dto: ShiftTimingDto): Promise<ShiftTiming> {
    const shiftTiming = this.shiftTimingRepository.create({ ...dto, company_id: companyId });
    return await this.shiftTimingRepository.save(shiftTiming);
  }

  async findAll(companyId: number): Promise<ShiftTiming[]> {
    return await this.shiftTimingRepository.find({
      where: { company_id: companyId },
    });
  }

  /** Throws 404 if the shift does not exist *or belongs to another company*. */
  async findOne(id: number, companyId: number): Promise<ShiftTiming> {
    const shiftTiming = await this.shiftTimingRepository.findOne({
      where: { shift_id: id, company_id: companyId },
    });
    if (!shiftTiming) {
      throw new NotFoundException('Shift timing not found');
    }
    return shiftTiming;
  }

  async update(id: number, companyId: number, dto: ShiftTimingDto): Promise<ShiftTiming> {
    await this.findOne(id, companyId);
    await this.shiftTimingRepository.update({ shift_id: id, company_id: companyId }, { ...dto, company_id: companyId });
    return await this.findOne(id, companyId);
  }

  async remove(id: number, companyId: number): Promise<void> {
    const shiftTiming = await this.findOne(id, companyId);
    await this.shiftTimingRepository.remove(shiftTiming);
  }
}
