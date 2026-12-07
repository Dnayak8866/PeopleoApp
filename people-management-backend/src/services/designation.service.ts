import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Designation } from '../entities/designation.entity';
import { DesignationDto } from '../dto/designation.dto';

/** Every method takes the caller's company id (from the token's user), never one supplied by the client. */
@Injectable()
export class DesignationService {
  constructor(
    @InjectRepository(Designation)
    private designationRepository: Repository<Designation>,
  ) {}

  async create(companyId: number, dto: DesignationDto): Promise<Designation> {
    const designation = this.designationRepository.create({ ...dto, company_id: companyId });
    return await this.designationRepository.save(designation);
  }

  async findAll(companyId: number): Promise<Designation[]> {
    return await this.designationRepository.find({
      where: { company_id: companyId },
      order: { name: 'ASC' },
    });
  }

  /** Throws 404 if the designation does not exist *or belongs to another company*. */
  async findOne(id: number, companyId: number): Promise<Designation> {
    const designation = await this.designationRepository.findOne({
      where: { designation_id: id, company_id: companyId },
    });
    if (!designation) {
      throw new NotFoundException('Designation not found');
    }
    return designation;
  }

  async update(id: number, companyId: number, dto: DesignationDto): Promise<Designation> {
    await this.findOne(id, companyId);
    await this.designationRepository.update({ designation_id: id, company_id: companyId }, { ...dto, company_id: companyId });
    return this.findOne(id, companyId);
  }

  async remove(id: number, companyId: number): Promise<void> {
    const designation = await this.findOne(id, companyId);
    await this.designationRepository.remove(designation);
  }
}
