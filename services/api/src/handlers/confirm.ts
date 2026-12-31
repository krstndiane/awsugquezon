import { confirmFunction } from '../functions/confirm.ts';
import { lambdaMail, lambdaStore, originSecret } from '../lambda.ts';

export const handler = confirmFunction(originSecret(), lambdaStore(), lambdaMail());
