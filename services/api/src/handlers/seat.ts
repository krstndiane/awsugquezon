import { seatFunction } from '../functions/seat.ts';
import { lambdaMail, lambdaStore, originSecret } from '../lambda.ts';

export const handler = seatFunction(originSecret(), lambdaStore(), lambdaMail());
