import type { JoinRequest } from '@cloud-quezon/contract';

let count = 0;

/** A valid sign-up by a made-up person with an address nobody else in the run has. */
export function joinRequest(details: Partial<JoinRequest> = {}): JoinRequest {
  count += 1;
  return {
    fullName: `Sinag Halimbawa ${count}`,
    email: `sinag.${process.pid}.${count}@example.com`,
    occupation: 'student',
    organization: 'Sample State College',
    municipality: 'lucena_city',
    awsExperience: 'beginner',
    isUnder18: false,
    attendKickoff: true,
    privacyConsent: true,
    ...details,
  };
}
