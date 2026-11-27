// Mercado Pago — PDF. Pág. 2 "Detalhes de consumo":
//   bloco "Movimentações na fatura" (sem cartão): "23/10  Débito automático da fatura  R$ 500,00" = pagamento da fatura anterior
//   bloco por cartão "Cartão Visa [************1234]" até "Total  R$ 100,00":
//   "28/10  LOJA  *EXEMPLO  Parcela 13 de 18  R$ 50,00"
// Datas dd/mm sem ano são inferidas pelo fechamento ("Fechamento da fatura 18/11/2026") + nº da parcela.
import type { ParsedStatement, PdfLine, StatementLine } from './types';
import { classify, extractInstallment, inferYear, installmentForDating, parseBrl, parseNumericDate, signedAmount } from './util';

const CARD_HEADER = /^Cart[ãa]o .*\[\**(\d{4})\]/;
const PAYMENTS_HEADER = /^Movimenta[çc][õo]es na fatura$/;
const SECTION_TOTAL = /^Total\s+R\$\s*([\d.]+,\d{2})$/;
const TRANSACTION = /^(\d{2})\/(\d{2})\s+(.+?)\s+(-\s*)?R\$\s*(-\s*)?([\d.]+,\d{2})$/;


export function isMercadoPagoPdf(FullText: string): boolean {

    return /Mercado Pago/i.test(FullText) && /Detalhes de consumo|Movimenta[çc][õo]es na fatura/i.test(FullText);

}


export function parseMercadoPagoPdf(Lines: PdfLine[]): ParsedStatement {

    const sFullText = Lines.map(l => l.text).join('\n');
    const sClosing = parseNumericDate(/Fechamento da fatura\s+(\d{2}\/\d{2}\/\d{4})/.exec(sFullText)?.[1] ?? '');
    const sDue = parseNumericDate(/Vencimento:\s+(\d{2}\/\d{2}\/\d{4})/.exec(sFullText)?.[1] ?? '');
    const oTotalLine = Lines.find(l => l.page === 1 && SECTION_TOTAL.test(l.text));
    const oResult: ParsedStatement = {
        layout: 'mercadopago-pdf',
        bank: 'Mercado Pago',
        dueDate: sDue,
        closingDate: sClosing,
        total: oTotalLine ? parseBrl(SECTION_TOTAL.exec(oTotalLine.text)![1]) : null,
        cardSubtotals: {},
        transactions: []
    };
    const sReference = sClosing ?? sDue ?? new Date().toISOString().slice(0, 10);
    let bInSection = false;
    let sCard: string | null = null;

    for (const oLine of Lines.filter(l => l.page > 1)) {

        if (PAYMENTS_HEADER.test(oLine.text)) {
            bInSection = true;
            sCard = null;
            continue;
        }

        const oHeader = CARD_HEADER.exec(oLine.text);

        if (oHeader) {
            bInSection = true;
            sCard = oHeader[1];
            continue;
        }

        if (!bInSection) continue;

        const oSectionTotal = SECTION_TOTAL.exec(oLine.text);

        if (oSectionTotal) {

            if (sCard) oResult.cardSubtotals[sCard] = parseBrl(oSectionTotal[1]);
            bInSection = false;
            continue;

        }

        const oTx = TRANSACTION.exec(oLine.text);
        if (oTx) oResult.transactions.push(toTransaction(oTx, sCard, sReference));

    }

    return oResult;

}


function toTransaction(Match: RegExpExecArray, Card: string | null, Reference: string): StatementLine {

    const oInstallment = extractInstallment(Match[3].replace(/\s+/g, ' '));
    const bCredit = Boolean(Match[4] || Match[5]);
    const sKind = classify(oInstallment.description, bCredit);
    return {
        date: inferYear(Number(Match[1]), Number(Match[2]), Reference, installmentForDating(sKind, oInstallment.installment)),
        description: oInstallment.description,
        installment: oInstallment.installment,
        totalInstallments: oInstallment.totalInstallments,
        amount: signedAmount(parseBrl(Match[6]), sKind),
        cardLastDigits: Card,
        kind: sKind
    };

}
