import { adminDeleteFunction } from '../functions/admin-delete.ts';
import { lambdaMail, lambdaTable, originSecret } from '../lambda.ts';

export const handler = adminDeleteFunction(originSecret(), lambdaTable(), lambdaMail());
