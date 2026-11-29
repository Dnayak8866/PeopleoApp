import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Department } from '../entities/department.entity';
import { DepartmentDto } from '../dto/department.dto';

/** Every method takes the caller's company id (from the token's user), never one supplied by the client. */
@Injectable()
export class DepartmentService {
  constructor(
    @InjectRepository(Department)
    private departmentRepository: Repository<Department>,
  ) {}

  async create(companyId: number, dto: DepartmentDto): Promise<Department> {
    const department = this.departmentRepository.create({ ...dto, company_id: companyId });
    return await this.departmentRepository.save(department);
  }

  async findAll(companyId: number): Promise<Department[]> {
    return await this.departmentRepository.find({
      where: { company_id: companyId },
      order: { name: 'ASC' },
    });
  }

  /** Throws 404 if the department does not exist *or belongs to another company*. */
  async findOne(id: number, companyId: number): Promise<Department> {
    const department = await this.departmentRepository.findOne({
      where: { department_id: id, company_id: companyId },
    });
    if (!department) {
      throw new NotFoundException('Department not found');
    }
    return department;
  }

  async update(id: number, companyId: number, dto: DepartmentDto): Promise<Department> {
    await this.findOne(id, companyId);
    await this.departmentRepository.update({ department_id: id, company_id: companyId }, { ...dto, company_id: companyId });
    return this.findOne(id, companyId);
  }

  async remove(id: number, companyId: number): Promise<void> {
    const department = await this.findOne(id, companyId);
    await this.departmentRepository.remove(department);
  }
}
