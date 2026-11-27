// C6 Bank — PDF. Pág. 1-5 = pagamento/resumo; lançamentos em "Transações do cartão ..." (pág. 6+),
// agrupados por cartão:
//   "C6 Black Virtual Final 1234 - NOME  Cartão Virtual  Subtotal deste cartão  R$ 1.000,00"
//   "10 jun  LOJA EXEMPLO  - Parcela 5/5  50,00"
// Créditos NÃO têm sinal no texto: identificados por palavra-chave ("Pag Fatura", "- Estorno").
// Datas sem ano são inferidas pelo fechamento ("fechamento desta fatura em 06/11/26").
import type { ParsedStatement, PdfLine, StatementLine } from './types';
import { classify, extractInstallment, inferYear, installmentForDating, isoDate, monthNumber, parseBrl, parseNumericDate, signedAmount } from './util';

const CARD_HEADER = /Final (\d{4})\b.*Subtotal deste cart[ãa]o\s+R\$\s*([\d.]+,\d{2})/;
const TRANSACTION = /^(\d{2}) (jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\s+(.+?)\s+([\d.]+,\d{2})$/i;


export function isC6Pdf(FullText: string): boolean {

    return /BANCO C6|C6 Bank/i.test(FullText) && /Transa[çc][õo]es do cart[ãa]o/i.test(FullText);

}


export function parseC6Pdf(Lines: PdfLine[]): ParsedStatement {

    const sFullText = Lines.map(l => l.text).join('\n');
    const sClosing = parseNumericDate(/fechamento desta fatura em (\d{2}\/\d{2}\/\d{2,4})/i.exec(sFullText)?.[1] ?? '');
    const sDue = dueDate(sFullText, sClosing);
    const oTotal = /Total a pagar\s+R\$\s*([\d.]+,\d{2})/.exec(sFullText);
    const oResult: ParsedStatement = {
        layout: 'c6-pdf',
        bank: 'C6 Bank',
        dueDate: sDue,
        closingDate: sClosing,
        total: oTotal ? parseBrl(oTotal[1]) : null,
        cardSubtotals: {},
        transactions: []
    };
    const sReference = sClosing ?? sDue ?? new Date().toISOString().slice(0, 10);
    let sCard: string | null = null;

    for (const oLine of Lines) {

        const oHeader = CARD_HEADER.exec(oLine.text);

        if (oHeader) {
            sCard = oHeader[1];
            oResult.cardSubtotals[sCard] = parseBrl(oHeader[2]);
            continue;
        }

        if (!sCard) continue;

        const oTx = TRANSACTION.exec(oLine.text);
        if (oTx) oResult.transactions.push(toTransaction(oTx, sCard, sReference));

    }

    return oResult;

}


function toTransaction(Match: RegExpExecArray, Card: string, Reference: string): StatementLine {

    const oInstallment = extractInstallment(Match[3]);
    const sKind = classify(Match[3], false);
    return {
        date: inferYear(Number(Match[1]), monthNumber(Match[2])!, Reference, installmentForDating(sKind, oInstallment.installment)),
        description: oInstallment.description.replace(/\s+-\s+Estorno$/i, ''),
        installment: oInstallment.installment,
        totalInstallments: oInstallment.totalInstallments,
        amount: signedAmount(parseBrl(Match[4]), sKind),
        cardLastDigits: Card,
        kind: sKind
    };

}


/** "Data do vencimento: 15 de Novembro" — o ano vem do fechamento (vira o ano se o mês for anterior ao do fechamento). */
function dueDate(FullText: string, Closing: string | null): string | null {

    const oMatch = /Data do vencimento:\s+(\d{1,2}) de ([A-Za-zçÇ]+)/i.exec(FullText);
    if (!oMatch || !Closing) return null;

    const nMonth = monthNumber(oMatch[2])!;
    const [nYear, nClosingMonth] = Closing.split('-').map(Number);
    return isoDate(nMonth < nClosingMonth ? nYear + 1 : nYear, nMonth, Number(oMatch[1]));

}

