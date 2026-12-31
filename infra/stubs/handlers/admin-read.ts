// Stand-in until services/api/src/handlers exists. It can never be deployed; see api-functions.ts.
export const handler = () => Promise.resolve({ statusCode: 503 });
