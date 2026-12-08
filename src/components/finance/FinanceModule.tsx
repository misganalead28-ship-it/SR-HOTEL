import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Check,
  CheckCircle2,
  CreditCard,
  FileText,
  Lock,
  Plus,
  Printer,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useHotel } from '../../context/HotelContext';
import {
  Employee,
  ExpenseCategory,
  IncomeCategory,
  LoanType,
  PaymentMethod,
  PayrollAdjustment,
  PayrollLine,
} from '../../types/hotel';
import {
  formatDisplayDate,
  formatETB,
  formatMonthLabel,
  getTodayISO,
} from '../../utils/ethiopianCalendar';
import { exportToCSV, triggerA4Print } from '../../utils/exportUtils';
import { computePayrollLine, round2 } from '../../utils/payrollTax';
import { hasDuplicatePaymentReference, isDigitalBankMethod } from '../../utils/staffHelpers';
import { PrintHeader } from '../common/PrintHeader';
import { TableExportBar } from '../common/TableExportBar';

type LedgerSubView = 'ledger' | 'trial_balance';

const INCOME_CATEGORIES: IncomeCategory[] = [
  'Food Sales',
  'Bar Sales',
  'Catering',
  'Takeaway & Delivery',
];

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Stock Purchase',
  'Utilities',
  'Maintenance',
  'Petty Cash',
  'Supplies',
  'Taxes & Licenses',
];

const PAYMENT_METHODS: PaymentMethod[] = [
  'Cash',
  'Telebirr',
  'CBE Birr',
  'Bank Transfer',
  'POS',
];

const STAFF_ROLE_OPTIONS: Array<{
  label: string;
  amLabel: string;
  roleTitle: string;
  department: Employee['department'];
}> = [
  { label: 'Owner / Admin', amLabel: 'ባለቤት / አድሚን', roleTitle: 'Owner / Admin', department: 'Management' },
  { label: 'Manager', amLabel: 'ማኔጀር', roleTitle: 'Manager', department: 'Management' },
  { label: 'Finance', amLabel: 'ፋይናንስ', roleTitle: 'Finance Officer', department: 'Finance & Store' },
  { label: 'Storekeeper', amLabel: 'ስቶር ኪፐር', roleTitle: 'Storekeeper', department: 'Finance & Store' },
  { label: 'Cashier', amLabel: 'ካሸር', roleTitle: 'Cashier', department: 'Finance & Store' },
  { label: 'Waiter / አስተናጋጅ', amLabel: 'አስተናጋጅ (Waiter)', roleTitle: 'Waiter', department: 'Bar & Restaurant' },
  { label: 'Barman', amLabel: 'ባር', roleTitle: 'Barman', department: 'Bar & Restaurant' },
  { label: 'Chef / Kitchen', amLabel: 'ኪችን', roleTitle: 'Chef / Kitchen', department: 'Kitchen' },
  { label: 'Cleaner / Facility', amLabel: 'ጽዳት ሰራተኛ', roleTitle: 'Cleaner / Facility', department: 'Cleaning & Facility' },
  { label: 'Security', amLabel: 'ጥበቃ', roleTitle: 'Security', department: 'Security' },
];

