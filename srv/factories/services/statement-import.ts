import { StatementImportService } from "@/services/statement-import/";
import { StatementImportServiceImplementation } from "@/services/statement-import/implementation";
import { oPersonRepositoryFactory } from "../repositories/person";
import { oShareRepositoryFactory } from "../repositories/share";
import { oEntityRepositoryFactory } from "../repositories/entity";
import { oCardRepositoryFactory } from "../repositories/card";
import { oCategoryRepositoryFactory } from "../repositories/category";
import { oInvoiceRepositoryFactory } from "../repositories/invoice";
import { oTransactionRepositoryFactory } from "../repositories/transaction";

const makeStatementImportService = (): StatementImportService => {

    return new StatementImportServiceImplementation(
        oPersonRepositoryFactory,
        oShareRepositoryFactory,
        oEntityRepositoryFactory,
        oTransactionRepositoryFactory,
        oCardRepositoryFactory,
        oCategoryRepositoryFactory,
        oInvoiceRepositoryFactory
    );

}

export const oStatementImportServiceFactory = makeStatementImportService();
