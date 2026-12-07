import { Injectable } from '@nestjs/common';
import { SalaryCountdown, dateKeyInTz, salaryCountdown } from '../calendar/company-calendar';
import { CompanyService } from './company.service';

/**
 * Days until the next salary day. The salary day and the time zone (what "today" is) belong to the company, so two
 * companies can have different pay days and the answer never depends on the server's time zone.
 */
@Injectable()
export class SalaryCountdownService {
  constructor(private readonly companies: CompanyService) { }

  async getCountdown(companyId: number, now: Date = new Date()): Promise<SalaryCountdown> {
    const company = await this.companies.findOne(companyId);
    return salaryCountdown(company.salaryDay, dateKeyInTz(now, company.timezone));
  }
}
