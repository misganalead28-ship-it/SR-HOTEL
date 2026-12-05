import { Employee, PayrollAdjustment, PayrollLine, StaffLoan } from '../types/hotel';

/**
 * Official Ethiopian Employment Income Tax Brackets (Proclamation No. 979/2016)
 * Taxable Income = Basic Salary + Taxable Allowances + Overtime/Bonus
 * (Transport allowance up to 600 ETB or 25% of basic salary up to 2,200 ETB is often tax-exempt in practice;
 * here we allow standard taxable gross or basic+position+overtime with transport exemption cap of 600 ETB for realism,
 * clearly documented in the payslip breakdown).
 */
export function calculateEthiopianIncomeTax(taxableIncome: number): number {
  const income = Math.max(0, taxableIncome);

  if (income <= 600) {
    return 0;
  } else if (income <= 1650) {
    return round2(income * 0.1 - 60);
  } else if (income <= 3200) {
    return round2(income * 0.15 - 142.5);
  } else if (income <= 5250) {
    return round2(income * 0.2 - 302.5);
  } else if (income <= 7800) {
    return round2(income * 0.25 - 565);
  } else if (income <= 10900) {
    return round2(income * 0.3 - 955);
  } else {
    return round2(income * 0.35 - 1500);
  }
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function computePayrollLine(
  employee: Employee,
  activeLoans: StaffLoan[],
  adjustment?: PayrollAdjustment,
  globalPensionEnabled = true
): PayrollLine {
  const overtimeBonus = adjustment?.overtimeBonus ?? 0;
  const penaltiesAbsences = adjustment?.penaltiesAbsences ?? 0;
  const applyPension =
    globalPensionEnabled &&
    !employee.pensionExempt &&
    (adjustment ? adjustment.includePension : true);

  const allowances = round2(employee.transportAllowance + employee.positionAllowance);
  const grossSalary = round2(employee.basicSalary + allowances + overtimeBonus);

  // Ethiopian tax directive: Transport allowance up to 600 ETB is tax-exempt
  const taxExemptTransport = Math.min(employee.transportAllowance, 600);
  const taxableIncome = Math.max(0, grossSalary - taxExemptTransport);

  const incomeTax = calculateEthiopianIncomeTax(taxableIncome);
  const employeePension = applyPension ? round2(employee.basicSalary * 0.07) : 0;
  const employerPension = applyPension ? round2(employee.basicSalary * 0.11) : 0;

  // Sum installments from all active loans/advances belonging to this employee
  const empLoans = activeLoans.filter(
    (l) => l.employeeId === employee.id && l.status === 'Active' && l.remainingBalance > 0
  );

  let totalLoanInstallment = 0;
  let totalRemainingBefore = 0;
  for (const loan of empLoans) {
    totalRemainingBefore += loan.remainingBalance;
    totalLoanInstallment += Math.min(loan.monthlyInstallment, loan.remainingBalance);
  }
  totalLoanInstallment = round2(totalLoanInstallment);

  const totalDeductions = round2(
    incomeTax + employeePension + totalLoanInstallment + penaltiesAbsences
  );
  const netPay = round2(Math.max(0, grossSalary - totalDeductions));
  const remainingLoanAfter = round2(Math.max(0, totalRemainingBefore - totalLoanInstallment));

  return {
    employeeId: employee.id,
    employeeCode: employee.employeeCode,
    employeeName: employee.name,
    amharicName: employee.amharicName,
    department: employee.department,
    roleTitle: employee.roleTitle,
    bankOrTelebirr: employee.bankOrTelebirr,
    basicSalary: employee.basicSalary,
    allowances,
    overtimeBonus,
    grossSalary,
    incomeTax,
    employeePension,
    employerPension,
    loanDeduction: totalLoanInstallment,
    penaltiesAbsences,
    totalDeductions,
    netPay,
    remainingLoanAfter,
  };
}
