import cds, { Request, User } from "@sap/cds";
import { Either, left, right } from "@sweet-monads/either";
import Decimal from "decimal.js";
import axios from "axios";
import { AbstractError } from "@/errors";
import { BaseServiceImplementation } from "../base/implementation";
import { StatementImportService } from "./protocols";
import { Transaction } from "@models/apps/dflc/expensemanager/entities";
import { ImportExpenseItem, ImportExpensesResult, StatementImportItem, StatementPreview } from "@models/apps/dflc/expensemanager/types";
import { ServiceLocator } from "@/infrastructure/ServiceLocator";
import { checkCardExpensePermission } from "@/infrastructure/CardExpensePermission";
import { ParsedStatement, StatementFailure, parseStatement } from "@/infrastructure/statement-parsers";
import { EntitiesCodes } from "@/constants/entities-codes";
import { PersonRepository } from "@/repositories/person";
import { ShareRepository } from "@/repositories/share";
import { EntityRepository } from "@/repositories/entity";
import { CardRepository } from "@/repositories/card";
import { CategoryRepository } from "@/repositories/category";
import { InvoiceRepository } from "@/repositories/invoice";
import { TransactionRepository } from "@/repositories/transaction";
import { CardModel } from "@/models/card";
import { CategoryModel } from "@/models/category";
import { InvoiceModel } from "@/models/invoice";
import { TransactionModel } from "@/models/transaction";
import {
    ExistingTransaction,
    ImportableLine,
    MAX_DESCRIPTION_LENGTH,
    buildCategoryIndex,
    buildImportPlan,
    dueDateFromFileName,
    isSameParcel,
    isValidAmount,
    isValidInstallment,
    kindLabel,
    matchExisting,
    reconcileStatement,
    suggestCardId,
    suggestCategoryId
} from "@/domain/statement-import-rules";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_IMPORT_ITEMS = 500;
const BRL = 'BRL';
const FX_RATES_URL = 'https://api.fxratesapi.com/latest';
const FX_TIMEOUT_MS = 5000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FAILURE_KEYS: Record<Exclude<StatementFailure, 'passwordRequired' | 'passwordInvalid'>, string> = {
    unsupported: 'error.statementUnsupported',
    noTransactions: 'error.statementNoTransactions',
    tooManyLines: 'error.statementTooManyLines'
};

const log = cds.log('statement-import');

interface PreviewInput {
    PersonId: string;
    FileName: string | null;
    Content: string;
    Password?: string | null;
}

interface ImportInput {
    PersonId: string;
    InvoiceYear: number;
    InvoiceMonth: number;
    Items: ImportExpenseItem[];
}

interface Period {
    Year: number;
    Month: number;
}

interface ImportContext {
    Cards: Map<string, CardModel>;
    Rates: Map<string, Decimal>;
    Invoices: Map<string, InvoiceModel>;
    InvoiceTransactions: Map<string, TransactionModel[]>;
    Consumed: Set<string>;
}

interface PlannedTransaction {
    Entity: Transaction | null;
    InvoiceId: string;
    Main: boolean;
}


export class StatementImportServiceImplementation extends BaseServiceImplementation<Transaction> implements StatementImportService {

    public Repository: TransactionRepository;

    constructor(
        PersonRepository: PersonRepository,
        ShareRepository: ShareRepository,
        EntityRepository: EntityRepository,
        Repository: TransactionRepository,
        private readonly CardRepository: CardRepository,
        private readonly CategoryRepository: CategoryRepository,
        private readonly InvoiceRepository: InvoiceRepository
    ) {

        super(PersonRepository, ShareRepository, EntityRepository);

        this.Repository = Repository;

    }


    public entityCode(): number {

        return EntitiesCodes.Transactions;

    }


    protected personPath(): string[] {

        return ['Invoice', 'Card', 'Person'];

    }


    protected parentField(): string | null {

        return null;

    }


