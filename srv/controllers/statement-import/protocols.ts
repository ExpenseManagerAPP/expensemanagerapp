import { BaseController, BaseControllerResponse } from "../base/";
import { Transaction } from "@models/apps/dflc/expensemanager/entities";

export interface StatementImportController extends BaseController<Transaction> {
    previewCardStatement(): Promise<BaseControllerResponse>;
    importCardExpenses(): Promise<BaseControllerResponse>;
}
