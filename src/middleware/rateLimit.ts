import rateLimit from 'express-rate-limit';


export const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,

  skipSuccessfulRequests: true,
  message: {
    error: 'Demasiados intentos de inicio de sesión. Inténtalo de nuevo en un minuto.',
  },
});


export const reservationLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: 'Demasiadas reservas enviadas. Inténtalo de nuevo en un minuto.',
  },
});
