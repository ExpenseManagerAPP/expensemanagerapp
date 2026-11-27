// C6 Bank — CSV ("Fatura_2026-11-15.csv", UTF-8, ";") e XLS ("Fatura_15-11-2026.xls": na prática OOXML criptografado
// dentro de um contêiner CFB). Mesmas 9 colunas; o XLS tem uma linha de título antes do cabeçalho.
//   Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)
//   10/06/2026;NOME NO CARTAO;1234;Automotivo;LOJA EXEMPLO;5/5;0;0;50.00
// Valores com ponto decimal e sinal ("-2540.16" = pagamento). Parcela "Única" = à vista. Não traz o total da fatura.
import excel from 'exceljs';
import officeCrypto from 'officecrypto-tool';
import { left, right, type Either } from '@sweet-monads/either';
import type { ParsedStatement, StatementFailure, StatementLine } from './types';
import { MAX_SHEET_BYTES, MAX_SHEET_ROWS } from './limits';
import { classify, parseDotDecimal, parseInstallmentField, parseNumericDate } from './util';

const HEADER = ['data de compra', 'nome no cartão', 'final do cartão', 'categoria', 'descrição', 'parcela', 'valor (em us$)', 'cotação (em r$)', 'valor (em r$)'];


export function isC6SheetHeader(Cells: string[]): boolean {

    return HEADER.every((sName, i) => cell(Cells, i).trim().toLowerCase() === sName);

}


export function parseC6Csv(Text: string): Either<StatementFailure, ParsedStatement> {

    const aRows = Text.replace(/^﻿/, '').split(/\r?\n/).filter(s => s.trim() !== '').map(s => s.split(';'));
    return fromRows(aRows);

}


export async function parseC6Xls(Data: Buffer, Password?: string): Promise<Either<StatementFailure, ParsedStatement>> {

    const oPlain = await unlockWorkbook(Data, Password);

    if (oPlain.isLeft()) return left(oPlain.value);

    return readParsedRows(oPlain.value);

}


/** Erro de senha só aqui: planilha protegida sem senha, ou senha que não abre o arquivo. */
async function unlockWorkbook(Data: Buffer, Password?: string): Promise<Either<StatementFailure, Buffer>> {

    let bEncrypted: boolean;

    try {
        bEncrypted = officeCrypto.isEncrypted(Data);
    } catch {
        return left('unsupported');
    }

    if (!bEncrypted) return right(Data);
    if (!Password) return left('passwordRequired');

    try {
        return right(await officeCrypto.decrypt(Data, { password: Password }));
    } catch {
        return left('passwordInvalid');
    }

}


async function readParsedRows(Plain: Buffer): Promise<Either<StatementFailure, ParsedStatement>> {

    if (Plain.length > MAX_SHEET_BYTES) return left('unsupported');

    try {
        return fromRows(await readFirstSheetRows(Plain));
    } catch {
        return left('unsupported');
    }

}


async function readFirstSheetRows(Data: Buffer): Promise<string[][]> {

    const oWorkbook = new excel.Workbook();
    await oWorkbook.xlsx.load(Data as never);

    const oSheet = oWorkbook.worksheets[0];

    if (!oSheet || oSheet.rowCount > MAX_SHEET_ROWS) throw new Error('sheet-too-large');

    const aRows: string[][] = [];

    oSheet.eachRow({ includeEmpty: false }, (oRow) => {
        aRows.push(Array.from({ length: oRow.cellCount }, (_, i) => cellText(oRow.getCell(i + 1).value)));
    });

    return aRows;

}


function fromRows(Rows: string[][]): Either<StatementFailure, ParsedStatement> {

    const nHeader = Rows.findIndex(isC6SheetHeader);

    if (nHeader < 0) return left('unsupported');

    const aTransactions = Rows
        .slice(nHeader + 1)
        .filter(r => parseNumericDate(cell(r, 0)))
        .map(toTransaction);

    return right({
        layout: 'c6-sheet',
        bank: 'C6 Bank',
        dueDate: null,
        closingDate: null,
        total: null,
        cardSubtotals: {},
        transactions: aTransactions
    });

}


function toTransaction(Row: string[]): StatementLine {

    const sDescription = cell(Row, 4).trim();
    const oAmount = parseDotDecimal(cell(Row, 8));
    const oInstallment = parseInstallmentField(cell(Row, 5));

    return {
        date: parseNumericDate(cell(Row, 0)) as string,
        description: sDescription,
        installment: oInstallment.installment,
        totalInstallments: oInstallment.totalInstallments,
        amount: oAmount,
        cardLastDigits: cell(Row, 2).trim() || null,
        kind: classify(sDescription, oAmount.isNegative())
    };

}


function cell(Row: string[], Index: number): string {

    return Row[Index] ?? '';

}


function cellText(Value: excel.CellValue): string {

    if (Value === null || Value === undefined) return '';
    if (Value instanceof Date) return formatBrDate(Value);
    if (typeof Value === 'object') return objectCellText(Value);

    return String(Value);

}


function objectCellText(Value: object): string {

    if ('richText' in Value && Array.isArray(Value.richText)) {
        return (Value.richText as Array<{ text: string }>).map(r => r.text).join('');
    }

    if ('result' in Value) return cellText(Value.result as excel.CellValue);
    if ('text' in Value) return String(Value.text);

    return '';

}


function formatBrDate(Value: Date): string {

    const sDay = String(Value.getUTCDate()).padStart(2, '0');
    const sMonth = String(Value.getUTCMonth() + 1).padStart(2, '0');

    return `${sDay}/${sMonth}/${Value.getUTCFullYear()}`;

}
