import { adminExportFunction } from '../functions/admin-export.ts';
import { lambdaTable, originSecret } from '../lambda.ts';

export const handler = adminExportFunction(originSecret(), lambdaTable());
