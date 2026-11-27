namespace apps.dflc.expensemanager.types;

type StatementImportItem {
    RowId                 : Integer;
    Date                  : Date;
    Description           : String(255);
    Installment           : Integer;        // null = à vista
    TotalInstallments     : Integer;
    Amount                : Decimal(15, 2); // valor em R$ desta linha; compra/tarifa positivo, estorno/crédito negativo
    Kind                  : String(10);     // PURCHASE | FEE | REFUND | PAYMENT | OTHER
    CardLastDigits        : String(4);
    SuggestedCardId       : UUID;
    SuggestedCategoryId   : UUID;
    Status                : String(10);     // NEW | EXISTS | POSSIBLE
    ExistingTransactionId : UUID;
}

type StatementPreview {
    Layout         : String(30);   // c6-pdf | mercadopago-pdf | inter-pdf | c6-sheet
    Bank           : String(40);   // C6 Bank | Mercado Pago | Banco Inter
    PasswordStatus : String(10);   // OK | REQUIRED | INVALID
    DueDate        : Date;
    ClosingDate    : Date;
    InvoiceYear    : Integer;      // do vencimento; CSV sem vencimento → tente a data no nome do arquivo (Fatura_2026-11-15.csv), senão null
    InvoiceMonth   : Integer;
    TotalAmount    : Decimal(15, 2);
    Reconciled     : Boolean;
    Difference     : Decimal(15, 2);
    Items          : many StatementImportItem;
}

type ImportExpenseItem {
    CardId            : UUID;
    CategoryId        : UUID;
    Date              : Date;
    Description       : String(255);
    Amount            : Decimal(15, 2);
    Installment       : Integer;
    TotalInstallments : Integer;
}

type ImportExpensesResult {
    Imported           : Integer;   // linhas do arquivo gravadas
    FutureInstallments : Integer;   // parcelas futuras projetadas
    SkippedExisting    : Integer;   // parcelas futuras puladas por já existirem
}
