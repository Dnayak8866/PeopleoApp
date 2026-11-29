import { Entity, Column, PrimaryGeneratedColumn, ForeignKey, Index } from 'typeorm';
import { Company } from './company.entity';

// A company has at most one holiday per date (a duplicate would otherwise be listed twice).
@Index('ux_holidays_company_date', ['company_id', 'holiday_date'], { unique: true })
@Entity('holidays')
export class Holiday {
  @PrimaryGeneratedColumn('increment')
  holiday_id: number;

  @ForeignKey(() => Company)
  @Column({ name: 'company_id', type: 'int' })
  company_id: number;

  @Column({ type: 'date' })
  holiday_date: Date;

  @Column({ length: 255 })
  name: string;

  @Column({ default: false })
  is_optional: boolean;
}