    public async previewCardStatement(): Promise<Either<AbstractError, StatementPreview>> {

        const oRequest = ServiceLocator.getRequest();

        try {

            const oInput = oRequest.data as PreviewInput;

            if (!oInput.PersonId) return left(this.invalid('error.invalidPerson'));
            if (!oInput.Content) return left(this.invalid('error.statementUnsupported'));
            if (oInput.Content.length > Math.ceil(MAX_FILE_BYTES * 4 / 3) + 4) return left(this.invalid('error.statementTooLarge'));

            const oPermission = await this.checkPermissionByPersonId(oRequest.user, oInput.PersonId, this.getPermissionForRead());

            if (oPermission.isLeft()) return left(oPermission.value);

            const oFile = Buffer.from(oInput.Content, 'base64');

            if (oFile.length > MAX_FILE_BYTES) return left(this.invalid('error.statementTooLarge'));

            const oParsed = await parseStatement(oFile, oInput.Password || undefined);

            if (oParsed.isLeft()) return this.previewFailure(oParsed.value);

            return right(await this.buildPreview(oInput, oParsed.value));

        } catch (oError) {

            return left(this.failureFrom(oError));

        }

    }


    public async importCardExpenses(): Promise<Either<AbstractError, ImportExpensesResult>> {

        const oRequest = ServiceLocator.getRequest();

        try {

            const oInput = oRequest.data as ImportInput;
            const oInvalid = this.validateImportInput(oInput);

            if (oInvalid) return left(oInvalid);

            const oPermission = await this.checkPermissionByPersonId(oRequest.user, oInput.PersonId, this.getPermissionForCreate());

            if (oPermission.isLeft()) return left(oPermission.value);
            if (await this.PersonRepository.hasDraftRow(oInput.PersonId)) return left(this.invalid('error.personDraftOpen'));

            return await this.persistImport(oInput, oRequest);

        } catch (oError) {

            return left(this.failureFrom(oError));

        }

    }


    private previewFailure(Reason: StatementFailure): Either<AbstractError, StatementPreview> {

        if (Reason === 'passwordRequired') return right(this.emptyPreview('REQUIRED'));
        if (Reason === 'passwordInvalid') return right(this.emptyPreview('INVALID'));

        return left(this.invalid(FAILURE_KEYS[Reason]));

    }


    private emptyPreview(PasswordStatus: string): StatementPreview {

        return {
            Layout: null,
            Bank: null,
            PasswordStatus,
            DueDate: null,
            ClosingDate: null,
            InvoiceYear: null,
            InvoiceMonth: null,
            TotalAmount: null,
            Reconciled: null,
            Difference: null,
            Items: []
        };

    }


    private async buildPreview(Input: PreviewInput, Statement: ParsedStatement): Promise<StatementPreview> {

        const aCards = ((await this.CardRepository.findByPersonId(Input.PersonId)) ?? [])
            .map(oCard => ({ Id: oCard.Id as string, LastDigits: oCard.LastDigits ?? null }));
        const sDueDate = Statement.dueDate ?? dueDateFromFileName(Input.FileName);
        const oPeriod = periodOf(sDueDate);
        const aLines: ImportableLine[] = Statement.transactions.map(oTx => ({
            Date: oTx.date,
            Description: oTx.description,
            Amount: oTx.amount,
            Installment: oTx.installment,
            TotalInstallments: oTx.totalInstallments,
            SuggestedCardId: suggestCardId(oTx.cardLastDigits, aCards)
        }));
        const aExisting = oPeriod ? await this.existingTransactions(aCards.map(c => c.Id), oPeriod) : [];
        const aMatches = matchExisting(aLines, aExisting);
        const oCategories = await this.categoryIndex(Input.PersonId);
        const aItems: StatementImportItem[] = Statement.transactions.map((oTx, nIndex) => ({
            RowId: nIndex + 1,
            Date: oTx.date as StatementImportItem['Date'],
            Description: oTx.description,
            Installment: oTx.installment,
            TotalInstallments: oTx.totalInstallments,
            Amount: oTx.amount.toNumber(),
            Kind: kindLabel(oTx.kind),
            CardLastDigits: oTx.cardLastDigits,
            SuggestedCardId: aLines[nIndex].SuggestedCardId,
            SuggestedCategoryId: suggestCategoryId(oTx.description, oCategories),
            Status: aMatches[nIndex].Status,
            ExistingTransactionId: aMatches[nIndex].ExistingTransactionId
        }));
        const oReconciliation = reconcileStatement(Statement.transactions, Statement.total);

        return {
            Layout: Statement.layout,
            Bank: Statement.bank,
            PasswordStatus: 'OK',
            DueDate: sDueDate as StatementPreview['DueDate'],
            ClosingDate: Statement.closingDate as StatementPreview['ClosingDate'],
            InvoiceYear: oPeriod?.Year ?? null,
            InvoiceMonth: oPeriod?.Month ?? null,
            TotalAmount: oReconciliation.Total.toNumber(),
            Reconciled: oReconciliation.Reconciled,
            Difference: oReconciliation.Difference?.toNumber() ?? null,
            Items: aItems
        };

    }


