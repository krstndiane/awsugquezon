// Shared labels, form text and errors. Pages and emails have their own export paths.
import errors from '../shared/errors.json' with { type: 'json' };
import form from '../shared/form.json' with { type: 'json' };
import labels from '../shared/labels.json' with { type: 'json' };
import privacy from '../pages/privacy.json' with { type: 'json' };

export { errors, form, labels };
export { fill } from './fill.ts';

/** Save this with a member's consent. It matches the version shown in pages/privacy.md. */
export const privacyNoticeVersion: string = privacy.version;

export type Errors = typeof errors;
export type Form = typeof form;
export type Labels = typeof labels;
export type FieldName = keyof Form['fields'];
