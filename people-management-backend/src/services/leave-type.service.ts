import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LeaveType } from '../entities/leave-type.entity';
import { LeaveTypeDto } from '../dto/leave-type.dto';

/** Every method takes the caller's company id (from the token's user), never one supplied by the client. */
@Injectable()
export class LeaveTypeService {
  constructor(
    @InjectRepository(LeaveType)
    private leaveTypeRepository: Repository<LeaveType>,
  ) {}

  async create(companyId: number, dto: LeaveTypeDto): Promise<LeaveType> {
    const leaveType = this.leaveTypeRepository.create({ ...dto, company_id: companyId });
    return await this.leaveTypeRepository.save(leaveType);
  }

  async findAll(companyId: number): Promise<LeaveType[]> {
    return await this.leaveTypeRepository.find({
      where: { company_id: companyId },
    });
  }

  /** Throws 404 if the leave type does not exist *or belongs to another company*. */
  async findOne(id: number, companyId: number): Promise<LeaveType> {
    const leaveType = await this.leaveTypeRepository.findOne({
      where: { leave_type_id: id, company_id: companyId },
    });
    if (!leaveType) {
      throw new NotFoundException('Leave type not found');
    }
    return leaveType;
  }

  async update(id: number, companyId: number, dto: LeaveTypeDto): Promise<LeaveType> {
    await this.findOne(id, companyId);
    await this.leaveTypeRepository.update({ leave_type_id: id, company_id: companyId }, { ...dto, company_id: companyId });
    return this.findOne(id, companyId);
  }

  async remove(id: number, companyId: number): Promise<void> {
    const leaveType = await this.findOne(id, companyId);
    await this.leaveTypeRepository.remove(leaveType);
  }
}
