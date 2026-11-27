import type Decimal from 'decimal.js';

export type StatementKind = 'purchase' | 'payment' | 'fee' | 'refund' | 'other';

export type StatementFailure = 'unsupported' | 'noTransactions' | 'tooManyLines' | 'passwordRequired' | 'passwordInvalid';

export interface StatementLine {
    date: string;
    description: string;
    installment: number | null;
    totalInstallments: number | null;
    amount: Decimal;
    cardLastDigits: string | null;
    kind: StatementKind;
}

export interface ParsedStatement {
    layout: string;
    bank: string;
    dueDate: string | null;
    closingDate: string | null;
    total: Decimal | null;
    cardSubtotals: Record<string, Decimal>;
    transactions: StatementLine[];
}

export interface PdfLine {
    page: number;
    y: number;
    text: string;
    cells: Array<{ x: number; w: number; str: string }>;
}
