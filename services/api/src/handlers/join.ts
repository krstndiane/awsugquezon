import { joinFunction } from '../functions/join.ts';
import { lambdaMail, lambdaStore, originSecret } from '../lambda.ts';

export const handler = joinFunction(originSecret(), lambdaStore(), lambdaMail());
