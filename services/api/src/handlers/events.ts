import { eventsFunction } from '../functions/events.ts';
import { lambdaStore, originSecret } from '../lambda.ts';

export const handler = eventsFunction(originSecret(), lambdaStore());