export const FinanceModule: React.FC = () => {
  const {
    db,
    t,
    language,
    calendarMode,
    permissions,
    registerHeaderTasks,
    activeTaskId,
    setActiveTaskId,
    isDateLocked,
    receiveCashierHandover,
    submitFinanceToOwner,
    addTransaction,
    updateTransactionStatus,
    deleteTransaction,
    addEmployee,
    updateEmployeeStatus,
    deleteEmployee,
    addStaffLoan,
    recordLoanRepayment,
    finalizePayrollRun,
  } = useHotel();

  const todayISO = getTodayISO();
  const todayLocked = isDateLocked(todayISO);

  const [ledgerSubView, setLedgerSubView] = useState<LedgerSubView>('ledger');
  const [handoverSubView, setHandoverSubView] = useState<'receive' | 'submit'>('receive');
  const [payrollSubView, setPayrollSubView] = useState<'sheet' | 'directory'>('sheet');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyLockRef = useRef(false);
  const runLocked = (key: string, fn: () => void) => {
    if (busyLockRef.current) return;
    busyLockRef.current = true;
    setBusyKey(key);
    try {
      fn();
    } finally {
      window.setTimeout(() => {
        busyLockRef.current = false;
        setBusyKey((current) => (current === key ? null : current));
      }, 350);
    }
  };
  const runAsyncLocked = async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (busyLockRef.current) return undefined;
    busyLockRef.current = true;
    setBusyKey(key);
    try {
      return await fn();
    } finally {
      window.setTimeout(() => {
        busyLockRef.current = false;
        setBusyKey((current) => (current === key ? null : current));
      }, 350);
    }
  };

  // Owner submission state
  const [ownerPeriod, setOwnerPeriod] = useState(`Finance Summary (${todayISO})`);
  const [ownerNotes, setOwnerNotes] = useState('');

  // Payroll state
  const [monthKey, setMonthKey] = useState(todayISO.slice(0, 7));
  const [globalPensionEnabled, setGlobalPensionEnabled] = useState(true);
  const [adjustments, setAdjustments] = useState<Record<string, PayrollAdjustment>>({});
  const [showLoansModal, setShowLoansModal] = useState(false);
  const [showAddStaffModal, setShowAddStaffModal] = useState(false);
  const [confirmDeleteEmp, setConfirmDeleteEmp] = useState<{
    id: string;
    name: string;
    code: string;
  } | null>(null);
  const [selectedPayslip, setSelectedPayslip] = useState<{
    line: PayrollLine;
    monthLabel: string;
  } | null>(null);

  // Add Staff form
  const [empCode, setEmpCode] = useState('');
  const [empName, setEmpName] = useState('');
  const [empAmName, setEmpAmName] = useState('');
  const [empRole, setEmpRole] = useState('Cashier');
  const [empDept, setEmpDept] = useState<Employee['department']>('Finance & Store');
  const [empBasic, setEmpBasic] = useState('');
  const [empTrans, setEmpTrans] = useState('600');
  const [empPos, setEmpPos] = useState('0');
  const [empBank, setEmpBank] = useState('');
  const [empHire, setEmpHire] = useState(todayISO);

  // Add Loan form
  const [loanEmpId, setLoanEmpId] = useState(db.employees[0]?.id ?? '');
  const [loanType, setLoanType] = useState<LoanType>('Salary Advance');
  const [loanAmount, setLoanAmount] = useState('');
  const [loanInstallment, setLoanInstallment] = useState('');
  const [loanReason, setLoanReason] = useState('');

  // Transaction Modal
  const [txModalType, setTxModalType] = useState<'income' | 'expense' | null>(null);
  const [txDate, setTxDate] = useState(todayISO);
  const [txIncomeCat, setTxIncomeCat] = useState<IncomeCategory>('Food Sales');
  const [txExpenseCat, setTxExpenseCat] = useState<ExpenseCategory>('Stock Purchase');
  const [txAmount, setTxAmount] = useState('');
  const [txMethod, setTxMethod] = useState<PaymentMethod>('Cash');
  const [txRef, setTxRef] = useState('');
  const [txDesc, setTxDesc] = useState('');

  const txDupCheck = useMemo(
    () =>
      hasDuplicatePaymentReference(
        txRef,
        txMethod,
        db.transactions,
        db.bonoHandoverEntries
      ),
    [txRef, txMethod, db.transactions, db.bonoHandoverEntries]
  );

  // Valid non-rejected transactions
  const activeTransactions = useMemo(
    () => db.transactions.filter((tx) => tx.status !== 'Rejected'),
    [db.transactions]
  );

  // Summary totals (Today + Cumulative)
  const financialTotals = useMemo(() => {
    const todayTx = activeTransactions.filter((tx) => tx.date === todayISO);
    const todayIncome = round2(
      todayTx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0)
    );
    const todayExpense = round2(
      todayTx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0)
    );
    const handedOverToday = round2(
      db.financeSubmissions
        .filter((submission) => submission.date === todayISO)
        .reduce((sum, submission) => sum + submission.netBalance, 0)
    );
    const allIncome = round2(
      activeTransactions.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0)
    );
    const allExpense = round2(
      activeTransactions.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0)
    );
    return {
      todayIncome,
      todayExpense,
      todayNet: round2(todayIncome - todayExpense - handedOverToday),
      allIncome,
      allExpense,
      allNet: round2(allIncome - allExpense),
    };
  }, [activeTransactions, db.financeSubmissions, todayISO]);
  const ownerSummarySubmittedToday = db.financeSubmissions.some(
    (submission) => submission.date === todayISO && submission.submittedBy === activeUser.name
  );

  // Double-entry Journal Entries (Debit & Credit pairs for every transaction)
  const journalEntries = useMemo(() => {
    return activeTransactions.map((tx) => {
      const cashAccount =
        tx.paymentMethod === 'Cash'
          ? 'Cash on Hand'
          : `Bank / Mobile (${tx.paymentMethod})`;
      const categoryAccount = tx.category;
      const debitAccount = tx.type === 'income' ? cashAccount : categoryAccount;
      const creditAccount = tx.type === 'income' ? categoryAccount : cashAccount;
      return {
        id: tx.id,
        date: tx.date,
        referenceNo: tx.referenceNo,
        description: tx.description,
        debitAccount,
        creditAccount,
        amount: round2(tx.amount),
      };
    });
  }, [activeTransactions]);

  // General Ledger & Balanced Trial Balance
  const ledgerAccounts = useMemo(() => {
    const map = new Map<
      string,
      { account: string; type: 'Asset' | 'Revenue' | 'Expense'; debit: number; credit: number }
    >();

    const touch = (account: string, type: 'Asset' | 'Revenue' | 'Expense') => {
      if (!map.has(account)) {
        map.set(account, { account, type, debit: 0, credit: 0 });
      }
      return map.get(account)!;
    };

    activeTransactions.forEach((tx) => {
      const cashAccount =
        tx.paymentMethod === 'Cash'
          ? 'Cash on Hand'
          : `Bank / Mobile (${tx.paymentMethod})`;
      const cashEntry = touch(cashAccount, 'Asset');
      const catEntry = touch(tx.category, tx.type === 'income' ? 'Revenue' : 'Expense');

      if (tx.type === 'income') {
        cashEntry.debit = round2(cashEntry.debit + tx.amount);
        catEntry.credit = round2(catEntry.credit + tx.amount);
      } else {
        catEntry.debit = round2(catEntry.debit + tx.amount);
        cashEntry.credit = round2(cashEntry.credit + tx.amount);
      }
    });

    return Array.from(map.values())
      .map((row) => {
        const net = round2(row.debit - row.credit);
        return {
          ...row,
          tbDebit: net > 0 ? net : 0,
          tbCredit: net < 0 ? Math.abs(net) : 0,
        };
      })
      .sort((a, b) => a.type.localeCompare(b.type) || a.account.localeCompare(b.account));
  }, [activeTransactions]);

  const trialBalanceTotals = useMemo(() => {
    const totalDebit = round2(ledgerAccounts.reduce((s, a) => s + a.tbDebit, 0));
    const totalCredit = round2(ledgerAccounts.reduce((s, a) => s + a.tbCredit, 0));
    return { totalDebit, totalCredit };
  }, [ledgerAccounts]);

  // Payroll computations
  const activeEmployees = useMemo(
    () => db.employees.filter((e) => e.status === 'Active'),
    [db.employees]
  );

  const payrollPreviewLines = useMemo(
    () =>
      activeEmployees.map((emp) =>
        computePayrollLine(emp, db.loans, adjustments[emp.id], globalPensionEnabled)
      ),
    [activeEmployees, db.loans, adjustments, globalPensionEnabled]
  );

  const payrollTotals = useMemo(
    () =>
      payrollPreviewLines.reduce(
        (acc, l) => ({
          gross: round2(acc.gross + l.grossSalary),
          tax: round2(acc.tax + l.incomeTax),
          empPension: round2(acc.empPension + l.employeePension),
          emprPension: round2(acc.emprPension + l.employerPension),
          loan: round2(acc.loan + l.loanDeduction),
          netPay: round2(acc.netPay + l.netPay),
        }),
        { gross: 0, tax: 0, empPension: 0, emprPension: 0, loan: 0, netPay: 0 }
      ),
    [payrollPreviewLines]
  );

  const pendingHandovers = useMemo(
    () => db.cashierHandovers.filter((h) => h.status === 'Submitted to Finance'),
    [db.cashierHandovers]
  );

  useEffect(() => {
    registerHeaderTasks(
      'finance',
      [
        {
          id: 'transactions',
          label: language === 'am' ? 'ገቢ እና ወጪ' : 'Income & Expenses',
        },
        {
          id: 'journal',
          label: language === 'am' ? 'የሁለትዮሽ ጆርናል' : 'Double-Entry Journal',
        },
        {
          id: 'ledger_tb',
          label: language === 'am' ? 'ሌጀር እና ትሪያል ባላንስ' : 'Ledger & Trial Balance',
        },
        {
          id: 'payroll',
          label: language === 'am' ? 'ደሞዝ እና ብድር' : 'Payroll & Staff Loans',
        },
        {
          id: 'handovers',
          label: language === 'am' ? 'የካሸር እና ባለቤት ርክክብ' : 'Cashier & Owner Handovers',
        },
      ],
      'transactions'
    );
  }, [registerHeaderTasks, language]);

  useEffect(() => {
    setLedgerSubView('ledger');
    setHandoverSubView('receive');
    setPayrollSubView('sheet');
  }, [activeTaskId]);

  const currentTask = activeTaskId || 'transactions';

  const updateAdjustment = (
    employeeId: string,
    field: 'overtimeBonus' | 'penaltiesAbsences',
    val: number
  ) => {
    setAdjustments((prev) => {
      const curr = prev[employeeId] ?? {
        employeeId,
        overtimeBonus: 0,
        penaltiesAbsences: 0,
        includePension: true,
      };
      return {
        ...prev,
        [employeeId]: { ...curr, [field]: Math.max(0, val) },
      };
    });
  };

  const handleSubmitPayrollForOwner = () => {
    if (activeEmployees.length === 0) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? 'ደሞዝ ለመስራት መጀመሪያ ሰራተኛ ይመዝግቡ።'
            : 'Please add active staff members before submitting payroll.',
      });
      return;
    }
    runLocked('payroll', () => {
      const run = finalizePayrollRun({
        monthKey,
        adjustments,
        globalPensionEnabled,
      });
      setAdjustments({});
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `የ${run.monthKey} ደሞዝ (${formatETB(run.totalNetPay)}) ለባለቤት ፍቃድ ተልኳል።`
            : `Payroll for ${run.monthKey} (${formatETB(run.totalNetPay)}) submitted for Owner approval.`,
      });
    });
  };

  const handleAddStaffSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!empName.trim() || !empBasic) return;
    void runAsyncLocked('add-staff', async () => {
      const res = await addEmployee({
        employeeCode: empCode.trim() || `SRH-${String(db.employees.length + 1).padStart(3, '0')}`,
        name: empName.trim(),
        amharicName: empAmName.trim() || empName.trim(),
        roleTitle: empRole,
        department: empDept,
        basicSalary: Number(empBasic) || 0,
        transportAllowance: Number(empTrans) || 0,
        positionAllowance: Number(empPos) || 0,
        bankOrTelebirr: empBank.trim() || 'Cash / Telebirr',
        hireDate: empHire,
        status: 'Active',
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to register employee.' });
        return;
      }
      setShowAddStaffModal(false);
      setEmpCode('');
      setEmpName('');
      setEmpAmName('');
      setEmpBasic('');
      setEmpTrans('0');
      setEmpPos('0');
      setEmpBank('');
      setFeedback({
        ok: true,
        text: language === 'am' ? 'አዲስ ሰራተኛ ተመዝግቧል።' : 'Employee registered.',
      });
    });
  };

  const handleConfirmDeleteEmployee = () => {
    if (!confirmDeleteEmp) return;
    const target = confirmDeleteEmp;
    void runAsyncLocked(`del-emp-${target.id}`, async () => {
      const res = await deleteEmployee(target.id);
      setConfirmDeleteEmp(null);
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Failed to delete employee.' });
        return;
      }
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `ሰራተኛ ${target.name} (${target.code}) ተሰርዟል።`
            : `Employee ${target.name} (${target.code}) deleted.`,
      });
    });
  };

  const handleAddLoanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmpId = loanEmpId || db.employees[0]?.id || '';
    const principal = Number(loanAmount);
    const installment =
      loanType === 'Salary Advance' ? principal : Number(loanInstallment) || principal;
    if (!targetEmpId || principal <= 0) return;
    runLocked('add-loan', () => {
      addStaffLoan({
        employeeId: targetEmpId,
        type: loanType,
        principalAmount: principal,
        monthlyInstallment: installment,
        issuedDate: todayISO,
        reason: loanReason.trim() || `${loanType} disbursement`,
      });
      setLoanAmount('');
      setLoanInstallment('');
      setLoanReason('');
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `${formatETB(principal)} ${loanType} ተመዝግቧል።`
            : `Recorded ${loanType} of ${formatETB(principal)}.`,
      });
    });
  };

  const handleTxSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(txAmount);
    if (!txModalType || amt <= 0) return;
    if (txDupCheck.duplicate) {
      setFeedback({
        ok: false,
        text:
          language === 'am'
            ? `ይህ የባንክ / ቴሌብር ማጣቀሻ ቁጥር ቀደም ሲል ጥቅም ላይ ውሏል (${txDupCheck.existingSource ?? ''})።`
            : `Duplicate Bank / Telebirr reference ID already used (${txDupCheck.existingSource ?? ''}).`,
      });
      return;
    }
    runLocked('add-tx', () => {
      const category = txModalType === 'income' ? txIncomeCat : txExpenseCat;
      const res = addTransaction({
        date: txDate,
        type: txModalType,
        category,
        description: txDesc.trim() || `${category} (${txMethod})`,
        amount: amt,
        paymentMethod: txMethod,
        referenceNo: txRef.trim() || `FIN-${Date.now().toString().slice(-5)}`,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? 'Transaction blocked by Day Lock.' });
        return;
      }
      setTxModalType(null);
      setTxAmount('');
      setTxRef('');
      setTxDesc('');
      setFeedback({
        ok: true,
        text:
          language === 'am'
            ? `${formatETB(amt)} (${category}) ተመዝግቧል።`
            : `Recorded ${formatETB(amt)} (${category}).`,
      });
    });
  };

  const handleExportAccounting = (view: 'journal' | LedgerSubView) => {
    if (view === 'journal') {
      exportToCSV(
        `sidama-rediet-journal-${todayISO}`,
        ['Date', 'Ref #', 'Description', 'Debit Account', 'Credit Account', 'Amount (ETB)'],
        journalEntries.map((j) => [
          j.date,
          j.referenceNo,
          j.description,
          j.debitAccount,
          j.creditAccount,
          j.amount,
        ])
      );
    } else if (view === 'ledger') {
      exportToCSV(
        `sidama-rediet-general-ledger-${todayISO}`,
        ['Account', 'Type', 'Total Debit (ETB)', 'Total Credit (ETB)', 'Net Balance (ETB)'],
        ledgerAccounts.map((a) => [
          a.account,
          a.type,
          a.debit,
          a.credit,
          round2(a.debit - a.credit),
        ])
      );
    } else {
      exportToCSV(
        `sidama-rediet-trial-balance-${todayISO}`,
        ['Account', 'Type', 'Debit Balance (ETB)', 'Credit Balance (ETB)'],
        [
          ...ledgerAccounts.map((a) => [a.account, a.type, a.tbDebit, a.tbCredit]),
          ['TOTAL', '', trialBalanceTotals.totalDebit, trialBalanceTotals.totalCredit],
        ]
      );
    }
  };

  return (
    <div className="space-y-6">
      <PrintHeader
        reportTitle="Sidama Rediet Hotel — Finance & Payroll Report"
        reportSubtitle={`As of ${formatDisplayDate(todayISO, calendarMode, language)}`}
      />

      {todayLocked && (
        <div className="px-4 py-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs font-medium flex items-center gap-2.5 no-print">
          <Lock className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            {language === 'am'
              ? `የዛሬ ቀን (${formatDisplayDate(todayISO, calendarMode, language)}) ከካሸር ርክክብ በኋላ ተዘግቷል (Day Locked)። ቀኑን ለማስተካከል ባለቤት/ሥራ አስኪያጅ መክፈት አለባቸው።`
              : `Today (${formatDisplayDate(todayISO, calendarMode, language)}) is Day Locked after Cashier handover acceptance. Owner or Manager must unlock the date before modifying its transactions.`}
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 no-print ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* WORKSPACE SUMMARY */}
      {currentTask === '__summary__' && (
        <div className="bg-white border border-amber-200 rounded-xl p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] no-print">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-amber-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-[#D97706] flex items-center justify-center shrink-0">
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {language === 'am' ? 'የፋይናንስ ስራ ማጠቃለያ' : 'Finance & Accounting Summary'}
                </h2>
                <p className="text-xs text-slate-600">
                  {language === 'am'
                    ? 'ከላይ ከሚገኙት የፋይናንስ ተግባራት አንዱን ይምረጡ ወይም ከታች በቀጥታ ይክፈቱ።'
                    : 'Select any Finance task from the Header above or open a workspace view below.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-bold tabular-nums">
              <span className="px-3 py-1.5 rounded-lg bg-[#ECFDF5] border border-emerald-200 text-[#2E5A3D]">
                {language === 'am' ? 'የዛሬ ገቢ' : 'Income'}: {formatETB(financialTotals.todayIncome)}
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[#D97706]">
                {language === 'am' ? 'የተጣራ' : 'Net'}: {formatETB(financialTotals.todayNet)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setActiveTaskId('transactions')}
              className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ገቢ እና ወጪ' : 'Income & Expenses'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#D97706] tabular-nums">
                {db.transactions.length} {language === 'am' ? 'መዝገቦች' : 'entries'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('journal')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'የሁለትዮሽ ጆርናል' : 'Double-Entry Journal'}
              </div>
              <div className="mt-1 font-mono font-bold text-slate-700 tabular-nums">
                {journalEntries.length} {language === 'am' ? 'ጆርናል' : 'postings'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('ledger_tb')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ሌጀር እና ትሪያል ባላንስ' : 'Ledger & Trial Balance'}
              </div>
              <div className="mt-1 font-mono font-bold text-slate-700 tabular-nums">
                {ledgerAccounts.length} {language === 'am' ? 'ሂሳቦች' : 'accounts'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('payroll')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'ደሞዝ እና ብድር' : 'Payroll & Staff Loans'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#2E5A3D] tabular-nums">
                {activeEmployees.length} {language === 'am' ? 'ንቁ ሰራተኞች' : 'active staff'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTaskId('handovers')}
              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-amber-50 text-left cursor-pointer transition-colors"
            >
              <div className="font-bold text-slate-900">
                {language === 'am' ? 'የካሸር እና ባለቤት ርክክብ' : 'Cashier & Owner Handovers'}
              </div>
              <div className="mt-1 font-mono font-bold text-[#D97706] tabular-nums">
                {pendingHandovers.length} {language === 'am' ? 'በመጠባበቅ ላይ' : 'pending'}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* TASK 2: DOUBLE-ENTRY JOURNAL */}
      {currentTask === 'journal' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 no-print">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#D97706]" />
              <span className="text-sm font-bold text-slate-950">
                {language === 'am' ? 'የሁለትዮሽ ጆርናል (Double-Entry Journal)' : 'Double-Entry Journal'}
              </span>
            </div>

            <TableExportBar onExportCsv={() => handleExportAccounting('journal')} />
          </div>

          <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Ref #</th>
                    <th className="py-3 px-4">Debit Account</th>
                    <th className="py-3 px-4">Credit Account</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4 text-right">Amount (ETB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {journalEntries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    journalEntries.map((j) => (
                      <tr key={j.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 tabular-nums whitespace-nowrap">
                          {formatDisplayDate(j.date, calendarMode, language)}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{j.referenceNo}</td>
                        <td className="py-2.5 px-4 font-semibold text-emerald-800">
                          Dr. {j.debitAccount}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-700">
                          Cr. {j.creditAccount}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 max-w-xs truncate">
                          {j.description}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                          {formatETB(j.amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
          </div>
        </div>
      )}

      {/* TASK 2: GENERAL LEDGER & TRIAL BALANCE */}
      {currentTask === 'ledger_tb' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#D97706]" />
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'ledger', en: 'General Ledger', am: 'ሌጀር (Ledger)' },
                    { id: 'trial_balance', en: 'Trial Balance', am: 'ትሪያል ባላንስ (Trial Balance)' },
                  ] as const
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setLedgerSubView(v.id)}
                    className={`px-3.5 py-2 text-xs font-bold rounded-lg border cursor-pointer transition-colors ${
                      ledgerSubView === v.id
                        ? 'bg-[#D97706] text-white border-[#D97706]'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-amber-50'
                    }`}
                  >
                    {language === 'am' ? v.am : v.en}
                  </button>
                ))}
              </div>
            </div>

            <TableExportBar onExportCsv={() => handleExportAccounting(ledgerSubView)} />
          </div>

          {ledgerSubView === 'ledger' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                    <th className="py-3 px-4">Ledger Account</th>
                    <th className="py-3 px-4">Account Type</th>
                    <th className="py-3 px-4 text-right">Total Debit (ETB)</th>
                    <th className="py-3 px-4 text-right">Total Credit (ETB)</th>
                    <th className="py-3 px-4 text-right">Net Balance (ETB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledgerAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    ledgerAccounts.map((acc) => {
                      const net = round2(acc.debit - acc.credit);
                      return (
                        <tr key={acc.account} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-bold text-slate-900">{acc.account}</td>
                          <td className="py-2.5 px-4 text-slate-600">{acc.type}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-800">
                            {formatETB(acc.debit)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-700">
                            {formatETB(acc.credit)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-950">
                            {formatETB(Math.abs(net))} {net >= 0 ? 'Dr' : 'Cr'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {ledgerSubView === 'trial_balance' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                    <th className="py-3 px-4">Account</th>
                    <th className="py-3 px-4">Classification</th>
                    <th className="py-3 px-4 text-right">Debit (ETB)</th>
                    <th className="py-3 px-4 text-right">Credit (ETB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledgerAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    ledgerAccounts.map((acc) => (
                      <tr key={acc.account} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-bold text-slate-900">{acc.account}</td>
                        <td className="py-2.5 px-4 text-slate-600">{acc.type}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {acc.tbDebit > 0 ? formatETB(acc.tbDebit) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {acc.tbCredit > 0 ? formatETB(acc.tbCredit) : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[#D97706] bg-amber-50 text-slate-900 font-bold text-xs">
                    <td colSpan={2} className="py-3 px-4">
                      {language === 'am'
                        ? 'ጠቅላላ ትሪያል ባላንስ (Balanced)'
                        : 'TRIAL BALANCE TOTALS'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D97706]">
                      {formatETB(trialBalanceTotals.totalDebit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#2E5A3D]">
                      {formatETB(trialBalanceTotals.totalCredit)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TASK 5: CASHIER HANDOVER RECEIPT & OWNER SUBMISSION */}
      {currentTask === 'handovers' && (
        <div className="space-y-4">
          <div className="bg-white border border-amber-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="inline-flex flex-wrap gap-1.5 p-1 bg-[#F8FAFC] border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => setHandoverSubView('receive')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  handoverSubView === 'receive'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'ከካሸር መረከብ' : 'Receive Cashier Handovers'}
              </button>
              <button
                type="button"
                onClick={() => setHandoverSubView('submit')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  handoverSubView === 'submit'
                    ? 'bg-[#D97706] text-white'
                    : 'text-slate-700 hover:bg-amber-50'
                }`}
              >
                {language === 'am' ? 'ለባለቤት ማስረከብ' : 'Submit Summary to Owner'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {handoverSubView === 'receive' && db.cashierHandovers.length > 0 && (
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `cashier-handovers-${todayISO}`,
                      ['Date', 'Cashier', 'Cash/Digital', 'Credit', 'Out', 'Net Handover', 'Status', 'Notes'],
                      db.cashierHandovers.map((h) => [
                        h.date,
                        h.cashierName,
                        h.cashDigitalTotal ?? h.totalIncome,
                        h.creditTotal ?? 0,
                        h.totalExpense,
                        h.netHandoverAmount,
                        h.status,
                        h.notes ?? '',
                      ])
                    )
                  }
                />
              )}
              {handoverSubView === 'submit' && db.financeSubmissions.length > 0 && (
                <TableExportBar
                  onExportCsv={() =>
                    exportToCSV(
                      `finance-owner-submissions-${todayISO}`,
                      ['Period', 'Income', 'Expense', 'Net Balance', 'Submitted By', 'Status'],
                      db.financeSubmissions.map((sub) => [
                        sub.periodLabel,
                        sub.totalIncome,
                        sub.totalExpense,
                        sub.netBalance,
                        sub.submittedBy,
                        sub.status,
                      ])
                    )
                  }
                />
              )}
            </div>
          </div>

          {handoverSubView === 'receive' ? (
            <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <ArrowRightLeft className="w-5 h-5 text-amber-600" />
                  <h2 className="text-base font-bold text-slate-950">
                    {language === 'am' ? 'ከካሸር መረከብ' : 'Receive Cashier Handover'}
                  </h2>
                </div>
              </div>

              {pendingHandovers.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">
                  {language === 'am'
                    ? `ምንም በመጠባበቅ ላይ ያለ የካሸር ርክክብ የለም (${db.cashierHandovers.length} የተረከቡት በCSV ይገኛሉ)።`
                    : `No pending cashier handovers (${db.cashierHandovers.length} archived in CSV export).`}
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                  {pendingHandovers.map((h) => {
                    const locked = isDateLocked(h.date);
                    return (
                      <div
                        key={h.id}
                        className="p-3.5 rounded-xl border bg-amber-50/70 border-amber-200 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-0.5 tabular-nums">
                          <div className="font-bold text-slate-950 flex items-center gap-1.5">
                            <span>
                              {formatDisplayDate(h.date, calendarMode, language)} · {h.cashierName}
                            </span>
                            {locked && (
                              <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                                · <Lock className="w-3 h-3" /> Day Locked
                              </span>
                            )}
                          </div>
                          <div className="text-slate-600">
                            Cash/Digital {formatETB(h.cashDigitalTotal ?? h.totalIncome)} · Credit{' '}
                            {formatETB(h.creditTotal ?? 0)} · Out {formatETB(h.totalExpense)} · Net{' '}
                            <strong className="font-mono text-slate-950">
                              {formatETB(h.netHandoverAmount)}
                            </strong>
                          </div>
                          {h.notes && <div className="text-slate-500">{h.notes}</div>}
                        </div>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            runLocked(`recv-ho-${h.id}`, () => {
                              const r = receiveCashierHandover(h.id);
                              setFeedback({
                                ok: r.ok,
                                text: r.ok
                                  ? language === 'am'
                                    ? `${formatETB(h.netHandoverAmount)} ከ${h.cashierName} ተረክቦ ቀኑ ተዘግቷል (Day Locked)።`
                                    : `Received ${formatETB(h.netHandoverAmount)} from ${h.cashierName} and locked ${h.date}.`
                                  : r.error ?? 'Error',
                              });
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4D7C5B] hover:bg-[#2E5A3D] text-white font-bold rounded-lg cursor-pointer shrink-0 no-print transition-colors disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{language === 'am' ? 'ተረከብ' : 'Confirm Receipt'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] max-w-2xl">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <Send className="w-5 h-5 text-amber-600" />
                <h2 className="text-base font-bold text-slate-950">
                  {language === 'am' ? 'ለባለቤት ማስረከብ' : 'Submit Finance Summary to Owner'}
                </h2>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs tabular-nums">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">{language === 'am' ? 'የዕለቱ ገቢ' : 'Today Income'}</div>
                  <div className="mt-1 font-mono font-bold text-emerald-700">
                    {formatETB(financialTotals.todayIncome)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">{language === 'am' ? 'የዕለቱ ወጪ' : 'Today Expense'}</div>
                  <div className="mt-1 font-mono font-bold text-rose-700">
                    {formatETB(financialTotals.todayExpense)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#ECFDF5] border border-emerald-200 text-[#2E5A3D]">
                  <div className="text-emerald-800 font-semibold">
                    {language === 'am' ? 'የተጣራ ቀሪ' : 'Net Balance'}
                  </div>
                  <div className="mt-1 font-mono font-bold text-emerald-950">
                    {formatETB(financialTotals.todayNet)}
                  </div>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <input
                  type="text"
                  value={ownerPeriod}
                  onChange={(e) => setOwnerPeriod(e.target.value)}
                  placeholder="Period label"
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                />
                <input
                  type="text"
                  value={ownerNotes}
                  onChange={(e) => setOwnerNotes(e.target.value)}
                  placeholder={language === 'am' ? 'ማስታወሻ (አማራጭ)' : 'Submission notes (optional)'}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
                />
                <button
                  type="button"
                  disabled={busyKey !== null || ownerSummarySubmittedToday}
                  onClick={() =>
                    runLocked('sub-owner', () => {
                      const r = submitFinanceToOwner({
                        periodLabel: ownerPeriod,
                        totalIncome: financialTotals.todayIncome,
                        totalExpense: financialTotals.todayExpense,
                        notes: ownerNotes,
                      });
                      setFeedback({
                        ok: r.ok,
                        text: r.ok
                          ? language === 'am'
                            ? 'የፋይናንስ ሪፖርት ለባለቤት ቀርቧል።'
                            : 'Finance summary submitted to Owner.'
                          : r.error ?? 'Error',
                      });
                      if (r.ok) {
                        setOwnerNotes('');
                        setOwnerPeriod(`Daily Close ${todayISO}`);
                        setHandoverSubView('receive');
                      }
                    })
                  }
                  className="w-full py-3 bg-[#D97706] hover:bg-amber-700 text-white text-sm font-bold rounded-xl cursor-pointer transition-colors disabled:opacity-50"
                >
                  {busyKey === 'sub-owner'
                    ? language === 'am'
                      ? 'በማስረከብ ላይ...'
                      : 'Submitting...'
                    : ownerSummarySubmittedToday
                    ? language === 'am'
                      ? 'ቀድሞ ተልኳል'
                      : 'Already submitted today'
                    : language === 'am'
                      ? 'ለባለቤት አስረክብ'
                      : 'Submit Summary to Owner'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TASK 4: PAYROLL MANAGEMENT & LOANS */}
      {currentTask === 'payroll' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {payrollSubView === 'sheet' ? (
                <>
                  <input
                    type="month"
                    value={monthKey}
                    onChange={(e) => setMonthKey(e.target.value)}
                    className="px-3 py-2 border border-slate-300 rounded-lg font-medium"
                  />
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={globalPensionEnabled}
                      onChange={(e) => setGlobalPensionEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900 focus:ring-amber-500"
                    />
                    <span>{language === 'am' ? 'ጡረታ (7% / 11%)' : 'Pension (7% / 11%)'}</span>
                  </label>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setPayrollSubView('sheet')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'ወደ ደሞዝ ዝርዝር ተመለስ' : 'Back to Payroll Sheet'}</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {payrollSubView === 'sheet' && (
                <button
                  type="button"
                  onClick={() => setPayrollSubView('directory')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5 text-[#D97706]" />
                  <span>
                    {language === 'am' ? 'የሰራተኞች ዝርዝር' : 'Staff Directory'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAddStaffModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#4D7C5B] hover:bg-[#2E5A3D] rounded-lg cursor-pointer transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{language === 'am' ? 'ሰራተኛ መዝግብ' : 'Register Employee'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowLoansModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>
                  {language === 'am' ? 'ብድር እና አድቫንስ' : 'Loans & Advances'}
                </span>
              </button>
              {payrollSubView === 'sheet' && (
                <>
                  <button
                    type="button"
                    onClick={handleSubmitPayrollForOwner}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {language === 'am'
                        ? 'ደሞዙን ለባለቤት ፍቃድ ላክ'
                        : 'Submit Payroll for Owner Approval'}
                    </span>
                  </button>
                  <TableExportBar
                    onExportCsv={() =>
                      exportToCSV(
                        `payroll-${monthKey}`,
                        [
                          'Code',
                          'Staff',
                          'Department',
                          'Basic (ETB)',
                          'Allowances (ETB)',
                          'Overtime (ETB)',
                          'Gross (ETB)',
                          'Tax (ETB)',
                          'Pension 7% (ETB)',
                          'Loan Ded (ETB)',
                          'Net Pay (ETB)',
                        ],
                        payrollPreviewLines.map((l) => [
                          l.employeeCode,
                          l.employeeName,
                          l.department,
                          l.basicSalary,
                          l.allowances,
                          l.overtimeBonus,
                          l.grossSalary,
                          l.incomeTax,
                          l.employeePension,
                          l.loanDeduction,
                          l.netPay,
                        ])
                      )
                    }
                  />
                  {db.payrollRuns.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        exportToCSV(
                          `payroll-runs-${todayISO}`,
                          ['Month', 'Processed Date', 'Staff', 'Net Pay (ETB)', 'Approval Status', 'Processed By'],
                          db.payrollRuns.map((run) => [
                            run.monthKey,
                            run.processedDate,
                            run.lines.length,
                            run.totalNetPay,
                            run.approvalStatus ?? 'Pending Owner Approval',
                            run.processedBy,
                          ])
                        )
                      }
                      className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-300 hover:bg-amber-50 rounded-lg cursor-pointer"
                    >
                      {language === 'am' ? 'የተላኩ ዙሮች CSV' : 'Runs CSV'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {payrollSubView === 'directory' ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">
                  {language === 'am' ? 'የሰራተኞች ማውጫ' : 'Staff Directory'}
                </span>
                <span className="text-xs font-mono font-bold text-slate-500 tabular-nums">
                  {db.employees.length} {language === 'am' ? 'ሰራተኞች' : 'staff'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="py-2.5 px-4">Code</th>
                      <th className="py-2.5 px-4">Name</th>
                      <th className="py-2.5 px-4">Role & Dept</th>
                      <th className="py-2.5 px-4 text-right">Basic Salary</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right no-print">
                        {language === 'am' ? 'ሰርዝ' : 'Delete'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {db.employees.map((emp) => (
                      <tr key={emp.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-500">{emp.employeeCode}</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {emp.name} · {emp.amharicName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {emp.roleTitle} · {emp.department}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold">
                          {formatETB(emp.basicSalary)}
                        </td>
                        <td className="py-2.5 px-4">
                          <select
                            value={emp.status}
                            onChange={(e) =>
                              void updateEmployeeStatus(
                                emp.id,
                                e.target.value as Employee['status']
                              )
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                          >
                            <option value="Active">Active</option>
                            <option value="On Leave">On Leave</option>
                            <option value="Terminated">Terminated</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-4 text-right no-print">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteEmp({
                                id: emp.id,
                                name: emp.name,
                                code: emp.employeeCode,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded cursor-pointer"
                            title={language === 'am' ? 'ሰራተኛ ሰርዝ' : 'Delete Employee'}
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{language === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="py-3 px-3">Staff</th>
                      <th className="py-3 px-3 text-right">Basic</th>
                      <th className="py-3 px-3 text-right">Allowances</th>
                      <th className="py-3 px-3 text-right no-print">Overtime</th>
                      <th className="py-3 px-3 text-right">Gross</th>
                      <th className="py-3 px-3 text-right">Tax</th>
                      <th className="py-3 px-3 text-right">Pension (7%)</th>
                      <th className="py-3 px-3 text-right">Loan Ded.</th>
                      <th className="py-3 px-3 text-right no-print">Penalty</th>
                      <th className="py-3 px-3 text-right">Net Pay (ETB)</th>
                      <th className="py-3 px-3 text-right no-print">Payslip</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payrollPreviewLines.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-10 text-center text-slate-500">
                          {t.common.noData}
                        </td>
                      </tr>
                    ) : (
                      payrollPreviewLines.map((line) => {
                        const adj = adjustments[line.employeeId];
                        return (
                          <tr key={line.employeeId} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900">{line.employeeName}</div>
                              <div className="text-[11px] text-slate-500">
                                {line.employeeCode} · {line.department}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {line.basicSalary.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {line.allowances.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right no-print">
                              <input
                                type="number"
                                min="0"
                                step="50"
                                value={adj?.overtimeBonus ?? 0}
                                onChange={(e) =>
                                  updateAdjustment(
                                    line.employeeId,
                                    'overtimeBonus',
                                    Number(e.target.value)
                                  )
                                }
                                className="w-20 px-2 py-1 text-right font-mono tabular-nums border border-slate-200 rounded bg-white"
                              />
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                              {line.grossSalary.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-700">
                              {line.incomeTax.toFixed(2)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {line.employeePension.toFixed(2)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                              {line.loanDeduction > 0 ? `-${line.loanDeduction.toLocaleString()}` : '0'}
                            </td>
                            <td className="py-2.5 px-3 text-right no-print">
                              <input
                                type="number"
                                min="0"
                                step="50"
                                value={adj?.penaltiesAbsences ?? 0}
                                onChange={(e) =>
                                  updateAdjustment(
                                    line.employeeId,
                                    'penaltiesAbsences',
                                    Number(e.target.value)
                                  )
                                }
                                className="w-20 px-2 py-1 text-right font-mono tabular-nums border border-slate-200 rounded bg-white"
                              />
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-emerald-800">
                              {formatETB(line.netPay)}
                            </td>
                            <td className="py-2.5 px-3 text-right no-print">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedPayslip({
                                    line,
                                    monthLabel: formatMonthLabel(monthKey, calendarMode, language),
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer"
                              >
                                <FileText className="w-3 h-3 text-amber-700" />
                                <span>Payslip</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-xs">
                      <td colSpan={4} className="py-3 px-3">
                        TOTAL ({payrollPreviewLines.length} Staff)
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatETB(payrollTotals.gross)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-rose-700">
                        {formatETB(payrollTotals.tax)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatETB(payrollTotals.empPension)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-700">
                        {formatETB(payrollTotals.loan)}
                      </td>
                      <td className="py-3 px-3 no-print" />
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-900">
                        {formatETB(payrollTotals.netPay)}
                      </td>
                      <td className="py-3 px-3 no-print" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TASK 1: TRANSACTIONS (INCOME & EXPENSE RECORDING) */}
      {currentTask === 'transactions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="text-sm font-bold text-slate-950">
              {language === 'am' ? 'የገቢ እና ወጪ መዝገብ' : 'Income & Expense Ledger'}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {permissions.canRecordSales && (
                <button
                  type="button"
                  onClick={() => {
                    setTxModalType('income');
                    setTxMethod('Cash');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#4D7C5B] hover:bg-[#2E5A3D] rounded-lg cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'ገቢ መዝግብ' : 'Record Income'}</span>
                </button>
              )}
              {(permissions.canRecordFullExpenses || permissions.canRecordPettyCash) && (
                <button
                  type="button"
                  onClick={() => {
                    setTxModalType('expense');
                    setTxMethod('Cash');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{language === 'am' ? 'ወጪ መዝግብ' : 'Record Expense'}</span>
                </button>
              )}
              <TableExportBar
                onExportCsv={() =>
                  exportToCSV(
                    `finance-transactions-${todayISO}`,
                    ['Date', 'Type', 'Category', 'Description', 'Method', 'Ref #', 'Status', 'Amount (ETB)'],
                    db.transactions.map((tx) => [
                      tx.date,
                      tx.type,
                      tx.category,
                      tx.description,
                      tx.paymentMethod,
                      tx.referenceNo,
                      tx.status,
                      tx.amount,
                    ])
                  )
                }
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Type & Category</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4">Method & Ref</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Amount (ETB)</th>
                  <th className="py-3 px-4 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.transactions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  db.transactions.slice(0, 60).map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 tabular-nums whitespace-nowrap">
                        {formatDisplayDate(tx.date, calendarMode, language)}
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        {tx.type === 'income' ? 'Income' : 'Expense'} · {tx.category}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-xs truncate">
                        {tx.description}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {tx.paymentMethod} · <span className="font-mono">{tx.referenceNo}</span>
                      </td>
                      <td className="py-2.5 px-4 font-semibold">
                        <span
                          className={
                            tx.status === 'Approved'
                              ? 'text-emerald-700'
                              : tx.status === 'Rejected'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-bold ${
                          tx.type === 'income' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {tx.type === 'income' ? '+' : '-'}
                        {formatETB(tx.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap no-print">
                        <div className="inline-flex items-center gap-1">
                          {tx.status === 'Pending' && permissions.canApproveExpenses && (
                            <>
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  runLocked(`tx-app-${tx.id}`, () => {
                                    const res = updateTransactionStatus(tx.id, 'Approved');
                                    if (!res.ok) {
                                      setFeedback({ ok: false, text: res.error ?? 'Date is locked.' });
                                    }
                                  })
                                }
                                className="p-1 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  runLocked(`tx-rej-${tx.id}`, () => {
                                    const res = updateTransactionStatus(tx.id, 'Rejected');
                                    if (!res.ok) {
                                      setFeedback({ ok: false, text: res.error ?? 'Date is locked.' });
                                    }
                                  })
                                }
                                className="p-1 text-rose-700 bg-rose-50 border border-rose-200 rounded cursor-pointer disabled:opacity-50"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {permissions.canDeleteFinancial && (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                runLocked(`tx-del-${tx.id}`, () => {
                                  const res = deleteTransaction(tx.id);
                                  if (!res.ok) {
                                    setFeedback({ ok: false, text: res.error ?? 'Date is locked.' });
                                  }
                                })
                              }
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: Printable Payslip */}
      {selectedPayslip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-xl w-full p-6 print-container">
            <div className="border-b-2 border-[#D97706] pb-3 mb-4 flex items-start justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-950">
                  SIDAMA REDIET HOTEL · ሲዳማ ረድኤት ሆቴል
                </h2>
                <p className="text-xs text-slate-600">
                  {selectedPayslip.monthLabel} · {selectedPayslip.line.employeeName} (
                  {selectedPayslip.line.amharicName})
                </p>
              </div>
              <span className="font-mono text-xs text-slate-600">
                {selectedPayslip.line.employeeCode}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs font-mono tabular-nums mb-4">
              <div className="space-y-1">
                <div className="font-sans font-bold text-slate-800 border-b pb-1">Earnings</div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-600">Basic Salary</span>
                  <span>{formatETB(selectedPayslip.line.basicSalary)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-600">Allowances</span>
                  <span>{formatETB(selectedPayslip.line.allowances)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-600">Overtime</span>
                  <span>{formatETB(selectedPayslip.line.overtimeBonus)}</span>
                </div>
                <div className="flex justify-between font-bold border-t pt-1">
                  <span className="font-sans">Gross</span>
                  <span>{formatETB(selectedPayslip.line.grossSalary)}</span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="font-sans font-bold text-slate-800 border-b pb-1">Deductions</div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-600">Income Tax</span>
                  <span className="text-rose-700">{formatETB(selectedPayslip.line.incomeTax)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-600">Pension (7%)</span>
                  <span>{formatETB(selectedPayslip.line.employeePension)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-600">Loan Ded.</span>
                  <span>{formatETB(selectedPayslip.line.loanDeduction)}</span>
                </div>
                <div className="flex justify-between font-bold border-t pt-1">
                  <span className="font-sans">Total Ded.</span>
                  <span>{formatETB(selectedPayslip.line.totalDeductions)}</span>
                </div>
              </div>
            </div>

            <div className="p-3.5 bg-[#ECFDF5] border border-emerald-200 text-[#2E5A3D] rounded-lg flex items-center justify-between text-xs">
              <div>
                <div className="font-bold text-emerald-950">Net Pay (የተጣራ ደሞዝ)</div>
                <div className="text-[11px] text-emerald-800">
                  Employer 11% Pension: {formatETB(selectedPayslip.line.employerPension)}
                </div>
              </div>
              <div className="text-lg font-mono font-bold text-[#2E5A3D] tabular-nums">
                {formatETB(selectedPayslip.line.netPay)}
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => setSelectedPayslip(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={triggerA4Print}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Confirm Delete Employee */}
      {confirmDeleteEmp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-sm w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-950">
              {language === 'am' ? 'ሰራተኛ ይሰረዝ?' : 'Delete Employee?'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {language === 'am'
                ? `${confirmDeleteEmp.name} (${confirmDeleteEmp.code}) ከሰራተኛ መዝገብ እንዲሰረዝ እርግጠኛ ነዎት?`
                : `Are you sure you want to remove ${confirmDeleteEmp.name} (${confirmDeleteEmp.code}) from the staff directory?`}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteEmp(null)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={handleConfirmDeleteEmployee}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {t.common.delete}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Add Staff Member */}
      {showAddStaffModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-6 py-4 bg-amber-50/80 border-b border-amber-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[#D97706]" />
                <h3 className="text-base font-bold text-slate-950">
                  {language === 'am' ? 'አዲስ ሰራተኛ መመዝገቢያ' : 'Add Staff Member'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddStaffModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddStaffSubmit} className="p-6 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={empName}
                  onChange={(e) => setEmpName(e.target.value)}
                  placeholder="Full Name (English)"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={empAmName}
                  onChange={(e) => setEmpAmName(e.target.value)}
                  placeholder="Name (Amharic)"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={empRole}
                  onChange={(e) => {
                    const opt = STAFF_ROLE_OPTIONS.find((o) => o.roleTitle === e.target.value);
                    setEmpRole(e.target.value);
                    if (opt) setEmpDept(opt.department);
                  }}
                  className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {STAFF_ROLE_OPTIONS.map((o) => (
                    <option key={o.roleTitle} value={o.roleTitle}>
                      {language === 'am' ? o.amLabel : o.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={empCode}
                  onChange={(e) => setEmpCode(e.target.value)}
                  placeholder="Code (e.g. SRH-009)"
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  required
                  min="1"
                  value={empBasic}
                  onChange={(e) => setEmpBasic(e.target.value)}
                  placeholder="Basic ETB"
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
                <input
                  type="number"
                  min="0"
                  value={empTrans}
                  onChange={(e) => setEmpTrans(e.target.value)}
                  placeholder="Transport"
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
                <input
                  type="number"
                  min="0"
                  value={empPos}
                  onChange={(e) => setEmpPos(e.target.value)}
                  placeholder="Position"
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={empBank}
                  onChange={(e) => setEmpBank(e.target.value)}
                  placeholder="Bank / Telebirr Account"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
                <input
                  type="date"
                  value={empHire}
                  onChange={(e) => setEmpHire(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddStaffModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="px-4 py-2 bg-[#4D7C5B] hover:bg-[#2E5A3D] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Loans & Salary Advances */}
      {showLoansModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-2xl w-full overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-amber-50/80 border-b border-amber-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-bold text-slate-950">
                {language === 'am' ? 'የሰራተኞች ብድር እና አድቫንስ' : 'Staff Loans & Salary Advances'}
              </h3>
              <button
                type="button"
                onClick={() => setShowLoansModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              <form onSubmit={handleAddLoanSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs p-4 bg-slate-50 rounded-xl border border-slate-200">
              <select
                value={loanEmpId || db.employees[0]?.id || ''}
                onChange={(e) => setLoanEmpId(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {db.employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.employeeCode})
                  </option>
                ))}
              </select>
              <select
                value={loanType}
                onChange={(e) => setLoanType(e.target.value as LoanType)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Salary Advance">Salary Advance</option>
                <option value="Loan">Loan</option>
              </select>
              <input
                type="number"
                min="1"
                required
                value={loanAmount}
                onChange={(e) => setLoanAmount(e.target.value)}
                placeholder="Principal Amount (ETB)"
                className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
              {loanType === 'Loan' ? (
                <input
                  type="number"
                  min="1"
                  required
                  value={loanInstallment}
                  onChange={(e) => setLoanInstallment(e.target.value)}
                  placeholder="Monthly Installment (ETB)"
                  className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              ) : (
                <input
                  type="text"
                  value={loanReason}
                  onChange={(e) => setLoanReason(e.target.value)}
                  placeholder="Reason"
                  className="px-3 py-2 border border-slate-300 rounded-lg"
                />
              )}
              <button
                type="submit"
                disabled={db.employees.length === 0 || busyKey !== null}
                className="sm:col-span-2 py-2.5 bg-[#D97706] hover:bg-amber-700 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {language === 'am' ? 'ብድር / አድቫንስ መዝግብ' : 'Issue Loan / Advance'}
              </button>
            </form>

            <div className="space-y-2">
              {db.loans.map((l) => (
                <div
                  key={l.id}
                  className="p-3 rounded-lg border border-slate-200 flex items-center justify-between text-xs tabular-nums"
                >
                  <div>
                    <div className="font-bold text-slate-900">
                      {l.employeeName} · {l.type}
                    </div>
                    <div className="text-slate-600">
                      Remaining: <strong className="font-mono">{formatETB(l.remainingBalance)}</strong>{' '}
                      / {formatETB(l.principalAmount)} · {l.status}
                    </div>
                  </div>
                  {l.status === 'Active' && (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => runLocked(`repay-${l.id}`, () => recordLoanRepayment(l.id, l.monthlyInstallment))}
                      className="px-3 py-1.5 bg-amber-50 border border-amber-200 text-slate-900 font-semibold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      Record Installment
                    </button>
                  )}
                </div>
              ))}
            </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Record Income or Expense */}
      {txModalType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4 no-print">
          <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-6 py-4 bg-amber-50/80 border-b border-amber-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-950">
                {txModalType === 'income'
                  ? language === 'am'
                    ? 'ገቢ መመዝገቢያ'
                    : 'Record Income'
                  : language === 'am'
                  ? 'ወጪ መመዝገቢያ'
                  : 'Record Expense'}
              </h3>
              <button
                type="button"
                onClick={() => setTxModalType(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleTxSubmit} className="p-6 space-y-3 text-xs">
              <select
                value={txModalType === 'income' ? txIncomeCat : txExpenseCat}
                onChange={(e) =>
                  txModalType === 'income'
                    ? setTxIncomeCat(e.target.value as IncomeCategory)
                    : setTxExpenseCat(e.target.value as ExpenseCategory)
                }
                className="w-full px-3 py-2.5 border border-slate-300 rounded-lg bg-white text-sm"
              >
                {(txModalType === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <div className="flex flex-wrap gap-1.5">
                {PAYMENT_METHODS.map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    onClick={() => setTxMethod(pm)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                      txMethod === pm
                        ? 'bg-[#D97706] text-white border-[#D97706]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                    }`}
                  >
                    {pm}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={txAmount}
                  onChange={(e) => setTxAmount(e.target.value)}
                  placeholder="Amount (ETB)"
                  className="px-3 py-2.5 border border-slate-300 rounded-lg font-mono text-sm"
                />
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="px-3 py-2.5 border border-slate-300 rounded-lg"
                />
              </div>

              <input
                type="text"
                required={isDigitalBankMethod(txMethod)}
                value={txRef}
                onChange={(e) => setTxRef(e.target.value)}
                placeholder={
                  isDigitalBankMethod(txMethod)
                    ? `${txMethod} Reference ID (Required)`
                    : 'Reference / Receipt #'
                }
                className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm font-mono"
              />
              {txDupCheck.duplicate && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                  {language === 'am'
                    ? `ተደጋጋሚ የባንክ / ቴሌብር ማጣቀሻ ቁጥር (${txDupCheck.existingSource ?? ''}) — ማስገባት አይቻልም`
                    : `Duplicate Bank / Telebirr reference already used (${txDupCheck.existingSource ?? ''}) — blocked.`}
                </div>
              )}
              <input
                type="text"
                value={txDesc}
                onChange={(e) => setTxDesc(e.target.value)}
                placeholder="Description"
                className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-sm"
              />

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTxModalType(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null || txDupCheck.duplicate}
                  className="px-4 py-2 bg-[#D97706] hover:bg-amber-700 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
