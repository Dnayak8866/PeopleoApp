import { Entity, Column, PrimaryGeneratedColumn, ManyToOne, JoinColumn, ForeignKey } from 'typeorm';
import { Company } from './company.entity';

@Entity('designations')
export class Designation {
  @PrimaryGeneratedColumn('increment')
  designation_id: number;

  @Column({ length: 100 })
  name: string;

  @ForeignKey(() => Company)
  @Column({ name: 'company_id', type: 'int' })
  company_id: number;
}