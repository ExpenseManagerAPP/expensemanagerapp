import { BaseControllerResponse } from "../base";
import { BaseControllerImplementation } from "../base/implementation";
import { StatementImportController } from "./protocols";
import { StatementImportService } from "@/services/statement-import";
import { Transaction } from "@models/apps/dflc/expensemanager/entities";

export class StatementImportControllerImplementation extends BaseControllerImplementation<Transaction> implements StatementImportController {

    protected Service: StatementImportService;

    constructor(Service: StatementImportService) {

        super();
        this.Service = Service;

    }


    public async previewCardStatement(): Promise<BaseControllerResponse> {

        const result = await this.Service.previewCardStatement();

        if (result.isLeft()) {
            return this.error(result.value.code, result.value.message);
        }

        return this.success(201, result.value);

    }


    public async importCardExpenses(): Promise<BaseControllerResponse> {

        const result = await this.Service.importCardExpenses();

        if (result.isLeft()) {
            return this.error(result.value.code, result.value.message);
        }

        return this.success(201, result.value);

    }

}
