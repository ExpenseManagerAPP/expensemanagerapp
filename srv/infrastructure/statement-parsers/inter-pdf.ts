// Banco Inter — PDF. Seções "Despesas da fatura" por cartão ("CARTÃO  0000****1234"), colunas
// Data | Movimentação | Beneficiário | Valor; cada cartão termina em "Total CARTÃO0000****1234  R$  100,00".
//   "21 de jan. 2026  ACADEMIA EXEMPLO  (Parcela 10 de 12)  -  R$ 100,00"
//   "13 de out. 2026  PAGAMENTO DE FATURA  -  + R$ 500,00"   ("+ R$" = crédito)
// A seção "Próxima fatura" também lista parcelas, mas sem data e fora de um bloco de cartão — não casa.
import type { ParsedStatement, PdfLine, StatementLine } from './types';
import { classify, extractInstallment, isoDate, monthNumber, parseBrl, parseNumericDate, signedAmount } from './util';

const CARD_HEADER = /^CART[ÃA]O\s+\d{4}\*{4}(\d{4})$/;
const CARD_TOTAL = /^Total CART[ÃA]O\s*\d{4}\*{4}(\d{4})\s+R\$\s*([\d.]+,\d{2})$/;
const PAGE_HEADER = /^\d{4}\*{4}\d{4}\s+(\d{2}\/\d{2}\/\d{4})\s+R\$\s*([\d.]+,\d{2})$/;
const TRANSACTION = /^(\d{1,2}) de ([a-zç]{3})\.? (\d{4})\s+(.+?)\s+(\+\s*)?R\$\s*([\d.]+,\d{2})$/i;


export function isInterPdf(FullText: string): boolean {

    return /BANCO INTER|bancointer|inter\.co/i.test(FullText) && /Despesas da fatura/i.test(FullText);

}


export function parseInterPdf(Lines: PdfLine[]): ParsedStatement {

    const oHeader = Lines.map(l => PAGE_HEADER.exec(l.text)).find(Boolean);
    const oResult: ParsedStatement = {
        layout: 'inter-pdf',
        bank: 'Banco Inter',
        dueDate: oHeader ? parseNumericDate(oHeader[1]) : null,
        closingDate: null,
        total: oHeader ? parseBrl(oHeader[2]) : null,
        cardSubtotals: {},
        transactions: []
    };
    let sCard: string | null = null;

    for (const oLine of Lines) {

        const oCardHeader = CARD_HEADER.exec(oLine.text);

        if (oCardHeader) {
            sCard = oCardHeader[1];
            continue;
        }

        const oCardTotal = CARD_TOTAL.exec(oLine.text);

        if (oCardTotal) {
            oResult.cardSubtotals[oCardTotal[1]] = parseBrl(oCardTotal[2]);
            sCard = null;
            continue;
        }

        if (!sCard) continue;

        const oTx = TRANSACTION.exec(oLine.text);
        if (oTx) oResult.transactions.push(toTransaction(oTx, sCard));

    }

    return oResult;

}


function toTransaction(Match: RegExpExecArray, Card: string): StatementLine {

    // A coluna Beneficiário vem como "-" quando vazia; preenchida, fica no fim da descrição.
    const oInstallment = extractInstallment(Match[4].replace(/\s+-$/, ''));
    const bCredit = Boolean(Match[5]);
    const sKind = classify(oInstallment.description, bCredit);
    return {
        date: isoDate(Number(Match[3]), monthNumber(Match[2])!, Number(Match[1])),
        description: oInstallment.description.replace(/\s+-$/, ''),
        installment: oInstallment.installment,
        totalInstallments: oInstallment.totalInstallments,
        amount: signedAmount(parseBrl(Match[6]), sKind),
        cardLastDigits: Card,
        kind: sKind
    };

}