    private async existingTransactions(CardIds: string[], Period: Period): Promise<ExistingTransaction[]> {

        if (CardIds.length === 0) return [];

        const aInvoices = (await this.InvoiceRepository.findByCardIDs(CardIds, { Year: Period.Year, Month: Period.Month })) ?? [];

        if (aInvoices.length === 0) return [];

        const oCardByInvoice = new Map(aInvoices.map(oInvoice => [oInvoice.Id, oInvoice.Card?.Id ?? null] as [string, string | null]));
        const aTransactions = (await this.Repository.findByInvoiceIds(aInvoices.map(oInvoice => oInvoice.Id))) ?? [];

        return aTransactions.map(oTx => ({
            Id: oTx.Id,
            CardId: oCardByInvoice.get(oTx.Invoice?.Id ?? '') ?? null,
            Date: oTx.Date,
            Description: oTx.Description,
            Amount: oTx.Amount,
            Installment: oTx.Installment,
            TotalInstallments: oTx.TotalInstallments
        }));

    }


    private async categoryIndex(PersonId: string): Promise<Map<string, string>> {

        const aHistory = await this.Repository.findCategoryHistoryByPersonId(PersonId);

        return buildCategoryIndex(aHistory.map(oRow => ({ Description: oRow.Description, CategoryId: oRow.CategoryId })));

    }


    private validateImportInput(Input: ImportInput): AbstractError | null {

        if (!Input.PersonId) return this.invalid('error.invalidPerson');
        if (!isValidPeriod(Input.InvoiceYear, Input.InvoiceMonth)) return this.invalid('error.importInvalidPeriod');
        if (!Array.isArray(Input.Items) || Input.Items.length === 0) return this.invalid('error.importInvalidItems');
        if (Input.Items.length > MAX_IMPORT_ITEMS) return this.invalid('error.importTooManyItems');
        if (!Input.Items.every(isValidItem)) return this.invalid('error.importInvalidItems');

        return null;

    }


    private async persistImport(Input: ImportInput, Request: Request): Promise<Either<AbstractError, ImportExpensesResult>> {

        const oBuilt = await this.buildImportContext(Input, Request);

        if (oBuilt.isLeft()) return left(oBuilt.value);

        const oContext = oBuilt.value;
        const oPeriod: Period = { Year: Input.InvoiceYear, Month: Input.InvoiceMonth };
        const aPlanned: PlannedTransaction[] = [];

        for (const oItem of Input.Items) {
            aPlanned.push(...await this.planItem(oItem, oPeriod, oContext, Request));
        }

        const aWritten = aPlanned.filter(p => p.Entity !== null);
        const aEntities = aWritten.map(p => p.Entity as Transaction);

        if (aEntities.length > 0) {
            await this.Repository.createEntry(aEntities);
        }

        for (const sInvoiceId of new Set(aWritten.map(p => p.InvoiceId))) {
            await this.InvoiceRepository.updateTotalAmountById(sInvoiceId);
        }

        return right({
            Imported: aWritten.filter(p => p.Main).length,
            FutureInstallments: aWritten.filter(p => !p.Main).length,
            SkippedExisting: aPlanned.length - aWritten.length
        });

    }


