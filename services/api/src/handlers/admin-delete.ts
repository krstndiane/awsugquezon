import { adminDeleteFunction } from '../functions/admin-delete.ts';
import { lambdaMail, lambdaStore, originSecret } from '../lambda.ts';

export const handler = adminDeleteFunction(originSecret(), lambdaStore(), lambdaMail());
