import { seatFunction } from '../functions/seat.ts';
import { lambdaMail, lambdaTable, originSecret } from '../lambda.ts';

export const handler = seatFunction(originSecret(), lambdaTable(), lambdaMail());
