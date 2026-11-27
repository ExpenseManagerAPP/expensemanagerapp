import { ApplicationService } from "@sap/cds";
import { BaseRoute } from "../base";

export interface StatementImportRoute extends BaseRoute {

    main(Service: ApplicationService): void;

}
