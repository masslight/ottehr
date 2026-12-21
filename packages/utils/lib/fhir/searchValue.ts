export const escapeFhirSearchValue = (value: string): string => value.replace(/[\\,$|]/g, (char) => `\\${char}`);

export const escapeFhirTokenSearchValue = (value: string): string => value.replace(/[,$|]/g, (char) => `\\${char}`);
