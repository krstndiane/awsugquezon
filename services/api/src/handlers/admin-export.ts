import { adminExportFunction } from '../functions/admin-export.ts';
import { lambdaStore, originSecret } from '../lambda.ts';

export const handler = adminExportFunction(originSecret(), lambdaStore());
