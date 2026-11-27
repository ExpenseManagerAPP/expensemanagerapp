// Ponto de entrada: detecta o formato pelos bytes e pelo texto (não pelo nome do arquivo) e delega ao parser do layout.
// Falhas de leitura voltam como valor (StatementFailure); qualquer exceção inesperada vira 'unsupported'.
import { left, right, type Either } from '@sweet-monads/either';
import { readPdfLines } from './pdf-lines';
import { isC6Pdf, parseC6Pdf } from './c6-pdf';
import { isMercadoPagoPdf, parseMercadoPagoPdf } from './mercadopago-pdf';
import { isInterPdf, parseInterPdf } from './inter-pdf';
import { isC6SheetHeader, parseC6Csv, parseC6Xls } from './c6-sheet';
import { MAX_STATEMENT_LINES } from './limits';
import type { ParsedStatement, PdfLine, StatementFailure } from './types';

export type { ParsedStatement, StatementFailure, StatementLine, StatementKind } from './types';

const PDF_LAYOUTS: Array<{ test: (text: string) => boolean; parse: (lines: PdfLine[]) => ParsedStatement }> = [
    { test: isC6Pdf, parse: parseC6Pdf },
    { test: isMercadoPagoPdf, parse: parseMercadoPagoPdf },
    { test: isInterPdf, parse: parseInterPdf }
];

const PDF_HEADER = '%PDF-';


export async function parseStatement(Raw: Buffer, Password?: string): Promise<Either<StatementFailure, ParsedStatement>> {

    try {

        return await detectAndParse(Raw, Password);

    } catch {

        return left('unsupported');

    }

}


async function detectAndParse(Raw: Buffer, Password?: string): Promise<Either<StatementFailure, ParsedStatement>> {

    const oData = skipLeadingNulls(Raw);

    if (oData.subarray(0, 1024).includes(PDF_HEADER)) return parsePdf(oData, Password);
    if (isOleOrZip(oData)) return checkTransactions(await parseC6Xls(oData, Password));

    const sText = oData.toString('utf8');
    const sFirstLine = sText.replace(/^﻿/, '').split(/\r?\n/, 1)[0];

    if (isC6SheetHeader(sFirstLine.split(';'))) return checkTransactions(parseC6Csv(sText));

    return left('unsupported');

}


async function parsePdf(Data: Buffer, Password?: string): Promise<Either<StatementFailure, ParsedStatement>> {

    const oLines = await readPdfLines(new Uint8Array(Data.subarray(Data.indexOf(PDF_HEADER))), Password);

    if (oLines.isLeft()) return left(oLines.value);

    const sFullText = oLines.value.map(l => l.text).join('\n');
    const oLayout = PDF_LAYOUTS.find(l => l.test(sFullText));

    if (!oLayout) return left('unsupported');

    return checkTransactions(right(oLayout.parse(oLines.value)));

}


function checkTransactions(Result: Either<StatementFailure, ParsedStatement>): Either<StatementFailure, ParsedStatement> {

    if (Result.isLeft()) return Result;
    if (Result.value.transactions.length > MAX_STATEMENT_LINES) return left('tooManyLines');
    if (Result.value.transactions.length === 0) return left('noTransactions');

    return Result;

}


/** O PDF do Inter vem com bytes nulos antes do cabeçalho "%PDF-". */
function skipLeadingNulls(Data: Buffer): Buffer {

    const nFirst = Data.findIndex(b => b !== 0);
    return nFirst > 0 ? Data.subarray(nFirst) : Data;

}


/** D0 CF 11 E0 = CFB (XLS antigo ou OOXML criptografado); 50 4B = ZIP (XLSX). */
function isOleOrZip(Data: Buffer): boolean {

    return Data.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])) || Data.subarray(0, 2).toString() === 'PK';

}
