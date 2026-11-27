import { AbstractError } from "@/errors";
import { Transaction } from "@models/apps/dflc/expensemanager/entities";
import { ImportExpensesResult, StatementPreview } from "@models/apps/dflc/expensemanager/types";
import { Either } from "@sweet-monads/either";
import { BaseService } from "../base";

export interface StatementImportService extends BaseService<Transaction> {

    previewCardStatement(): Promise<Either<AbstractError, StatementPreview>>;

    importCardExpenses(): Promise<Either<AbstractError, ImportExpensesResult>>;

}
