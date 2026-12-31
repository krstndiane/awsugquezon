import { joinFunction } from '../functions/join.ts';
import { lambdaMail, lambdaTable, originSecret } from '../lambda.ts';

export const handler = joinFunction(originSecret(), lambdaTable(), lambdaMail());
