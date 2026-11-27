import { ApplicationService, Request } from "@sap/cds";
import { StatementImportRoute } from "./protocols";
import { BaseRouteImplementation } from "../base/implementation";
import { Transaction } from "@models/apps/dflc/expensemanager/entities";
import { BaseControllerResponse } from "@/controllers/base";
import { StatementImportController } from "@/controllers/statement-import";

export class StatementImportRouteImplementation extends BaseRouteImplementation<Transaction> implements StatementImportRoute {

    protected Controller: StatementImportController;


    constructor(Controller: StatementImportController) {

        super();

        this.Controller = Controller;

    }


    main(Service: ApplicationService): void {

        Service.on('PreviewCardStatement', this.previewCardStatement.bind(this));
        Service.on('ImportCardExpenses', this.importCardExpenses.bind(this));

    }


    private async previewCardStatement(Request: Request): Promise<BaseControllerResponse> {

        const oResult = await this.Controller.previewCardStatement();

        if (oResult.status != 201) {

            return this.returnRejectMessage(Request, oResult);

        }

        return oResult;

    }


    private async importCardExpenses(Request: Request): Promise<BaseControllerResponse> {

        const oResult = await this.Controller.importCardExpenses();

        if (oResult.status != 201) {

            return this.returnRejectMessage(Request, oResult);

        }

        return oResult;

    }

}
