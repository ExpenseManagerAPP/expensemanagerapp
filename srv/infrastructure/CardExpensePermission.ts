import cds from "@sap/cds";
import type { User } from "@sap/cds";
import { ServiceRegistry } from "@/infrastructure/ServiceRegistry";
import { InvoiceServiceImplementation } from "@/services/invoice/implementation";
import { TransactionServiceImplementation } from "@/services/transaction/implementation";

/**
 * Permissão de criar lançamento num cartão, checada pelos services de fatura e de transação
 * (mesmo caminho do AddCardExpense). Lança o AbstractError do motivo quando negada.
 */
export async function checkCardExpensePermission(CardId: string, User: User): Promise<void> {

    const invoiceService =
        ServiceRegistry.get('Invoices') as InvoiceServiceImplementation;

    const transactionService =
        ServiceRegistry.get('Transactions') as TransactionServiceImplementation;

    if (!invoiceService || !transactionService) {
        throw new Error('error.unknownError');
    }

    const fakeInvoiceId = cds.utils.uuid();

    const checkInvoice = await invoiceService.beforeUpdate(
        {
            ID: fakeInvoiceId,
            Card_ID: CardId,
            Card: { ID: CardId }
        },
        User
    );

    if (checkInvoice.isLeft()) {
        throw checkInvoice.value;
    }

    const checkTransaction = await transactionService.beforeCreate(
        {
            ID: cds.utils.uuid(),
            Invoice_ID: fakeInvoiceId,
            Invoice: { ID: fakeInvoiceId }
        },
        User
    );

    if (checkTransaction.isLeft()) {
        throw checkTransaction.value;
    }

}
