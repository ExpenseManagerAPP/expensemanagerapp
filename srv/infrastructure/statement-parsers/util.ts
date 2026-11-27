import Decimal from 'decimal.js';
import type { StatementKind } from './types';

const MONTHS: Record<string, number> = {
    jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
    janeiro: 1, fevereiro: 2, 'março': 3, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8,
    setembro: 9, outubro: 10, novembro: 11, dezembro: 12
};

const DAY_MS = 86_400_000;
const AFTER_CLOSING_TOLERANCE_DAYS = 5;


/** "2.540,16" → 2540.16 (aceita "R$", espaços, sinal e "(-)") */
export function parseBrl(Value: string): Decimal {

    const bNegative = /^\s*(\(-\)|-)/.test(Value);
    const oValue = new Decimal(Value.replace(/[^\d,]/g, '').replace(',', '.') || '0');
    return bNegative ? oValue.neg() : oValue;

}


/** Valor com ponto decimal (planilhas e CSV do C6): "-2540.16" → -2540.16 */
export function parseDotDecimal(Value: string): Decimal {

    const sNormalized = Value.trim().replace(',', '.');
    return new Decimal(sNormalized === '' ? '0' : sNormalized);

}


export function monthNumber(Month: string): number | null {

    return MONTHS[Month.toLowerCase().replace('.', '')] ?? null;

}


/** "15/11/2026" ou "06/11/26" → "2026-11-15" */
export function parseNumericDate(Value: string): string | null {

    const oMatch = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/.exec(Value.trim());
    if (!oMatch) return null;
    const nYear = oMatch[3].length === 2 ? 2000 + Number(oMatch[3]) : Number(oMatch[3]);
    return isoDate(nYear, Number(oMatch[2]), Number(oMatch[1]));

}


export function isoDate(Year: number, Month: number, Day: number): string {

    return `${Year}-${String(Month).padStart(2, '0')}-${String(Day).padStart(2, '0')}`;

}


/**
 * Infere o ano de uma data sem ano ("28/10", "19 jun"). Referência = fechamento (ou vencimento) da fatura;
 * a data nunca pode passar dela (+ tolerância). Na parcela N de uma compra a data é a original, ~N−1 meses antes.
 */
export function inferYear(Day: number, Month: number, ReferenceIso: string, Installment: number | null): string {

    const nRef = Date.parse(`${ReferenceIso}T00:00:00Z`);
    const oTarget = new Date(nRef);
    oTarget.setUTCMonth(oTarget.getUTCMonth() - Math.max((Installment ?? 1) - 1, 0));
    const nRefYear = new Date(nRef).getUTCFullYear();
    let sBest = isoDate(nRefYear, Month, Day);
    let nBestDiff = Infinity;
    for (let nYear = nRefYear - 4; nYear <= nRefYear; nYear++) {
        const sCandidate = isoDate(nYear, Month, Day);
        const nTime = Date.parse(`${sCandidate}T00:00:00Z`);
        if (nTime > nRef + AFTER_CLOSING_TOLERANCE_DAYS * DAY_MS) continue;
        const nDiff = Math.abs(nTime - oTarget.getTime());
        if (nDiff < nBestDiff) {
            nBestDiff = nDiff;
            sBest = sCandidate;
        }
    }
    return sBest;

}


/** Só compras carregam a data original nas parcelas; tarifas/créditos usam a data do lançamento. */
export function installmentForDating(Kind: StatementKind, Installment: number | null): number | null {

    return Kind === 'purchase' ? Installment : null;

}


/** Extrai "Parcela 13 de 18", "(Parcela 10 de 12)", "- Parcela 5/5" e devolve a descrição limpa. */
export function extractInstallment(Text: string): { description: string; installment: number | null; totalInstallments: number | null } {

    const oMatch = /\s*[-(]?\s*Parcela\s+(\d{1,2})\s*(?:de|\/)\s*(\d{1,2})\s*\)?\s*/i.exec(Text);
    if (!oMatch) return { description: Text.trim(), installment: null, totalInstallments: null };
    return {
        description: (Text.slice(0, oMatch.index) + ' ' + Text.slice(oMatch.index + oMatch[0].length)).replace(/\s+/g, ' ').trim(),
        installment: Number(oMatch[1]),
        totalInstallments: Number(oMatch[2])
    };

}


export function parseInstallmentField(Field: string): { installment: number | null; totalInstallments: number | null } {

    const oMatch = /^(\d{1,2})\/(\d{1,2})$/.exec(Field.trim());
    return oMatch ? { installment: Number(oMatch[1]), totalInstallments: Number(oMatch[2]) } : { installment: null, totalInstallments: null };

}


/** Classifica pelo texto. `Credit` = o documento indica que o valor é crédito (sinal, "+", cor...). */
export function classify(Description: string, Credit: boolean): StatementKind {

    if (/pag(amento)?\.?\s*(de\s+)?fatura|d[ée]bito autom[áa]tico da fatura|pagamento recebido/i.test(Description)) return 'payment';
    if (/estorno|devolu[çc][ãa]o|cr[ée]dito (na|em) fatura|cashback|reembolso/i.test(Description)) return 'refund';
    if (/anuidade|\biof\b|juros|encargo|multa|tarifa|seguro cart|protec[aã]o|saque/i.test(Description)) return Credit ? 'refund' : 'fee';
    return Credit ? 'refund' : 'purchase';

}


/** Créditos (pagamento/estorno) ficam negativos. */
export function signedAmount(Absolute: Decimal, Kind: StatementKind): Decimal {

    const oAbsolute = Absolute.abs();
    return Kind === 'payment' || Kind === 'refund' ? oAbsolute.neg() : oAbsolute;

}
