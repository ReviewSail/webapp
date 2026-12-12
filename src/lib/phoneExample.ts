import { countryOfZone } from './propertyTime';

/**
 * A made-up mobile number as people in the property's country write it, for
 * the phone field's placeholder. A US example on a Swedish property suggested
 * a format nobody there uses.
 */
const EXAMPLES: Record<string, string> = {
  SE: '+46 70 123 45 67',
  NO: '+47 412 34 567',
  DK: '+45 20 12 34 56',
  FI: '+358 40 123 4567',
  GB: '+44 7700 900123',
  IE: '+353 85 123 4567',
  DE: '+49 151 23456789',
  AT: '+43 664 1234567',
  CH: '+41 78 123 45 67',
  NL: '+31 6 12345678',
  FR: '+33 6 12 34 56 78',
  ES: '+34 612 34 56 78',
  PT: '+351 912 345 678',
  IT: '+39 312 345 6789',
  US: '+1 555-0100',
  CA: '+1 555-0100',
};

/** The example for the property's country, or a plain ask for the country code. */
export function phoneExample(timezone?: string | null): string {
  const country = countryOfZone(timezone ?? '');
  return (country && EXAMPLES[country]) || '+ country code and number';
}
