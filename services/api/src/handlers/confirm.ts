import { confirmFunction } from '../functions/confirm.ts';
import { lambdaMail, lambdaTable, originSecret } from '../lambda.ts';

export const handler = confirmFunction(originSecret(), lambdaTable(), lambdaMail());
