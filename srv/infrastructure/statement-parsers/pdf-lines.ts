// Reconstrói linhas de texto de um PDF a partir dos itens do pdfjs (coordenadas x/y), página a página.
// Itens com o mesmo y (± tolerância) formam a linha, ordenados por x; colunas distantes viram dois espaços.
import { left, right, type Either } from '@sweet-monads/either';
import type { PdfLine, StatementFailure } from './types';
import { MAX_PDF_PAGES } from './limits';

type RawItem = { str?: string; transform?: number[]; width?: number };

interface PdfjsError {
    name?: string;
    code?: number;
}

const COLUMN_GAP = 1.5;
const PDFJS_NEED_PASSWORD = 1;
const PDFJS_INCORRECT_PASSWORD = 2;


export async function readPdfLines(Data: Uint8Array, Password?: string, YTolerance = 2): Promise<Either<StatementFailure, PdfLine[]>> {

    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');

    try {

        const oDoc = await getDocument({
            data: Data,
            password: Password || undefined,
            isEvalSupported: false,
            useSystemFonts: false,
            verbosity: 0
        }).promise;

        try {

            if (oDoc.numPages > MAX_PDF_PAGES) return left('unsupported');

            const aLines: PdfLine[] = [];

            for (let nPage = 1; nPage <= oDoc.numPages; nPage++) {

                const oPage = await oDoc.getPage(nPage);
                const oContent = await oPage.getTextContent();
                aLines.push(...groupIntoLines(nPage, oContent.items as RawItem[], YTolerance));
                oPage.cleanup();

            }

            return right(aLines);

        } finally {

            await oDoc.destroy();

        }

    } catch (oReason) {

        return left(toPdfFailure(oReason));

    }

}


function toPdfFailure(Reason: unknown): StatementFailure {

    const oReason = Reason as PdfjsError;

    if (oReason?.name !== 'PasswordException') return 'unsupported';
    if (oReason.code === PDFJS_NEED_PASSWORD) return 'passwordRequired';

    return oReason.code === PDFJS_INCORRECT_PASSWORD ? 'passwordInvalid' : 'unsupported';

}


function groupIntoLines(Page: number, RawItems: RawItem[], YTolerance: number): PdfLine[] {

    const aItems = RawItems
        .filter(i => typeof i.str === 'string' && i.str.trim() !== '' && i.transform)
        .map(i => ({ x: i.transform![4], y: i.transform![5], w: i.width ?? 0, str: i.str! }))
        .sort((a, b) => b.y - a.y || a.x - b.x);

    const aLines: PdfLine[] = [];

    for (const oItem of aItems) {

        const oLine = aLines.find(l => Math.abs(l.y - oItem.y) <= YTolerance);

        if (oLine) oLine.cells.push(oItem);
        else aLines.push({ page: Page, y: oItem.y, text: '', cells: [oItem] });

    }

    for (const oLine of aLines) {

        oLine.cells.sort((a, b) => a.x - b.x);
        oLine.text = joinCells(oLine.cells);

    }

    return aLines.sort((a, b) => b.y - a.y);

}


function joinCells(Cells: PdfLine['cells']): string {

    let sOut = '';
    let nEnd: number | null = null;

    for (const oCell of Cells) {

        if (nEnd !== null && oCell.x - nEnd > COLUMN_GAP) sOut += '  ';
        sOut += oCell.str;
        nEnd = oCell.x + oCell.w;

    }

    return sOut.replace(/\s{3,}/g, '  ').trim();

}
