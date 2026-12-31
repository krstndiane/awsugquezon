/**
 * Replaces every `{{name}}` in a text with `values[name]`.
 * Throws if a value is missing, so a raw placeholder never reaches a person.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined) throw new Error(`Missing value for placeholder {{${name}}}`);
    return String(value);
  });
}
