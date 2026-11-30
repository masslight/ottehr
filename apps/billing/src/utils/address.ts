export interface AddressParts {
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
}

// US-style address lines: street line(s), then "City, ST ZIP". Empty parts are dropped.
export function addressLines(parts: AddressParts | undefined): string[] {
  if (!parts) return [];
  const cityLine = [parts.city, [parts.state, parts.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [parts.line1, parts.line2, cityLine].filter((line): line is string => !!line);
}
