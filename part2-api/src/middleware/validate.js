// src/middleware/validate.js
// Zod validation middleware factory.
// Usage: router.post('/path', validate(MyZodSchema), handler)
'use strict';

/**
 * Creates an Express middleware that validates req.body against a Zod schema.
 * On failure returns HTTP 400 with structured validation errors.
 *
 * @param {import('zod').ZodTypeAny} schema  Zod schema to validate against
 * @returns {import('express').RequestHandler}
 */
function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({
        error: 'Validation failed',
        details: result.error.errors.map((e) => ({
          path: e.path.join('.'),
          message: e.message,
        })),
      });
    }
    // Replace req.body with the validated (and coerced) data
    req.body = result.data;
    return next();
  };
}

module.exports = { validate };
