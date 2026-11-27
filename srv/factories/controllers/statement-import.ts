import { StatementImportController } from "@/controllers/statement-import/";
import { StatementImportControllerImplementation } from "@/controllers/statement-import/implementation";
import { oStatementImportServiceFactory } from "../services/statement-import";

const makeStatementImportController = (): StatementImportController => {

    return new StatementImportControllerImplementation(oStatementImportServiceFactory);

}

export const oStatementImportControllerFactory = makeStatementImportController();
