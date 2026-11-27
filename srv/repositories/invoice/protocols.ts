import { InvoiceModel } from "@/models/invoice";
import { Invoice, Invoices, Transaction } from "@models/apps/dflc/expensemanager/entities";
import { BaseRepository } from "../base";

export interface InvoiceRepository extends BaseRepository {
    findById(Id: Invoice['ID']): Promise<InvoiceModel | null>;
    findByCardID(CardId: Invoice['Card_ID'], additionalFilters?: {}, Limit?: number): Promise<InvoiceModel[] | null>;
    findByCardIDs(CardIds: Invoice['Card_ID'][], additionalFilters?: {}, Limit?: number): Promise<InvoiceModel[] | null>;
    retrieveTotalAmountByCardIDs(CardIds: Invoice['Card_ID'][], additionalFilters?: {}): Promise<InvoiceModel | null>;
    retrieveTotalAmountByIDs(CardIds: Invoice['ID'][], additionalFilters?: {}): Promise<InvoiceModel | null>;
    createEntry(data: Invoice | Invoices): Promise<InvoiceModel[] | null>;
    findOrCreateByCardPeriod(CardId: Invoice["Card_ID"], Year: number, Month: number, Currency: Invoice["Currency"], TotalAmount: number, Description: string): Promise<InvoiceModel | undefined>;
    updateTotalAmountByTransactionId(TransactionId: Transaction['ID'], ID?: Transaction['Invoice_ID']): Promise<void>;
    updateTotalAmountById(Id: Invoice['ID']): Promise<void>;
    update(Id: Invoice['ID'], fields: {}): Promise<void>;
}