import Decimal from 'decimal.js';
import type { StatementKind } from '@/infrastructure/statement-parsers';

export const MAX_INSTALLMENTS = 99;
export const MAX_AMOUNT_ABS = 1e13;
export const MAX_DESCRIPTION_LENGTH = 255;

export type MatchStatus = 'NEW' | 'EXISTS' | 'POSSIBLE';

export interface ImportableLine {
    Date: string;
    Description: string;
    Amount: Decimal;
    Installment: number | null;
    TotalInstallments: number | null;
    SuggestedCardId: string | null;
}

export interface ExistingTransaction {
    Id: string;
    CardId: string | null;
    Date: string;
    Description: string;
    Amount: Decimal;
    Installment: number | null;
    TotalInstallments: number | null;
}

export interface LineMatch {
    Status: MatchStatus;
    ExistingTransactionId: string | null;
}

export interface PlannedInstallment {
    Installment: number;
    TotalInstallments: number;
    Year: number;
    Month: number;
    Amount: Decimal;
}

export interface CardRef {
    Id: string;
    LastDigits: string | null;
}

export interface CategoryHistory {
    Description: string;
    CategoryId: string;
}

const KIND_LABELS: Record<StatementKind, string> = {
    purchase: 'PURCHASE',
    fee: 'FEE',
    refund: 'REFUND',
    payment: 'PAYMENT',
    other: 'OTHER'
};


export function kindLabel(Kind: StatementKind): string {

    return KIND_LABELS[Kind];

}


/** Maiúsculas, sem acento, sem "PARCELA x DE y" / "x/y" e com espaços colapsados. */
export function normalizeDescription(Description: string): string {

    return Description
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toUpperCase()
        .replace(/\bPARCELA\s+\d{1,2}\s+DE\s+\d{1,2}\b/g, ' ')
        .replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

}


/**
 * Três passes, cada transação existente casa com no máximo uma linha:
 * 1) data e descrição iguais → EXISTS; 2) data ou descrição iguais → EXISTS; 3) só valor e parcela → POSSIBLE.
 */
export function matchExisting(Lines: ImportableLine[], Existing: ExistingTransaction[]): LineMatch[] {

    const oUsed = new Set<string>();
    const aMatches: LineMatch[] = Lines.map(() => ({ Status: 'NEW', ExistingTransactionId: null }));

    const passes: Array<{ Status: MatchStatus; Accepts: (Line: ImportableLine, Existing: ExistingTransaction) => boolean }> = [
        { Status: 'EXISTS', Accepts: (l, e) => l.Date === e.Date && sameDescription(l, e) },
        { Status: 'EXISTS', Accepts: (l, e) => l.Date === e.Date || sameDescription(l, e) },
        { Status: 'POSSIBLE', Accepts: () => true }
    ];

    for (const oPass of passes) {

        Lines.forEach((oLine, nIndex) => {

            if (aMatches[nIndex].Status !== 'NEW') return;

            const oFound = Existing.find(e => !oUsed.has(e.Id) && isSameCharge(oLine, e) && oPass.Accepts(oLine, e));

            if (oFound) {
                oUsed.add(oFound.Id);
                aMatches[nIndex] = { Status: oPass.Status, ExistingTransactionId: oFound.Id };
            }

        });

    }

    return aMatches;

}


export function suggestCardId(LastDigits: string | null, Cards: CardRef[]): string | null {

    if (!LastDigits) return null;

    return Cards.find(c => c.LastDigits === LastDigits)?.Id ?? null;

}


/** Índice normalizado → categoria. History vem do mais recente para o mais antigo: a primeira ocorrência vence. */
export function buildCategoryIndex(History: CategoryHistory[]): Map<string, string> {

    const oIndex = new Map<string, string>();

    for (const oRow of History) {

        const sKey = normalizeDescription(oRow.Description);

        if (!oIndex.has(sKey)) oIndex.set(sKey, oRow.CategoryId);

    }

    return oIndex;

}


export function suggestCategoryId(Description: string, Index: Map<string, string>): string | null {

    return Index.get(normalizeDescription(Description)) ?? null;

}


/**
 * Parcela `i` de `total` entra na fatura informada; as parcelas seguintes (i+1..total) vão para os meses seguintes
 * com o mesmo valor. Estorno/crédito (valor negativo) só entra como 1/1.
 */
