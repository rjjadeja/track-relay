import { z } from 'zod';

/** Without spaces and in upper case, 4 to 64 characters. */
export const trackingNumber = z
  .string()
  .transform((value) => value.replace(/\s+/g, '').toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        /^[A-Z0-9][A-Z0-9-]{3,63}$/,
        'Tracking number must have 4 to 64 letters, digits or hyphens.',
      ),
  );