    private async buildImportContext(Input: ImportInput, Request: Request): Promise<Either<AbstractError, ImportContext>> {

        const aCardIds = [...new Set(Input.Items.map(i => i.CardId as string))];
        const aCategoryIds = [...new Set(Input.Items.map(i => i.CategoryId as string))];

        const aCards = (await this.CardRepository.findByIds(aCardIds)) ?? [];
        const aCategories = (await this.CategoryRepository.findByIds(aCategoryIds) ?? []) as CategoryModel[];

        const oCards = new Map(aCards.map(c => [c.Id, c] as [string, CardModel]));

        for (const sCardId of aCardIds) {

            if (oCards.get(sCardId)?.Person?.Id !== Input.PersonId) return left(this.invalid('error.invalidCard'));

        }

        for (const sCategoryId of aCategoryIds) {

            const oCategory = aCategories.find(c => c.Id === sCategoryId);

            if (oCategory?.Person?.Id !== Input.PersonId) return left(this.invalid('error.invalidCategory'));

        }

        try {

            for (const sCardId of aCardIds) {
                await checkCardExpensePermission(sCardId, Request.user as User);
            }

            return right({
                Cards: oCards,
                Rates: await this.loadRates(oCards),
                Invoices: new Map<string, InvoiceModel>(),
                InvoiceTransactions: new Map<string, TransactionModel[]>(),
                Consumed: new Set<string>()
            });

        } catch (oError) {

            return left(this.failureFrom(oError));

        }

    }


    /** Uma cotação por moeda diferente de BRL, buscada antes de qualquer escrita. */
    private async loadRates(Cards: Map<string, CardModel>): Promise<Map<string, Decimal>> {

        const oRates = new Map<string, Decimal>();

        for (const oCard of Cards.values()) {

            const sCode = oCard.Currency?.Code;

            if (sCode && sCode !== BRL && !oRates.has(sCode)) {
                oRates.set(sCode, await this.fetchRate(sCode));
            }

        }

        return oRates;

    }


    private async fetchRate(Currency: string): Promise<Decimal> {

        try {

            const oResponse = await axios.get(`${FX_RATES_URL}?base=${BRL}&amount=1`, { timeout: FX_TIMEOUT_MS });
            const oBody = oResponse?.data as { rates?: Record<string, number> } | undefined;
            const nRate = oBody?.rates?.[Currency];

            if (!nRate) throw new Error('error.currencyConversion');

            return new Decimal(nRate);

        } catch {

            throw new Error('error.currencyConversion');

        }

    }


    private async planItem(Item: ImportExpenseItem, Period: Period, Context: ImportContext, Request: Request): Promise<PlannedTransaction[]> {

        const oCard = Context.Cards.get(Item.CardId as string) as CardModel;
        const oAmount = this.amountInCardCurrency(Item.Amount as number, oCard, Context.Rates);
        const sIdentifier = cds.utils.uuid();
        const aPlan = buildImportPlan({
            Amount: oAmount,
            Installment: Item.Installment ?? null,
            TotalInstallments: Item.TotalInstallments ?? null
        }, Period.Year, Period.Month);
        const aPlanned: PlannedTransaction[] = [];

        for (const [nIndex, oParcel] of aPlan.entries()) {

            const bMain = nIndex === 0;
            const oInvoice = await this.resolveInvoice(oCard, oParcel.Year, oParcel.Month, Request, Context);
            const oPlanned = {
                Amount: oParcel.Amount,
                Installment: oParcel.Installment,
                TotalInstallments: oParcel.TotalInstallments,
                Date: Item.Date as string,
                Description: Item.Description as string
            };

            if (await this.reserveExisting(oInvoice.Id, oPlanned, bMain, Context)) {
                aPlanned.push({ Entity: null, InvoiceId: oInvoice.Id, Main: bMain });
                continue;
            }

            aPlanned.push({
                Entity: {
                    Identifier: sIdentifier,
                    Date: Item.Date,
                    TotalAmount: oParcel.Amount.times(oParcel.TotalInstallments).toDecimalPlaces(2).toNumber(),
                    Amount: oParcel.Amount.toNumber(),
                    Currency: oCard.Currency?.toEntityObject(),
                    TotalInstallments: oParcel.TotalInstallments,
                    Installment: oParcel.Installment,
                    Description: Item.Description,
                    Category: { ID: Item.CategoryId as string },
                    Invoice: { ID: oInvoice.Id }
                },
                InvoiceId: oInvoice.Id,
                Main: bMain
            });

        }

        return aPlanned;

    }


