import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  ForeignKey,
} from 'typeorm';
import { Company } from './company.entity';
import { Role } from './role.entity';

// Every tenant query filters by company; login looks the user up by phone number.
@Index('ix_employees_company', ['companyId'], { where: '"is_deleted" = false' })
@Index('ix_employees_phone', ['phoneNumber'])
// Codes and e-mail addresses are unique within a company (two companies may both have EMP001 and the same HR mailbox).
@Index('ux_employees_company_code', ['companyId', 'employeeCode'], { unique: true })
@Index('ux_employees_company_email', ['companyId', 'email'], { unique: true, where: '"is_deleted" = false AND "email" IS NOT NULL' })
@Entity('employees')
export class User {
  @PrimaryGeneratedColumn({ name: 'employee_id' })
  id: number;

  @Column({ name: 'full_name', type: 'varchar', length: 255 })
  fullName: string;

  @Column({ name: 'email', type: 'varchar', length: 255, nullable: true })
  email: string;

  @Column({ name: 'phone_number', type: 'varchar', length: 20, nullable: true })
  phoneNumber: string;

  @Column({ name: 'employee_code', type: 'varchar', length: 100, nullable: true })
  employeeCode: string;

  @Column({ name: 'joining_date', type: 'date', nullable: true })
  joiningDate: Date;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @ForeignKey(() => Company)
  @Column({ name: 'company_id', type: 'int' })
  companyId: number;

  @Column({ name: 'department_id', type: 'int', nullable: true })
  departmentId: number;

  @Column({ name: 'designation_id', type: 'int', nullable: true })
  designationId: number;

  @Column({ name: 'role_id', type: 'int' })
  roleId: number;

  @ManyToOne(() => Role, role => role.users)
  @JoinColumn({ name: 'role_id' })
  role: Role;

  // `select: false` keeps the password out of every default query (and therefore out of API responses).
  // Authentication loads it explicitly via UserService.findByPhone / findOneWithPassword.
  @Column({ type: 'varchar', select: false, nullable: true })
  password: string;

  @Column({ name: 'is_deleted', type: 'boolean', default: false })
  isDeleted: boolean;

  @Column({ name: 'shift_id', type: 'int', nullable: true })
  shiftId: number | null;

  @Column({ name: 'dob', type: 'date', nullable: true })
  dob: Date;

  @Column({ name: 'gender', type: 'varchar', length: 10, nullable: true })
  gender: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