export function buildImportPlan(Item: { Amount: Decimal; Installment: number | null; TotalInstallments: number | null }, InvoiceYear: number, InvoiceMonth: number): PlannedInstallment[] {

    const bCredit = Item.Amount.isNegative();
    const nInstallment = bCredit ? 1 : (Item.Installment ?? 1);
    const nTotal = bCredit ? 1 : (Item.TotalInstallments ?? 1);
    const aPlan: PlannedInstallment[] = [];

    for (let nParcel = nInstallment; nParcel <= nTotal; nParcel++) {

        const nOffset = nParcel - nInstallment;
        const nMonthIndex = InvoiceYear * 12 + (InvoiceMonth - 1) + nOffset;

        aPlan.push({
            Installment: nParcel,
            TotalInstallments: nTotal,
            Year: Math.floor(nMonthIndex / 12),
            Month: (nMonthIndex % 12) + 1,
            Amount: Item.Amount
        });

    }

    return aPlan;

}


export function isValidInstallment(Installment: number | null, TotalInstallments: number | null): boolean {

    const nInstallment = Installment ?? 1;
    const nTotal = TotalInstallments ?? 1;

    return Number.isInteger(nInstallment)
        && Number.isInteger(nTotal)
        && nInstallment >= 1
        && nTotal <= MAX_INSTALLMENTS
        && nInstallment <= nTotal;

}


export function isValidAmount(Amount: number | null): boolean {

    return Number.isFinite(Amount) && Amount !== 0 && Math.abs(Amount as number) < MAX_AMOUNT_ABS;

}


export function sameInstallment(A: { Installment: number | null; TotalInstallments: number | null }, B: { Installment: number | null; TotalInstallments: number | null }): boolean {

    return (A.Installment ?? 1) === (B.Installment ?? 1) && (A.TotalInstallments ?? 1) === (B.TotalInstallments ?? 1);

}


export function sameAmount(A: Decimal, B: Decimal): boolean {

    return A.toDecimalPlaces(2).equals(B.toDecimalPlaces(2));

}


/**
 * Mesma parcela já gravada: valor, parcela, descrição normalizada e, quando `CompareDate`, a mesma data.
 */
export function isSameParcel(Planned: { Amount: Decimal; Installment: number; TotalInstallments: number; Date: string; Description: string }, Existing: { Amount: Decimal; Installment: number | null; TotalInstallments: number | null; Date: string; Description: string }, CompareDate: boolean): boolean {

    const bSameDate = !CompareDate || Planned.Date === Existing.Date;

    return sameAmount(Planned.Amount, Existing.Amount)
        && sameInstallment(Planned, Existing)
        && bSameDate
        && normalizeDescription(Planned.Description) === normalizeDescription(Existing.Description);

}


/** Data do vencimento no nome do arquivo (Fatura_2026-11-15.csv ou Fatura_15-11-2026.xls), senão null. */
export function dueDateFromFileName(FileName: string | null): string | null {

    if (!FileName) return null;

    const oIso = /(\d{4})-(\d{2})-(\d{2})/.exec(FileName);
    if (oIso) return `${oIso[1]}-${oIso[2]}-${oIso[3]}`;

    const oBr = /(\d{2})-(\d{2})-(\d{4})/.exec(FileName);
    return oBr ? `${oBr[3]}-${oBr[2]}-${oBr[1]}` : null;

}


export function reconcileStatement(Lines: Array<{ amount: Decimal; kind: StatementKind }>, Total: Decimal | null): { Total: Decimal; Reconciled: boolean; Difference: Decimal | null } {

    const oCharges = Lines
        .filter(l => l.kind !== 'payment')
        .reduce((oSum, l) => oSum.plus(l.amount), new Decimal(0))
        .toDecimalPlaces(2);

    if (Total === null) return { Total: oCharges, Reconciled: false, Difference: null };

    const oDifference = oCharges.minus(Total).toDecimalPlaces(2);
    return { Total: Total.toDecimalPlaces(2), Reconciled: oDifference.isZero(), Difference: oDifference };

}


function isSameCharge(Line: ImportableLine, Existing: ExistingTransaction): boolean {

    const bCardMatches = Line.SuggestedCardId === null || Line.SuggestedCardId === Existing.CardId;

    return bCardMatches && sameAmount(Line.Amount, Existing.Amount) && sameInstallment(Line, Existing);

}


function sameDescription(Line: ImportableLine, Existing: ExistingTransaction): boolean {

    return normalizeDescription(Line.Description) === normalizeDescription(Existing.Description);

}