    /**
     * Parcela já gravada na fatura (mesmo valor, parcela e descrição; a linha principal também exige a mesma data).
     * Cada transação gravada só serve a uma linha/parcela do lote.
     */
    private async reserveExisting(InvoiceId: string, Planned: { Amount: Decimal; Installment: number; TotalInstallments: number; Date: string; Description: string }, CompareDate: boolean, Context: ImportContext): Promise<boolean> {

        const aTransactions = await this.invoiceTransactions(InvoiceId, Context);
        const oFound = aTransactions.find(t => !Context.Consumed.has(t.Id) && isSameParcel(Planned, t, CompareDate));

        if (!oFound) return false;

        Context.Consumed.add(oFound.Id);

        return true;

    }


    private async invoiceTransactions(InvoiceId: string, Context: ImportContext): Promise<TransactionModel[]> {

        const aCached = Context.InvoiceTransactions.get(InvoiceId);

        if (aCached) return aCached;

        const aTransactions = (await this.Repository.findByInvoiceIds(InvoiceId)) ?? [];
        Context.InvoiceTransactions.set(InvoiceId, aTransactions);

        return aTransactions;

    }


    private amountInCardCurrency(Amount: number, Card: CardModel, Rates: Map<string, Decimal>): Decimal {

        const oBase = new Decimal(Amount);
        const sCode = Card.Currency?.Code;

        if (!sCode || sCode === BRL) return oBase.toDecimalPlaces(2);

        const oRate = Rates.get(sCode);

        if (!oRate) throw new Error('error.currencyConversion');

        return oBase.times(oRate).toDecimalPlaces(2);

    }


    private async resolveInvoice(Card: CardModel, Year: number, Month: number, Request: Request, Context: ImportContext): Promise<InvoiceModel> {

        const sKey = `${Card.Id}_${Year}_${Month}`;
        const oCached = Context.Invoices.get(sKey);

        if (oCached) return oCached;

        const oInvoice = await this.InvoiceRepository.findOrCreateByCardPeriod(
            Card.Id,
            Year,
            Month,
            Card.Currency?.toEntityObject(),
            0,
            this.getMessage(`month.${Month}`, Request)
        );

        if (!oInvoice) throw new Error('error.unknownError');

        Context.Invoices.set(sKey, oInvoice);

        return oInvoice;

    }


    private invalid(Key: string): AbstractError {

        return new AbstractError(Key, 400, new Error().stack as string);

    }


    /** Mensagens de regra já são chaves i18n; qualquer outra falha vira erro técnico genérico (sem conteúdo). */
    private failureFrom(Reason: unknown): AbstractError {

        if (Reason instanceof AbstractError) return Reason;

        const oError = Reason as Error | undefined;
        const sStack = oError?.stack as string;

        log.error('statement-import falhou:', oError?.name);

        if (oError?.message?.startsWith('error.')) return new AbstractError(oError.message, 403, sStack);

        return new AbstractError('error.unknownError', 500, sStack);

    }

}


function periodOf(IsoDate: string | null): Period | null {

    if (!IsoDate) return null;

    return { Year: Number(IsoDate.slice(0, 4)), Month: Number(IsoDate.slice(5, 7)) };

}


function isValidPeriod(Year: number, Month: number): boolean {

    return Number.isInteger(Year) && Year >= 2000 && Year <= 2100 && Number.isInteger(Month) && Month >= 1 && Month <= 12;

}


function isValidItem(Item: ImportExpenseItem): boolean {

    const sDescription = Item?.Description ?? '';

    return Boolean(Item?.CardId && Item.CategoryId && sDescription.trim())
        && sDescription.length <= MAX_DESCRIPTION_LENGTH
        && isValidDate(Item.Date)
        && isValidAmount(Item.Amount ?? null)
        && isValidInstallment(Item.Installment ?? null, Item.TotalInstallments ?? null);

}


function isValidDate(IsoDate: string | null | undefined): boolean {

    if (!IsoDate || !DATE_PATTERN.test(IsoDate)) return false;

    return new Date(`${IsoDate}T00:00:00Z`).toISOString().slice(0, 10) === IsoDate;

}
