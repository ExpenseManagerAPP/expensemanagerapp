import { StatementImportRouteImplementation } from "@/routes/statement-import/implementation";
import { StatementImportRoute } from "@/routes/statement-import/protocols";
import { oStatementImportControllerFactory } from "../controllers/statement-import";

const makeStatementImportRoute = (): StatementImportRoute => {

    return new StatementImportRouteImplementation(oStatementImportControllerFactory);

}

export const oStatementImportRouteFactory = makeStatementImportRoute();
