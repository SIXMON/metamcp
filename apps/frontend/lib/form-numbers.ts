/**
 * `setValueAs` of an optional number field: an emptied field is "not set",
 * where `valueAsNumber` gives NaN, which no schema accepts.
 */
export const optionalNumber = (value: unknown): number | undefined =>
  value === "" || value === null || value === undefined
    ? undefined
    : Number(value);
