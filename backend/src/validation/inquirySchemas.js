import { z } from 'zod';

export const STATUSES = ['new', 'in_progress', 'resolved'];

// Trim text, and turn "" or a missing value into null
const blankToNull = (value) => {
  if (value === undefined) return null;
  if (typeof value === 'string') return value.trim() || null;
  return value;
};

// Same idea for query strings: "" means "no filter"
const blankToUndefined = (value) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const requiredText = (label, max) =>
  z
    .string(`${label} is required`)
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be ${max} characters or less`);

// Phone (Sri Lankan format): remove spaces, dashes and brackets, then 0 + 9 digits = 10 digits.
// Cleaning first means "077 123 4567" and "0771234567" are saved the same way.
const phoneField = z.preprocess(
  (value) => {
    const text = blankToNull(value);
    return typeof text === 'string' ? text.replace(/[\s\-()]/g, '') : text;
  },
  z
    .string('Phone must be text')
    .regex(/^0\d{9}$/, 'Phone must be 10 digits starting with 0, like 0771234567')
    .nullable()
);

// The fields a staff member types. Used to create and to edit an inquiry.
const inquiryFields = {
  customer_name: requiredText('Customer name', 100),
  email: z.preprocess(blankToNull, z.email('Email is not valid').max(255).nullable()),
  phone: phoneField,
  subject: requiredText('Subject', 150),
  description: requiredText('Description', 2000),
};

// version = the version the user saw when they loaded the inquiry
const versionField = z
  .number('Version must be a number')
  .int('Version must be a whole number')
  .positive('Version must be a positive number')
  .max(2147483647, 'Version is too large');

// At least one way to contact the customer
const hasContact = (data) => data.email || data.phone;
const contactError = { message: 'Give an email or a phone number', path: ['contact'] };

export const createInquirySchema = z.object(inquiryFields).refine(hasContact, contactError);

// Edit = the same fields as create, plus the version (stale-tab check)
export const updateInquirySchema = z
  .object({ ...inquiryFields, version: versionField })
  .refine(hasContact, contactError);

export const listQuerySchema = z.object({
  status: z.preprocess(
    blankToUndefined,
    z.enum(STATUSES, 'Status must be new, in_progress or resolved').optional()
  ),
  search: z.preprocess(
    blankToUndefined,
    z.string('Search must be text').trim().max(100, 'Search is too long').optional()
  ),
});

// URL ids arrive as text, so coerce turns "5" into 5
export const idParamSchema = z.object({
  id: z.coerce
    .number('Inquiry id must be a number')
    .int('Inquiry id must be a whole number')
    .positive('Inquiry id must be a positive number')
    .max(2147483647, 'Inquiry id is too large'),
});

export const updateStatusSchema = z.object({
  status: z.enum(STATUSES, 'Status must be new, in_progress or resolved'),
  version: versionField,
});